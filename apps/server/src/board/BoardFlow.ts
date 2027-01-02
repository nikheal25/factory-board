import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  Board,
  BoardBox,
  BoardCheck,
  BoardDelivery,
  BoardHumanApproval,
  BoardOperation,
  BoardStepId,
} from "@t3tools/contracts/board";
import { boardStep, boxStartIds, isBoardBox, namesTriggerValue } from "@t3tools/shared/board";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Cause from "effect/Cause";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { firstLineTitle } from "../mcp/firstLineTitle.ts";
import { PROMPT_TOO_LONG } from "../scheduledTasks/ScheduledTaskService.ts";
import { forkParked, withoutParentSpan } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as BoardChatReader from "./BoardChatReader.ts";
import {
  boxTitle,
  chatGroup,
  checkPrompt,
  deliveryMessage,
  deliveryMessageIds,
  deliveryThreadId,
  deliveryUsesPrompt,
  isTooLongToSend,
  readCheckAnswer,
} from "./BoardFlow.logic.ts";
import * as BoardService from "./BoardService.ts";
import * as BoardT3Code from "./BoardT3Code.ts";
import * as BoardTriggerEvents from "./BoardTriggerEvents.ts";

// `again`: the Board changed, look at this step's deliveries again. `waiting`: nothing more can
// be done for this step until the Board changes.
type Handled = "again" | "waiting";

// As many as T3 Code frames the values of a webhook with (../scheduledTasks/ScheduledTaskService.ts).
const FRAME_ID_BYTES = 6;

const BOX_IS_NOT_READY = "The Box needs a prompt, a location and a model to start.";
const BOX_PROMPT_LEAVES_NOTHING = "The Box's prompt names only values that this run does not have.";
const OUTPUT_IS_TOO_LONG = "The OUTPUT that reached the Box is too long.";

// T3 Code refuses a message with nothing in it and one that is too long. Null: it takes this one.
const whyNotSent = (box: BoardBox, delivery: BoardDelivery, text: string): string | null => {
  if (text.trim() === "") {
    return box.prompt.trim() === "" ? BOX_IS_NOT_READY : BOX_PROMPT_LEAVES_NOTHING;
  }
  if (!isTooLongToSend(text)) return null;
  return deliveryUsesPrompt(box, delivery) ? PROMPT_TOO_LONG : OUTPUT_IS_TOO_LONG;
};

const reasonOf = (cause: Cause.Cause<unknown>): string => {
  const error = Cause.squash(cause);
  return error instanceof Error ? error.message : String(error);
};

/**
 * Makes work flow along the Lines (R9 to R12, R20). It learns that a turn finished from T3 Code's
 * own event stream, so nothing polls, and every OUTPUT on its way is a delivery stored on the
 * Board, so a restart loses none and the ids made from a delivery mean none arrives twice.
 */
const make = Effect.gen(function* () {
  const boards = yield* BoardService.BoardService;
  const chats = yield* BoardChatReader.BoardChatReader;
  const t3 = yield* BoardT3Code.BoardT3Code;
  const settings = yield* ServerSettings.ServerSettingsService;
  const events = yield* BoardTriggerEvents.BoardTriggerEvents;
  const random = yield* SecureRandom.SecureRandom;
  const scope = yield* Effect.scope;

  // One slot: a change while the deliveries are looked at means look once more, however many.
  const wake = yield* Queue.sliding<void>(1);
  // The steps whose deliveries are being handled, so a step takes its OUTPUTs one at a time and
  // in order while other steps take theirs at the same time (R3).
  const busy = new Set<BoardStepId>();
  // The Human approval questions this process waits on, each with T3 Code's id for it.
  const asked = new Map<string, string>();
  // One OUTPUT is noted at a time, so the order of a chat's turns is judged on a settled Board.
  const noting = yield* Semaphore.make(1);

  const apply = (operations: ReadonlyArray<BoardOperation>) => boards.apply(operations);

  const fail = (delivery: BoardDelivery, reason: string) =>
    apply([{ type: "delivery.fail", id: delivery.id, reason }]).pipe(Effect.as("again" as const));

  // R9: the final response of a finished turn of a Box's chat is the Box's OUTPUT. T3 Code says a
  // turn completed again when its checkpoint is captured (../orchestration-v2/
  // CheckpointCaptureService.ts), so a turn no later than the one the Box holds is not an OUTPUT.
  const noteOutput = (threadId: ThreadId, output: BoardChatReader.BoardChatOutput) =>
    noting.withPermits(1)(
      Effect.gen(function* () {
        const board = yield* boards.read;
        const box = board.boxes.find((candidate) => candidate.threadId === threadId);
        if (box === undefined || box.output?.runId === output.runId) return;
        const held =
          box.output === undefined ? null : yield* chats.ordinalOf(threadId, box.output.runId);
        if (held !== null && output.ordinal <= held) return;
        yield* apply([
          { type: "box.setOutput", id: box.id, runId: output.runId, text: output.text },
        ]);
      }),
    );

  // The turns that finished while this server was not looking, or the latest turn of a chat that
  // came onto the Board (R15).
  const catchUp = Effect.fn("BoardFlow.catchUp")(
    function* (box: BoardBox) {
      const { threadId } = box;
      if (threadId === null) return;
      const outputs = yield* chats.outputsAfter(threadId, box.output?.runId ?? null);
      yield* Effect.forEach(outputs, (output) => noteOutput(threadId, output), { discard: true });
    },
    (effect) => effect.pipe(Effect.ignoreCause),
  );

  const sender = (board: Board, delivery: BoardDelivery) => {
    const from = delivery.from === null ? undefined : boardStep(board, delivery.from);
    return from !== undefined && isBoardBox(from) ? from : null;
  };

  // R41: a Box can be of a newer run than the OUTPUT on its way to it is.
  const runOf = (box: BoardBox, delivery: BoardDelivery) => delivery.run ?? box.run;

  const triggerValuesOf = Effect.fn("BoardFlow.triggerValuesOf")(function* (
    box: BoardBox,
    delivery: BoardDelivery,
  ) {
    const run = runOf(box, delivery);
    const named = deliveryUsesPrompt(box, delivery) && namesTriggerValue(box.prompt);
    return {
      event: named && run !== undefined ? yield* events.read(run.id) : null,
      frameId: Buffer.from(yield* random.randomBytes(FRAME_ID_BYTES)).toString("hex"),
    };
  });

  const messageFor = Effect.fn("BoardFlow.messageFor")(function* (
    box: BoardBox,
    delivery: BoardDelivery,
    from: BoardBox | null,
  ) {
    const { text, missing } = deliveryMessage(
      box,
      delivery,
      from === null ? null : boxTitle(from),
      yield* triggerValuesOf(box, delivery),
    );
    if (missing.length > 0) {
      yield* Effect.logWarning("A Box's prompt names values that its run does not have", {
        box: box.id,
        missing,
      });
    }
    return text;
  });

  const startBox = Effect.fn("BoardFlow.startBox")(function* (
    board: Board,
    box: BoardBox,
    delivery: BoardDelivery,
  ) {
    const threadId = deliveryThreadId(delivery.id);
    // The chat is this delivery's own when T3 Code reported it before the start was answered.
    const started = box.threadId === threadId;
    if (!started && box.startingThreadId !== undefined && box.startingThreadId !== threadId) {
      // R4: another start asked for this Box's chat. The Box is that chat once T3 Code has it.
      const chat = yield* chats.read(box.startingThreadId);
      if (chat === null) return "waiting" as const;
      yield* apply([{ type: "box.setThread", id: box.id, threadId: box.startingThreadId }]);
      return "again" as const;
    }
    const { location, model } = box;
    if (location === null || model === null) return yield* fail(delivery, BOX_IS_NOT_READY);
    const from = sender(board, delivery);
    const starting = { ...box, threadId: null };
    const text = yield* messageFor(starting, delivery, from);
    const refused = whyNotSent(starting, delivery, text);
    if (refused !== null) return yield* fail(delivery, refused);
    if (!started && box.startingThreadId === undefined) {
      const claimed = yield* apply([
        {
          type: "box.claimStart",
          id: box.id,
          threadId,
          prompt: box.prompt,
          location,
          model,
          delivery: delivery.id,
        },
      ]);
      if (claimed.applied[0] !== true) return "again" as const;
    }
    const { commandId, messageId } = boxStartIds(threadId);
    // R32: the Box's location follows its Sub-canvas's project, also once the Box has its chat.
    // A start that is asked of T3 Code again is asked with the project the chat is in, because
    // T3 Code refuses a launch it has seen before for another project.
    const chat = started ? yield* Effect.option(chats.read(threadId)) : Option.none();
    const projectId = Option.getOrNull(chat)?.location ?? location;
    const defaults = resolveProjectSettings(yield* settings.getSettings, projectId).settings;
    // R7: the chat is started as T3 Code starts any thread, in the project's own folder.
    const launched = yield* Effect.exit(
      t3.launch({
        commandId,
        threadId,
        projectId,
        // R41: a title of the filled-in text would show what a stranger sent in every chat list.
        title: boxTitle(box) || (firstLineTitle(text) ?? text),
        generateTitle: true,
        modelSelection: model,
        runtimeMode: box.runtimeMode ?? defaults.defaultRuntimeMode,
        interactionMode: "default",
        // R5: T3 Code starts the thread ungrouped while its Thread groups setting is off.
        group: chatGroup(board.runs, runOf(box, delivery)),
        workspaceStrategy: { type: "root" },
        initialMessage: {
          messageId,
          text,
          attachments: [],
          ...(from?.threadId == null ? {} : { senderThreadId: from.threadId }),
        },
        createdBy: delivery.text === "" ? "user" : "agent",
        creationSource: "server",
      }),
    );
    if (Exit.isFailure(launched)) {
      yield* apply([
        { type: "box.releaseStart", id: box.id, threadId },
        { type: "delivery.fail", id: delivery.id, reason: reasonOf(launched.cause) },
      ]);
      return "again" as const;
    }
    yield* apply([
      { type: "box.setThread", id: box.id, threadId },
      { type: "delivery.done", id: delivery.id },
    ]);
    return "again" as const;
  });

  // R10: an OUTPUT that reaches a Box that has run is a message in that Box's same chat.
  const sendToBox = Effect.fn("BoardFlow.sendToBox")(function* (
    board: Board,
    box: BoardBox & { readonly threadId: NonNullable<BoardBox["threadId"]> },
    delivery: BoardDelivery,
  ) {
    const chat = yield* chats.read(box.threadId);
    if (chat === null) return yield* fail(delivery, "The Box's chat is no longer in T3 Code.");
    const from = sender(board, delivery);
    const text = yield* messageFor(box, delivery, from);
    const refused = whyNotSent(box, delivery, text);
    if (refused !== null) return yield* fail(delivery, refused);
    yield* t3.send({
      projectId: chat.location,
      ...deliveryMessageIds(delivery.id),
      threadId: box.threadId,
      text,
      attachments: [],
      // The design: a Box that is working takes the message when its turn ends.
      mode: "queue",
      ...(from?.threadId == null ? {} : { senderThreadId: from.threadId }),
      createdBy: delivery.text === "" ? "user" : "agent",
      creationSource: "server",
    });
    yield* apply([{ type: "delivery.done", id: delivery.id }]);
    return "again" as const;
  });

  // R11: one LLM call, with T3 Code's own text generation, on the Check's model or else the model
  // T3 Code uses for text generation (Settings). Whatever happens is stored as the answer.
  const decide = Effect.fn("BoardFlow.decide")(function* (
    check: BoardCheck,
    delivery: BoardDelivery,
  ) {
    const reply = yield* Effect.exit(
      Effect.gen(function* () {
        const modelSelection =
          check.model ?? (yield* settings.getSettings).textGenerationModelSelection;
        return yield* t3.answerCheck({
          prompt: checkPrompt(check.question, delivery.text),
          modelSelection,
        });
      }),
    );
    const settled = Exit.isSuccess(reply)
      ? readCheckAnswer(reply.value)
      : { answer: "failed" as const, reason: reasonOf(reply.cause) };
    yield* apply([{ type: "check.settle", id: delivery.id, ...settled }]);
    return "again" as const;
  });

  // R12: the owner is asked with T3 Code's own question that waits on a person. The delivery is
  // the key, so the same delivery asks once, however often it is handled.
  const askOwner = Effect.fn("BoardFlow.askOwner")(function* (
    board: Board,
    step: BoardHumanApproval,
    delivery: BoardDelivery,
  ) {
    const from = sender(board, delivery);
    const asking = yield* Effect.exit(
      t3.ask({
        key: delivery.id,
        text: step.text,
        output: delivery.text,
        from: from === null ? "" : boxTitle(from),
      }),
    );
    if (Exit.isFailure(asking)) return yield* fail(delivery, reasonOf(asking.cause));
    yield* apply([
      { type: "delivery.ask", id: delivery.id, workflowRunId: asking.value.questionId },
    ]);
    return "again" as const;
  });

  const handle = Effect.fn("BoardFlow.handle")(function* (board: Board, delivery: BoardDelivery) {
    const step = boardStep(board, delivery.to);
    if (step === undefined) {
      yield* apply([{ type: "delivery.done", id: delivery.id }]);
      return "again" as const;
    }
    if (isBoardBox(step)) {
      const { threadId } = step;
      // R10: a delivery that started this chat is asked of T3 Code again as that start, which
      // T3 Code answers with what it did. As a message it would be in the chat twice.
      return threadId === null || threadId === deliveryThreadId(delivery.id)
        ? yield* startBox(board, step, delivery)
        : yield* sendToBox(board, { ...step, threadId }, delivery);
    }
    if (step.kind === "check") return yield* decide(step, delivery);
    if (step.kind === "humanApproval") return yield* askOwner(board, step, delivery);
    // A Start or a Trigger sends along its Lines when it is run; nothing is delivered to it.
    yield* apply([{ type: "delivery.done", id: delivery.id }]);
    return "again" as const;
  });

  const waitingToBeHandled = (delivery: BoardDelivery) =>
    delivery.failed === undefined && delivery.workflowRunId === undefined;

  // Ends with the revision of the Board it could do nothing more on, or null when the step has
  // no delivery left to handle.
  const drain = Effect.fn("BoardFlow.drain")(function* (stepId: BoardStepId) {
    for (;;) {
      const board = yield* boards.read;
      const delivery = board.deliveries.find(
        (candidate) => candidate.to === stepId && waitingToBeHandled(candidate),
      );
      if (delivery === undefined) return null;
      const handled: Handled = yield* handle(board, delivery).pipe(
        Effect.catchCause((cause) => fail(delivery, reasonOf(cause))),
        // The Board could not be stored. The delivery is still on it for the next change.
        Effect.catchCause(() => Effect.succeed("waiting" as const)),
      );
      if (handled === "waiting") return board.revision;
    }
  });

  // A change that came while a step was busy was skipped by `pump`: look again when there was one.
  const wakeAfter = Effect.fn("BoardFlow.wakeAfter")(
    function* (waitingAt: number | null) {
      if (waitingAt !== null && (yield* boards.read).revision === waitingAt) return;
      yield* Queue.offer(wake, undefined);
    },
    (effect) => effect.pipe(Effect.ignoreCause),
  );

  // R12: when the owner approves, the OUTPUT goes on, and when he answers No it stops here. A
  // question that ended any other way is no answer of his, so its OUTPUT stays where it is, with
  // what T3 Code says happened.
  const awaitAnswer = Effect.fn("BoardFlow.awaitAnswer")(
    function* (delivery: BoardDelivery) {
      const { workflowRunId } = delivery;
      if (workflowRunId === undefined) return;
      const answer = yield* t3.answered(workflowRunId);
      asked.delete(delivery.id);
      yield* apply([
        answer.answer === "approved"
          ? { type: "humanApproval.approve", id: delivery.id }
          : answer.answer === "no"
            ? { type: "humanApproval.no", id: delivery.id }
            : { type: "delivery.fail", id: delivery.id, reason: answer.reason },
      ]);
    },
    (effect) => effect.pipe(Effect.ignoreCause),
  );

  const pump = Effect.fn("BoardFlow.pump")(
    function* () {
      const board = yield* boards.read;
      // R12: a question whose Human approval was removed, or reached by a new run, while it
      // waited is taken back from T3 Code, so the owner is not asked for what the Board dropped.
      for (const [id, workflowRunId] of asked) {
        if (board.deliveries.some((delivery) => delivery.id === id)) continue;
        asked.delete(id);
        yield* t3.withdraw(workflowRunId);
      }
      for (const delivery of board.deliveries) {
        if (delivery.failed !== undefined) continue;
        if (delivery.workflowRunId !== undefined) {
          if (asked.has(delivery.id)) continue;
          asked.set(delivery.id, delivery.workflowRunId);
          yield* Effect.forkIn(withoutParentSpan(awaitAnswer(delivery)), scope);
          continue;
        }
        if (busy.has(delivery.to)) continue;
        busy.add(delivery.to);
        yield* Effect.forkIn(
          withoutParentSpan(
            drain(delivery.to).pipe(
              Effect.ensuring(Effect.sync(() => busy.delete(delivery.to))),
              Effect.flatMap(wakeAfter),
            ),
          ),
          scope,
        );
      }
    },
    (effect) => effect.pipe(Effect.ignoreCause),
  );

  yield* forkParked(
    Stream.runForEach(t3.turns, ({ threadId, run }) =>
      Effect.gen(function* () {
        const board = yield* boards.read;
        // R4: a turn of a chat that was asked for is that Box's chat, also when whoever asked
        // never came back to say so.
        const asking = board.boxes.find((candidate) => candidate.startingThreadId === threadId);
        if (asking !== undefined) {
          yield* apply([{ type: "box.setThread", id: asking.id, threadId }]);
        }
        const output = yield* chats.outputOf(threadId, run);
        if (output !== null) yield* noteOutput(threadId, output);
      }).pipe(Effect.ignoreCause),
    ),
  );

  yield* forkParked(
    Stream.runForEach(boards.subscribe(), (item) =>
      Effect.gen(function* () {
        // R15: a chat that comes onto the Board already finished has its OUTPUT from the start.
        // A chat that became a Box after its turn finished has it too.
        const joined =
          item.type === "snapshot"
            ? []
            : item.operations.flatMap((operation) =>
                operation.type === "box.add" || operation.type === "box.setThread"
                  ? [operation.type === "box.add" ? operation.box.id : operation.id]
                  : [],
              );
        const arrived =
          item.type === "snapshot"
            ? item.board.boxes
            : joined.length === 0
              ? []
              : (yield* boards.read).boxes.filter((box) => joined.includes(box.id));
        yield* Effect.forEach(arrived, catchUp, { discard: true });
        yield* Queue.offer(wake, undefined);
      }),
    ).pipe(
      Effect.tapError((error) =>
        Effect.logError("The Board could not be read, so nothing flows along its Lines", error),
      ),
      Effect.ignoreCause,
    ),
  );

  yield* forkParked(Effect.forever(Queue.take(wake).pipe(Effect.andThen(pump()))));
});

/**
 * Runs the Board's flows for as long as the server runs. Needs the Board, its chat reader,
 * `BoardT3Code`, `BoardTriggerEvents` and settings.
 */
export const layer = Layer.effectDiscard(make);
