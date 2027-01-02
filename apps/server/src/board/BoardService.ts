import {
  Board,
  type BoardAddChatsInput,
  type BoardAddChatsResult,
  type BoardApplyResult,
  type BoardBox,
  type BoardChatReadError,
  type BoardChatUsageStreamItem,
  type BoardCommandLine,
  type BoardOperation,
  type BoardStepId,
  BoardStorageError,
  type BoardStreamItem,
} from "@t3tools/contracts/board";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  applyBoardOperations,
  boardStep,
  EMPTY_BOARD,
  isBoardTrigger,
  withHistoryOfBoxes,
} from "@t3tools/shared/board";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveSelfInvocation, selfInvocationArgs } from "@t3tools/shared/nodeRuntime";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SynchronizedRef from "effect/SynchronizedRef";

import { resolveInstallLauncher, resolveServerInstallation } from "../cli/invocation.ts";
import * as ServerConfig from "../config.ts";
import { definitionsOverride } from "../workflows/WorkflowRuntime.ts";
import * as BoardChatReader from "./BoardChatReader.ts";
import {
  type BoardEmittingOperation,
  type BoardTriggerEvent,
  eventsOfRuns,
  liveRunGroups,
  runStartedAt,
  triggerEventOfBody,
} from "./BoardFlow.logic.ts";
import * as BoardTriggerEvents from "./BoardTriggerEvents.ts";

/**
 * The one Board of this environment (R2). It is stored as `board.json` in the state directory, the
 * way T3 Code stores `settings.json` and `keybindings.json` (../config.ts), so it survives a restart,
 * and every change is sent to every subscriber, so all connected clients show the same Board (R8).
 */
export class BoardService extends Context.Service<
  BoardService,
  {
    /** The Board as it is stored right now. */
    readonly read: Effect.Effect<Board, BoardStorageError>;
    /** The whole Board once, then every accepted batch of operations, for as long as it is read. */
    readonly subscribe: () => Stream.Stream<BoardStreamItem, BoardStorageError>;
    /**
     * Applies the operations in order, stores the result and tells every subscriber. R4: a start
     * is taken back only when T3 Code has no such thread; when it has, the Box becomes that chat.
     * Operations from a client or an agent must be decoded as `BoardEditOperation` first.
     */
    readonly apply: (
      operations: ReadonlyArray<BoardOperation>,
    ) => Effect.Effect<BoardApplyResult, BoardStorageError>;
    /**
     * R36: starts a Trigger for T3 Code's scheduler. A paused Trigger starts only `byHand`. R41:
     * `event` is what the Trigger emits to the Boxes of the run.
     */
    readonly fireTrigger: (input: {
      readonly id: BoardStepId;
      readonly runId: string;
      readonly byHand: boolean;
      readonly event: BoardTriggerEvent | null;
    }) => Effect.Effect<BoardApplyResult, BoardStorageError>;
    /** R15: makes a Box of each existing chat. A chat that is already a Box, or is gone, adds none. */
    readonly addChats: (
      input: BoardAddChatsInput,
    ) => Effect.Effect<BoardAddChatsResult, BoardStorageError | BoardChatReadError>;
    /**
     * R37: how a program on this machine reaches this Board. It names this server's own program
     * and home, because a `t3` on the PATH can be another install.
     */
    readonly commandLine: Effect.Effect<BoardCommandLine>;
    /** R35: the usage of a chat as T3 Code holds it, then each change of it (`BoardChatReader`). */
    readonly chatUsage: (
      threadId: ThreadId,
    ) => Stream.Stream<BoardChatUsageStreamItem, BoardChatReadError>;
  }
>()("t3/board/BoardService") {}

const BoardJson = Schema.fromJsonString(Board);
const decodeBoard = Schema.decodeUnknownEffect(BoardJson);
const encodeBoard = Schema.encodeEffect(BoardJson);
// R33: whether a stored Board has a history. Decoding the Board gives one without it an empty
// history, which says nothing about the file.
const decodeStoredHistory = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ runs: Schema.optionalKey(Schema.Unknown) })),
);

// ../cli/board.ts: what a Trigger's workflow file and a person's own command start a Trigger with.
const APPLY_COMMAND = ["board", "apply"] as const;
// Electron opens the desktop app unless it runs as Node (../terminal/browserCommand.ts sets it too).
const RUN_AS_NODE = "ELECTRON_RUN_AS_NODE";
const ENV_PROGRAM = "env";

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir, baseDir, devUrl, mode, workflowsDir } = yield* ServerConfig.ServerConfig;
  const chats = yield* BoardChatReader.BoardChatReader;
  const events = yield* BoardTriggerEvents.BoardTriggerEvents;
  const boardPath = path.join(stateDir, "board.json");

  // None until the file has been read. A failed read stays None, so the next call reads again and
  // a file that cannot be decoded is never overwritten with an empty Board.
  const state = yield* SynchronizedRef.make(Option.none<Board>());
  // Every subscriber must see every batch, in order, or its Board would differ from the stored one.
  const changes = yield* PubSub.unbounded<Extract<BoardStreamItem, { type: "operations" }>>();

  const readStored = Effect.fn("BoardService.readStored")(function* () {
    const raw = yield* fs.readFileString(boardPath).pipe(
      Effect.asSome,
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.succeedNone,
      ),
      Effect.mapError((cause) => new BoardStorageError({ operation: "read", cause })),
    );
    if (Option.isNone(raw)) return EMPTY_BOARD;
    const stored = yield* decodeBoard(raw.value).pipe(
      Effect.mapError((cause) => new BoardStorageError({ operation: "decode", cause })),
    );
    const history = yield* decodeStoredHistory(raw.value).pipe(
      Effect.mapError((cause) => new BoardStorageError({ operation: "decode", cause })),
    );
    // R33: a Board stored before its history was kept is read with the runs its Boxes are of.
    // One stored with a history keeps it as it is: what was removed from it stays removed.
    return "runs" in history ? stored : withHistoryOfBoxes(stored);
  });

  const store = Effect.fn("BoardService.store")(
    function* (board: Board) {
      const contents = yield* encodeBoard(board);
      yield* writeFileStringAtomically({ filePath: boardPath, contents: `${contents}\n` }).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
      );
    },
    Effect.mapError((cause) => new BoardStorageError({ operation: "write", cause })),
  );

  // R41: a server that stopped between keeping an event and dropping it left the event's file.
  const loaded = (current: Option.Option<Board>) =>
    Option.isSome(current)
      ? Effect.succeed(current.value)
      : Effect.tap(readStored(), (board) => events.keepOnly(liveRunGroups(board)));

  const current = SynchronizedRef.modifyEffect(state, (stored) =>
    Effect.map(loaded(stored), (board) => [board, Option.some(board)] as const),
  );

  // R4: T3 Code can make the thread and still answer a start with a failure. Taking the start
  // back then would leave a chat that is no Box, and a second start would make a second chat. Null
  // when the thread cannot be read: the start stays asked for and can be asked for again.
  const settled = Effect.fn("BoardService.settled")(function* (operation: BoardOperation) {
    if (operation.type !== "box.releaseStart") return operation;
    const chat = yield* Effect.option(chats.read(operation.threadId));
    if (Option.isNone(chat)) return null;
    return chat.value === null
      ? operation
      : ({ type: "box.setThread", id: operation.id, threadId: operation.threadId } as const);
  });

  // R8, R10: a Line drawn from a Box that already finished carries its OUTPUT at once. A Box
  // whose chat is working, or whose latest turn finished and is not the Box's OUTPUT yet, has a
  // newer OUTPUT coming, and that one goes along the Line instead. Read while the Board is held,
  // so that OUTPUT cannot be stored between this read and the Line.
  const carrying = Effect.fn("BoardService.carrying")(function* (
    board: Board,
    operation: BoardOperation,
  ) {
    if (operation.type !== "line.add") return operation;
    const from = board.boxes.find((box) => box.id === operation.line.from);
    const line = { type: operation.type, line: operation.line };
    if (from === undefined || from.threadId === null || from.output === undefined) return line;
    const { threadId, output } = from;
    const carry = yield* Effect.gen(function* () {
      const chat = yield* chats.read(threadId);
      if (chat === null || chat.working) return false;
      const latest = yield* chats.latestOutput(threadId);
      return latest === null || latest.runId === output.runId;
    }).pipe(Effect.orElseSucceed(() => false));
    return { ...line, carry };
  });

  // R30: a run is named with when it started. The time is this server's, whoever asked.
  const timed = Effect.fn("BoardService.timed")(function* (operation: BoardOperation) {
    if (
      operation.type !== "step.run" &&
      operation.type !== "subCanvas.run" &&
      operation.type !== "trigger.fire"
    ) {
      return operation;
    }
    const now = DateTime.setZone(yield* DateTime.now, DateTime.zoneMakeLocal());
    return { ...operation, at: runStartedAt(now) };
  });

  // Untraced: it runs in the span of `apply` or of `fireTrigger`.
  const applyEmitting = Effect.fnUntraced(
    function* (requests: ReadonlyArray<BoardEmittingOperation>) {
      const asked = yield* Effect.forEach(requests, ({ operation, event }) =>
        Effect.map(settled(operation), (known) =>
          known === null ? null : { operation: known, event },
        ),
      );
      const kept = asked.filter((request) => request !== null);
      return yield* SynchronizedRef.modifyEffect(state, (stored) =>
        Effect.gen(function* () {
          const board = yield* loaded(stored);
          const carried = yield* Effect.forEach(kept, ({ operation, event }) =>
            carrying(board, operation).pipe(
              Effect.flatMap(timed),
              Effect.map((ready): BoardEmittingOperation => ({ operation: ready, event })),
            ),
          );
          const result = applyBoardOperations(
            board,
            carried.map(({ operation }) => operation),
          );
          const accepted = carried.filter((_, index) => result.applied[index]);
          if (accepted.length > 0) {
            // R41: kept before the Board is stored, so no Box of a run starts without its event.
            yield* Effect.forEach(
              eventsOfRuns(board, accepted),
              ({ groups, event }) => events.save(groups, event),
              { discard: true },
            ).pipe(
              Effect.andThen(store(result.board)),
              Effect.tapError(() => events.keepOnly(liveRunGroups(board))),
            );
            yield* PubSub.publish(changes, {
              type: "operations",
              operations: accepted.map(({ operation }) => operation),
              revision: result.board.revision,
            });
            // R41: an event is kept while a Box is of its run, so a Box joined later has it too.
            const live = liveRunGroups(result.board);
            if ([...liveRunGroups(board)].some((group) => !live.has(group))) {
              yield* events.keepOnly(live);
            }
          }
          let next = 0;
          const applied = asked.map(
            (request) => request !== null && result.applied[next++] === true,
          );
          return [{ applied, revision: result.board.revision }, Option.some(result.board)] as const;
        }),
      );
    },
    // A cancelled request must not store a change without telling the subscribers.
    Effect.uninterruptible,
  );

  const apply: BoardService["Service"]["apply"] = Effect.fn("BoardService.apply")(
    function* (operations) {
      return yield* applyEmitting(
        operations.map((operation) => {
          if (operation.type !== "trigger.fire" || operation.body === undefined) {
            return { operation, event: null };
          }
          // R41: the body can be as large as a webhook, so the subscribers are not sent it.
          const { body, ...fire } = operation;
          return { operation: fire, event: triggerEventOfBody(body) };
        }),
      );
    },
  );

  const fireTrigger: BoardService["Service"]["fireTrigger"] = Effect.fn("BoardService.fireTrigger")(
    function* ({ id, runId, byHand, event }) {
      const board = yield* current;
      // `step.run` runs any step, and a task of T3 Code's starts only a Trigger.
      if (!isBoardTrigger(boardStep(board, id))) {
        return { applied: [false], revision: board.revision };
      }
      const type = byHand ? "step.run" : "trigger.fire";
      return yield* applyEmitting([{ operation: { type, id, runId }, event }]);
    },
  );

  const subscribe: BoardService["Service"]["subscribe"] = () =>
    Stream.unwrap(
      Effect.gen(function* () {
        // Subscribe before reading so a change between the two is not lost. Such a change is
        // then in the snapshot and in the subscription; its revision says so, and it is not sent.
        const subscription = yield* PubSub.subscribe(changes);
        const board = yield* current;
        return Stream.concat(
          Stream.succeed<BoardStreamItem>({ type: "snapshot", board }),
          Stream.fromSubscription(subscription).pipe(
            Stream.filter((item) => item.revision > board.revision),
          ),
        );
      }),
    );

  const addChats: BoardService["Service"]["addChats"] = Effect.fn("BoardService.addChats")(
    function* (input) {
      const boxes: Array<BoardBox> = [];
      for (const chat of input.chats) {
        const read = yield* chats.read(chat.threadId);
        if (read === null) continue;
        boxes.push({
          id: chat.boxId,
          x: chat.x,
          y: chat.y,
          // R15: the chat's starting message becomes the Box's prompt, and its model and location
          // are the chat's. R7: so is its access, which a run of the Box starts the next chat with.
          prompt: read.prompt,
          location: read.location,
          model: read.model,
          runtimeMode: read.runtimeMode,
          threadId: chat.threadId,
          subCanvasId: chat.subCanvasId ?? null,
        });
      }
      const { applied } = yield* apply(boxes.map((box) => ({ type: "box.add", box })));
      return { boxes: boxes.filter((_, index) => applied[index]) };
    },
  );

  const ownProgram = Effect.gen(function* () {
    // A terminal of the desktop app hands its shim on to each server that is started in it.
    const shim = mode === "desktop" ? yield* resolveInstallLauncher : Option.none<string>();
    if (Option.isSome(shim)) return [shim.value] as const;
    const installation = yield* resolveServerInstallation;
    // An update can remove the version of the executable that runs now.
    if (installation?.kind === "t3-launcher") return [installation.launcher] as const;
    const self = yield* resolveSelfInvocation();
    const own = [self.command, ...selfInvocationArgs(self, [])] as const;
    const asNode = (yield* HostProcess.Environment)[RUN_AS_NODE];
    return self.entrypoint === undefined || asNode === undefined
      ? own
      : ([ENV_PROGRAM, `${RUN_AS_NODE}=${asNode}`, ...own] as const);
  });

  // A state that `--base-dir` does not lead to has a dev URL (../terminal/browserCommand.ts).
  const { stateDir: stateOfBaseDir } = yield* ServerConfig.deriveServerPaths(baseDir, undefined);
  const location =
    stateDir === stateOfBaseDir
      ? ["--base-dir", baseDir]
      : devUrl === undefined
        ? []
        : ["--dev-url", devUrl.href];

  // ../workflows/WorkflowRuntime.ts: the variable names a folder, or one file in place of a folder.
  const workflows = path.resolve(
    Option.getOrElse(yield* Effect.orDie(definitionsOverride), () => workflowsDir),
  );
  const folderOfWorkflows = fs.stat(workflows).pipe(
    Effect.map(({ type }) => (type === "File" ? path.dirname(workflows) : workflows)),
    Effect.orElseSucceed(() => workflows),
  );

  const commandLine = Effect.gen(function* () {
    return {
      apply: [...(yield* ownProgram), ...APPLY_COMMAND, ...location] as const,
      workflowsDir: yield* folderOfWorkflows,
    };
  }).pipe(Effect.provideService(FileSystem.FileSystem, fs), Effect.provideService(Path.Path, path));

  return BoardService.of({
    read: current,
    subscribe,
    apply,
    fireTrigger,
    commandLine,
    addChats,
    chatUsage: chats.usage,
  });
});

/**
 * The Board stored in the server's state directory, with the events of its runs
 * (`BoardTriggerEvents`) beside it. Needs `ServerConfig` and `BoardChatReader`.
 */
export const layer = Layer.effect(BoardService, make).pipe(
  Layer.provideMerge(BoardTriggerEvents.layer),
);
