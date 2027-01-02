import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  type Board,
  type BoardBox,
  BoardBoxId,
  BoardLineId,
  type BoardOperation,
  BoardStepId,
  BoardSubCanvasId,
} from "@t3tools/contracts/board";
import type { OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import type { ThreadLaunchInput } from "../orchestration-v2/ThreadLaunchService.ts";
import type { ThreadManagementSendInput } from "../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as BoardChatReader from "./BoardChatReader.ts";
import * as BoardFlow from "./BoardFlow.ts";
import * as BoardHookEvents from "./BoardHookEvents.ts";
import * as BoardService from "./BoardService.ts";
import * as BoardT3Code from "./BoardT3Code.ts";

const location = ProjectId.make("project-1");
const model = { instanceId: ProviderInstanceId.make("claude"), model: "haiku" };

const output = (ordinal: number, text: string): BoardChatReader.BoardChatOutput => ({
  runId: RunId.make(`run-${ordinal}`),
  ordinal,
  text,
});

// T3 Code as the flow sees it: the chats it holds, and what the flow asked of it. Kept outside
// the layers, so a test can build the server twice over it, which is what a restart does.
const makeT3 = Effect.gen(function* () {
  return {
    // The finished turns of each chat, oldest first.
    chats: new Map<ThreadId, Array<BoardChatReader.BoardChatOutput>>(),
    turns: yield* Queue.unbounded<{
      readonly threadId: ThreadId;
      readonly run: OrchestrationV2Run;
    }>(),
    launched: yield* Queue.unbounded<ThreadLaunchInput>(),
    sent: yield* Queue.unbounded<ThreadManagementSendInput>(),
    asked: yield* Queue.unbounded<string>(),
    withdrawn: yield* Queue.unbounded<string>(),
    answers: new Map<string, Deferred.Deferred<Answer>>(),
    // False: T3 Code takes a launch and the server stops before it answers.
    launchAnswers: true,
    checkReply: Effect.succeed("yes\nIt says so.") as Effect.Effect<
      string,
      BoardT3Code.BoardT3CodeError
    >,
  };
});
type T3 = Effect.Success<typeof makeT3>;
type Answer = BoardT3Code.BoardHumanAnswer;

const answerOf = Effect.fn("answerOf")(function* (t3: T3, questionId: string) {
  const known = t3.answers.get(questionId) ?? (yield* Deferred.make<Answer>());
  t3.answers.set(questionId, known);
  return known;
});

const layerT3 = (t3: T3) =>
  Layer.mergeAll(
    Layer.succeed(
      BoardChatReader.BoardChatReader,
      BoardChatReader.BoardChatReader.of({
        usage: () => Stream.empty,
        read: (threadId) =>
          Effect.succeed(
            t3.chats.has(threadId)
              ? {
                  prompt: "",
                  location,
                  model,
                  runtimeMode: "full-access" as const,
                  working: false,
                }
              : null,
          ),
        outputOf: (threadId, run) =>
          Effect.succeed(t3.chats.get(threadId)?.find((turn) => turn.runId === run.id) ?? null),
        latestOutput: (threadId) => Effect.succeed(t3.chats.get(threadId)?.at(-1) ?? null),
        outputsAfter: (threadId, after) => {
          const turns = t3.chats.get(threadId) ?? [];
          const held = turns.findIndex((turn) => turn.runId === after);
          return Effect.succeed(held === -1 ? turns.slice(-1) : turns.slice(held + 1));
        },
        ordinalOf: (threadId, runId) =>
          Effect.succeed(
            t3.chats.get(threadId)?.find((turn) => turn.runId === runId)?.ordinal ?? null,
          ),
      }),
    ),
    Layer.succeed(
      BoardT3Code.BoardT3Code,
      BoardT3Code.BoardT3Code.of({
        turns: Stream.fromQueue(t3.turns),
        launch: (input) =>
          Effect.gen(function* () {
            yield* Queue.offer(t3.launched, input);
            if (!t3.launchAnswers) return yield* Effect.never;
            const { threadId } = input;
            if (threadId !== undefined && !t3.chats.has(threadId)) t3.chats.set(threadId, []);
          }),
        send: (input) => Queue.offer(t3.sent, input).pipe(Effect.asVoid),
        answerCheck: () => Effect.suspend(() => t3.checkReply),
        ask: (input) =>
          Queue.offer(t3.asked, input.key).pipe(Effect.as({ questionId: `question-${input.key}` })),
        answered: (questionId) => answerOf(t3, questionId).pipe(Effect.flatMap(Deferred.await)),
        withdraw: (questionId) => Queue.offer(t3.withdrawn, questionId).pipe(Effect.asVoid),
      }),
    ),
    ServerSettings.layerTest(),
  );

const layerState = ServerConfig.layerTest(process.cwd(), { prefix: "t3-board-flow-test-" }).pipe(
  Layer.provideMerge(Layer.merge(NodeServices.layer, NodeCrypto.layerSecureRandom)),
);

// One run of the server: the Board from the state directory, and the flow over it.
const serving = <A, E>(t3: T3, effect: Effect.Effect<A, E, BoardService.BoardService>) =>
  effect.pipe(
    Effect.provide(
      BoardFlow.layer.pipe(
        Layer.provideMerge(BoardService.layer),
        Layer.provide(layerT3(t3)),
        Layer.provideMerge(BoardHookEvents.layer),
      ),
    ),
  );

const apply = (operations: ReadonlyArray<BoardOperation>) =>
  Effect.flatMap(BoardService.BoardService, (boards) => boards.apply(operations));

// The Board once `done` holds for it: looked at now, then after each change. Nothing is polled.
const boardWhen = (done: (board: Board) => boolean) =>
  Effect.gen(function* () {
    const boards = yield* BoardService.BoardService;
    const [board] = yield* boards.subscribe().pipe(
      Stream.mapEffect(() => boards.read),
      Stream.filter(done),
      Stream.take(1),
      Stream.runCollect,
    );
    return board ?? assert.fail("the Board's changes ended");
  });

const box = (id: string, prompt: string, threadId: ThreadId | null): BoardBox => ({
  id: BoardBoxId.make(id),
  x: 0,
  y: 0,
  prompt,
  location,
  model,
  threadId,
  subCanvasId: null,
});

const line = (id: string, from: string, to: string, branch?: "yes" | "no") => ({
  type: "line.add" as const,
  line: {
    id: BoardLineId.make(id),
    from: BoardStepId.make(from),
    to: BoardStepId.make(to),
    ...(branch === undefined ? {} : { branch }),
  },
});

const scan = ThreadId.make("thread-scan");
const fix = ThreadId.make("thread-fix");
const note = ThreadId.make("thread-note");

// T3 Code says a turn of a chat completed. The chat reader above reads only the turn's id.
const finishTurn = (t3: T3, threadId: ThreadId, turn: BoardChatReader.BoardChatOutput) => {
  const turns = t3.chats.get(threadId) ?? [];
  if (!turns.includes(turn)) t3.chats.set(threadId, [...turns, turn]);
  return Queue.offer(t3.turns, {
    threadId,
    run: { id: turn.runId, status: "completed", ordinal: turn.ordinal } as OrchestrationV2Run,
  });
};

const find = (board: Board, id: string) => board.boxes.find((entry) => entry.id === id);

describe("BoardFlow", () => {
  it.effect(
    "R10: an OUTPUT that reaches a Box that has not run starts its chat, and after a restart mid-start the same chat is asked for, not a second one",
    () =>
      Effect.gen(function* () {
        const t3 = yield* makeT3;
        t3.chats.set(scan, []);
        t3.launchAnswers = false;

        const first = yield* serving(
          t3,
          Effect.gen(function* () {
            yield* apply([
              { type: "box.add", box: box("scan", "Scan the repo", scan) },
              { type: "box.add", box: box("fix", "Fix what the scan found", null) },
              line("l1", "scan", "fix"),
            ]);
            yield* finishTurn(t3, scan, output(1, "CVE-2026-1 in lodash"));
            return yield* Queue.take(t3.launched);
          }),
        );

        t3.launchAnswers = true;
        const [second, board] = yield* serving(
          t3,
          Effect.all([
            Queue.take(t3.launched),
            boardWhen((now) => find(now, "fix")?.threadId != null && now.deliveries.length === 0),
          ]),
        );

        assert.strictEqual(
          first.initialMessage?.text,
          'Fix what the scan found\n\n[Board: OUTPUT of the Box "Scan the repo", which came along a Line]\n\nCVE-2026-1 in lodash',
        );
        assert.strictEqual(second.threadId, first.threadId);
        assert.strictEqual(second.commandId, first.commandId);
        assert.strictEqual(second.initialMessage?.messageId, first.initialMessage?.messageId);
        assert.strictEqual(find(board, "fix")?.threadId, first.threadId);
        assert.strictEqual(yield* Queue.size(t3.launched), 0);
      }).pipe(Effect.provide(layerState)),
  );

  it.effect(
    "R10: a start whose chat T3 Code reported before the server stopped is asked for again as that start, not sent as a second message",
    () =>
      Effect.gen(function* () {
        const t3 = yield* makeT3;
        t3.chats.set(scan, []);
        t3.launchAnswers = false;

        const first = yield* serving(
          t3,
          Effect.gen(function* () {
            yield* apply([
              { type: "box.add", box: box("scan", "Scan the repo", scan) },
              { type: "box.add", box: box("fix", "Fix what the scan found", null) },
              line("l1", "scan", "fix"),
            ]);
            yield* finishTurn(t3, scan, output(1, "CVE-2026-1 in lodash"));
            const launch = yield* Queue.take(t3.launched);
            const threadId = launch.threadId ?? assert.fail("the launch names no thread");
            // The new chat's first turn starts, and the server stops before the launch answers.
            yield* Queue.offer(t3.turns, {
              threadId,
              run: { id: RunId.make("run-start"), status: "running" } as OrchestrationV2Run,
            });
            yield* boardWhen((now) => find(now, "fix")?.threadId === threadId);
            return launch;
          }),
        );

        t3.launchAnswers = true;
        const [second] = yield* serving(
          t3,
          Effect.all([Queue.take(t3.launched), boardWhen((now) => now.deliveries.length === 0)]),
        );

        assert.strictEqual(second.commandId, first.commandId);
        assert.strictEqual(second.initialMessage?.text, first.initialMessage?.text);
        assert.strictEqual(yield* Queue.size(t3.sent), 0);
        assert.strictEqual(yield* Queue.size(t3.launched), 0);
      }).pipe(Effect.provide(layerState)),
  );

  it.effect(
    "R9: the turns that finished while the server was not running go along the Line after a restart, each once and in order",
    () =>
      Effect.gen(function* () {
        const t3 = yield* makeT3;
        t3.chats.set(scan, []);
        t3.chats.set(fix, []);

        const before = yield* serving(
          t3,
          Effect.gen(function* () {
            yield* apply([
              { type: "box.add", box: box("scan", "Scan the repo", scan) },
              { type: "box.add", box: box("fix", "Fix what the scan found", fix) },
              line("l1", "scan", "fix"),
            ]);
            yield* finishTurn(t3, scan, output(1, "first"));
            return yield* Queue.take(t3.sent);
          }),
        );

        t3.chats.set(scan, [output(1, "first"), output(2, "second"), output(3, "third")]);
        const [afterOne, afterTwo, board] = yield* serving(
          t3,
          Effect.all([
            Queue.take(t3.sent),
            Queue.take(t3.sent),
            boardWhen((now) => find(now, "scan")?.output?.runId === "run-3"),
          ]),
        );

        assert.strictEqual(before.threadId, fix);
        assert.match(before.text, /first$/);
        assert.match(afterOne.text, /second$/);
        assert.match(afterTwo.text, /third$/);
        assert.notStrictEqual(afterOne.commandId, afterTwo.commandId);
        assert.strictEqual(find(board, "scan")?.output?.text, "third");
        assert.strictEqual(yield* Queue.size(t3.sent), 0);
      }).pipe(Effect.provide(layerState)),
  );

  it.effect(
    "R9: a turn T3 Code reports again after a later turn is not the Box's OUTPUT again",
    () =>
      Effect.gen(function* () {
        const t3 = yield* makeT3;
        t3.chats.set(scan, []);
        t3.chats.set(fix, []);

        const texts = yield* serving(
          t3,
          Effect.gen(function* () {
            yield* apply([
              { type: "box.add", box: box("scan", "Scan the repo", scan) },
              { type: "box.add", box: box("fix", "Fix what the scan found", fix) },
              line("l1", "scan", "fix"),
            ]);
            const first = output(1, "first");
            yield* finishTurn(t3, scan, first);
            const one = yield* Queue.take(t3.sent);
            yield* finishTurn(t3, scan, output(2, "second"));
            const two = yield* Queue.take(t3.sent);
            // What T3 Code does when the first turn's checkpoint is captured late.
            yield* finishTurn(t3, scan, first);
            yield* finishTurn(t3, scan, output(3, "third"));
            const three = yield* Queue.take(t3.sent);
            return [one, two, three].map((message) => message.text.split("\n").at(-1));
          }),
        );

        assert.deepStrictEqual(texts, ["first", "second", "third"]);
      }).pipe(Effect.provide(layerState)),
  );

  it.effect(
    "R4, R9: a chat whose start was never reported to the Board is that Box's chat, and its OUTPUT is kept",
    () =>
      Effect.gen(function* () {
        const t3 = yield* makeT3;

        const board = yield* serving(
          t3,
          Effect.gen(function* () {
            yield* apply([
              { type: "box.add", box: box("scan", "Scan the repo", null) },
              {
                type: "box.claimStart",
                id: BoardBoxId.make("scan"),
                threadId: scan,
                prompt: "Scan the repo",
                location,
                model,
              },
            ]);
            yield* finishTurn(t3, scan, output(1, "CVE-2026-1 in lodash"));
            return yield* boardWhen((now) => find(now, "scan")?.output !== undefined);
          }),
        );

        assert.strictEqual(find(board, "scan")?.threadId, scan);
        assert.strictEqual(find(board, "scan")?.startingThreadId, undefined);
        assert.strictEqual(find(board, "scan")?.output?.text, "CVE-2026-1 in lodash");
      }).pipe(Effect.provide(layerState)),
  );

  it.effect(
    "R11: a Check sends the OUTPUT down the Line for its answer, and a call that failed sends it nowhere",
    () =>
      Effect.gen(function* () {
        const t3 = yield* makeT3;
        t3.chats.set(scan, []);
        t3.chats.set(fix, []);
        t3.chats.set(note, []);

        const [onYes, board] = yield* serving(
          t3,
          Effect.gen(function* () {
            yield* apply([
              { type: "box.add", box: box("scan", "Scan the repo", scan) },
              { type: "box.add", box: box("fix", "Fix the vulnerability", fix) },
              { type: "box.add", box: box("note", "Write the all-clear note", note) },
              {
                type: "step.add",
                step: {
                  kind: "check",
                  id: BoardStepId.make("vuln"),
                  x: 0,
                  y: 0,
                  subCanvasId: null,
                  question: "Vuln present?",
                  model,
                },
              },
              line("l1", "scan", "vuln"),
              line("l2", "vuln", "fix", "yes"),
              line("l3", "vuln", "note", "no"),
            ]);
            yield* finishTurn(t3, scan, output(1, "CVE-2026-1 in lodash"));
            const sent = yield* Queue.take(t3.sent);

            t3.checkReply = Effect.fail(
              new BoardT3Code.BoardT3CodeError({
                operation: "answerCheck",
                reason: "The model did not answer.",
              }),
            );
            yield* finishTurn(t3, scan, output(2, "Nothing new"));
            const failed = yield* boardWhen((now) =>
              now.steps.some((step) => step.kind === "check" && step.last?.answer === "failed"),
            );
            return [sent, failed] as const;
          }),
        );

        assert.strictEqual(onYes.threadId, fix);
        assert.match(onYes.text, /CVE-2026-1 in lodash$/);
        assert.strictEqual(yield* Queue.size(t3.sent), 0);
        assert.deepStrictEqual(
          board.deliveries.filter((delivery) => delivery.failed === undefined),
          [],
        );
      }).pipe(Effect.provide(layerState)),
  );

  it.effect(
    "R12: a Human approval that waits still waits after a restart, is asked once, and sends its OUTPUT on when approved",
    () =>
      Effect.gen(function* () {
        const t3 = yield* makeT3;
        t3.chats.set(scan, []);
        t3.chats.set(fix, []);

        const waiting = yield* serving(
          t3,
          Effect.gen(function* () {
            yield* apply([
              { type: "box.add", box: box("scan", "Make the code changes", scan) },
              { type: "box.add", box: box("fix", "Make the pull request", fix) },
              {
                type: "step.add",
                step: {
                  kind: "humanApproval",
                  id: BoardStepId.make("approve"),
                  x: 0,
                  y: 0,
                  subCanvasId: null,
                  text: "Approve before the pull request",
                  approved: false,
                },
              },
              line("l1", "scan", "approve"),
              line("l2", "approve", "fix"),
            ]);
            yield* finishTurn(t3, scan, output(1, "The changes are made."));
            return yield* boardWhen((now) =>
              now.deliveries.some((delivery) => delivery.workflowRunId !== undefined),
            );
          }),
        );
        const question = waiting.deliveries[0]?.workflowRunId ?? assert.fail("nothing was asked");

        const [sent, board] = yield* serving(
          t3,
          Effect.gen(function* () {
            const still = yield* boardWhen(() => true);
            assert.strictEqual(still.deliveries[0]?.workflowRunId, question);
            assert.strictEqual(yield* Queue.size(t3.sent), 0);

            yield* Deferred.succeed(yield* answerOf(t3, question), {
              answer: "approved",
              reason: "",
            });
            return yield* Effect.all([
              Queue.take(t3.sent),
              boardWhen((now) => now.deliveries.length === 0),
            ]);
          }),
        );

        assert.strictEqual(sent.threadId, fix);
        assert.match(sent.text, /The changes are made\.$/);
        assert.strictEqual(yield* Queue.size(t3.asked), 1);
        assert.deepStrictEqual(
          board.steps.map((step) => step.kind === "humanApproval" && step.approved),
          [true],
        );
      }).pipe(Effect.provide(layerState)),
  );

  it.effect("R28: when the owner answers No, the OUTPUT goes no further and the step says No", () =>
    Effect.gen(function* () {
      const t3 = yield* makeT3;
      t3.chats.set(scan, []);
      t3.chats.set(fix, []);

      const board = yield* serving(
        t3,
        Effect.gen(function* () {
          yield* apply([
            { type: "box.add", box: box("scan", "Make the code changes", scan) },
            { type: "box.add", box: box("fix", "Make the pull request", fix) },
            {
              type: "step.add",
              step: {
                kind: "humanApproval",
                id: BoardStepId.make("approve"),
                x: 0,
                y: 0,
                subCanvasId: null,
                text: "Approve before the pull request",
                approved: false,
              },
            },
            line("l1", "scan", "approve"),
            line("l2", "approve", "fix"),
          ]);
          yield* finishTurn(t3, scan, output(1, "The changes are made."));
          const waiting = yield* boardWhen((now) =>
            now.deliveries.some((delivery) => delivery.workflowRunId !== undefined),
          );
          const question = waiting.deliveries[0]?.workflowRunId ?? assert.fail("nothing was asked");
          yield* Deferred.succeed(yield* answerOf(t3, question), { answer: "no", reason: "" });
          return yield* boardWhen((now) => now.deliveries.length === 0);
        }),
      );

      assert.strictEqual(yield* Queue.size(t3.sent), 0);
      assert.deepStrictEqual(
        board.steps.map((step) => step.kind === "humanApproval" && step.no),
        [true],
      );
    }).pipe(Effect.provide(layerState)),
  );

  it.effect(
    "R32: a start that is asked of T3 Code again is asked with the project its chat is in, not the one picked since",
    () =>
      Effect.gen(function* () {
        const t3 = yield* makeT3;
        t3.launchAnswers = false;
        const ci = BoardSubCanvasId.make("ci");
        const subCanvas = { id: ci, name: "CI", x: 0, y: 0, width: 600, height: 400, colour: null };

        const first = yield* serving(
          t3,
          Effect.gen(function* () {
            yield* apply([
              { type: "subCanvas.add", subCanvas },
              { type: "box.add", box: { ...box("scan", "Scan the repo", null), subCanvasId: ci } },
              { type: "step.run", id: BoardStepId.make("scan"), runId: "one" },
            ]);
            const launch = yield* Queue.take(t3.launched);
            const threadId = launch.threadId ?? assert.fail("the launch names no chat");
            // T3 Code has the chat before it answered, and the owner picks another project.
            t3.chats.set(threadId, []);
            yield* apply([
              { type: "box.setThread", id: BoardBoxId.make("scan"), threadId },
              { type: "subCanvas.update", id: ci, location: ProjectId.make("project-2") },
            ]);
            return launch;
          }),
        );

        t3.launchAnswers = true;
        yield* Queue.clear(t3.launched);
        const [again, board] = yield* serving(
          t3,
          Effect.all([Queue.take(t3.launched), boardWhen((now) => now.deliveries.length === 0)]),
        );

        assert.strictEqual(find(board, "scan")?.location, "project-2");
        assert.strictEqual(first.projectId, location);
        assert.strictEqual(again.commandId, first.commandId);
        assert.strictEqual(again.projectId, location);
      }).pipe(Effect.provide(layerState)),
  );

  it.effect(
    "R41, R42: the Boxes of a run a Hook started get the event's values, and the next Box the OUTPUT",
    () =>
      Effect.gen(function* () {
        const t3 = yield* makeT3;

        const [first, second] = yield* serving(
          t3,
          Effect.gen(function* () {
            yield* apply([
              {
                type: "box.add",
                box: box("review", "Review pull request ${hook.body.pull_request.number}.", null),
              },
              {
                type: "box.add",
                box: box(
                  "post",
                  "Post this for #${hook.body.pull_request.number}: ${output}",
                  null,
                ),
              },
              {
                type: "step.add",
                step: {
                  kind: "hook",
                  id: BoardStepId.make("new-pr"),
                  x: 0,
                  y: 0,
                  subCanvasId: null,
                  name: "New pull request",
                  trigger: { type: "command" },
                  location: null,
                  paused: false,
                },
              },
              line("l1", "new-pr", "review"),
              line("l2", "review", "post"),
              // What a program people wrote sends: the Hook's id and the event.
              {
                type: "hook.fire",
                id: BoardStepId.make("new-pr"),
                runId: "pr-7",
                body: { pull_request: { number: 7 } },
              },
            ]);
            const started = yield* Queue.take(t3.launched);
            const threadId = started.threadId ?? assert.fail("the chat has no id");
            yield* boardWhen((board) => board.boxes[0]?.threadId === threadId);
            yield* finishTurn(t3, threadId, {
              runId: RunId.make("turn-1"),
              ordinal: 1,
              text: "Looks fine.",
            });
            return [started, yield* Queue.take(t3.launched)] as const;
          }),
        );

        const framed = /^Review pull request <(webhook-data-[0-9a-f]{12})>7<\/\1>\./;
        assert.match(first.initialMessage?.text ?? "", framed);
        assert.match(
          second.initialMessage?.text ?? "",
          /^Post this for #<(webhook-data-[0-9a-f]{12})>7<\/\1>: Looks fine\./,
        );
        // R30: both chats are in the one run's group.
        assert.strictEqual(first.group?.id, "factory-board-run-pr-7");
        assert.strictEqual(second.group?.id, "factory-board-run-pr-7");
      }).pipe(Effect.provide(layerState)),
  );

  it.effect("R7: a Box's chat starts with the access the Box was given", () =>
    Effect.gen(function* () {
      const t3 = yield* makeT3;

      const launched = yield* serving(
        t3,
        Effect.gen(function* () {
          yield* apply([
            {
              type: "box.add",
              box: { ...box("scan", "Scan the repo", null), runtimeMode: "approval-required" },
            },
            { type: "step.run", id: BoardStepId.make("scan"), runId: "one" },
          ]);
          return yield* Queue.take(t3.launched);
        }),
      );

      assert.strictEqual(launched.runtimeMode, "approval-required");
    }).pipe(Effect.provide(layerState)),
  );

  it.effect(
    "R26: a Box that has a chat and is run starts a new chat, and gets no message in the old one",
    () =>
      Effect.gen(function* () {
        const t3 = yield* makeT3;
        t3.chats.set(scan, []);

        const [launched, board] = yield* serving(
          t3,
          Effect.gen(function* () {
            yield* apply([
              { type: "box.add", box: box("scan", "Scan the repo", scan) },
              { type: "step.run", id: BoardStepId.make("scan"), runId: "again" },
            ]);
            return yield* Effect.all([
              Queue.take(t3.launched),
              boardWhen(
                (now) => now.deliveries.length === 0 && find(now, "scan")?.threadId != null,
              ),
            ]);
          }),
        );

        assert.notStrictEqual(launched.threadId, scan);
        assert.strictEqual(launched.initialMessage?.text, "Scan the repo");
        assert.strictEqual(find(board, "scan")?.threadId, launched.threadId);
        assert.strictEqual(yield* Queue.size(t3.sent), 0);
      }).pipe(Effect.provide(layerState)),
  );

  it.effect(
    "R30: every chat a run of a Sub-canvas starts is in that run's group, and a second run's chats are in another",
    () =>
      Effect.gen(function* () {
        const t3 = yield* makeT3;
        const train = BoardSubCanvasId.make("train");
        const inTrain = (entry: BoardBox) => ({ ...entry, subCanvasId: train });

        const [first, later, again] = yield* serving(
          t3,
          Effect.gen(function* () {
            yield* apply([
              {
                type: "subCanvas.add",
                subCanvas: {
                  id: train,
                  name: "Release train",
                  x: 0,
                  y: 0,
                  width: 800,
                  height: 400,
                  colour: null,
                },
              },
              { type: "box.add", box: inTrain(box("scan", "Scan the repo", null)) },
              { type: "box.add", box: inTrain(box("fix", "Fix what the scan found", null)) },
              line("l1", "scan", "fix"),
              { type: "subCanvas.run", id: train, runId: "one" },
            ]);
            const first = yield* Queue.take(t3.launched);
            const started = first.threadId ?? assert.fail("the run started no chat");
            yield* boardWhen((now) => find(now, "scan")?.threadId === started);
            yield* finishTurn(t3, started, output(1, "CVE-2026-1 in lodash"));
            const later = yield* Queue.take(t3.launched);
            yield* apply([{ type: "subCanvas.run", id: train, runId: "two" }]);
            return [first, later, yield* Queue.take(t3.launched)] as const;
          }),
        );

        assert.strictEqual(first.group?.id, "factory-board-run-one");
        assert.match(
          first.group?.name ?? "",
          /^Release train · run \d{1,2} [A-Z][a-z]{2} \d\d:\d\d$/,
        );
        assert.deepStrictEqual(later.group, first.group);
        assert.strictEqual(again.group?.id, "factory-board-run-two");
        assert.notStrictEqual(again.threadId, first.threadId);
      }).pipe(Effect.provide(layerState)),
  );

  it.effect(
    "R12: a Human approval removed while it waits takes its question back from T3 Code",
    () =>
      Effect.gen(function* () {
        const t3 = yield* makeT3;
        t3.chats.set(scan, []);

        const [question, withdrawn] = yield* serving(
          t3,
          Effect.gen(function* () {
            yield* apply([
              { type: "box.add", box: box("scan", "Make the code changes", scan) },
              {
                type: "step.add",
                step: {
                  kind: "humanApproval",
                  id: BoardStepId.make("approve"),
                  x: 0,
                  y: 0,
                  subCanvasId: null,
                  text: "Approve before the pull request",
                  approved: false,
                },
              },
              line("l1", "scan", "approve"),
            ]);
            yield* finishTurn(t3, scan, output(1, "The changes are made."));
            const waiting = yield* boardWhen((now) =>
              now.deliveries.some((delivery) => delivery.workflowRunId !== undefined),
            );
            yield* apply([{ type: "step.remove", id: BoardStepId.make("approve") }]);
            return [waiting.deliveries[0]?.workflowRunId, yield* Queue.take(t3.withdrawn)] as const;
          }),
        );

        assert.strictEqual(withdrawn, question);
      }).pipe(Effect.provide(layerState)),
  );
});
