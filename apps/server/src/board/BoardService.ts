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
  boardHookRuns,
  EMPTY_BOARD,
  withHistoryOfBoxes,
} from "@t3tools/shared/board";
import * as HostProcess from "@t3tools/shared/HostProcess";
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

import { resolveEntryPath } from "../cli/invocation.ts";
import * as ServerConfig from "../config.ts";
import * as BoardChatReader from "./BoardChatReader.ts";
import { type BoardHookEvent, hookEventOfBody, runStartedAt } from "./BoardFlow.logic.ts";
import * as BoardHookEvents from "./BoardHookEvents.ts";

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
     * R36: starts a Hook for T3 Code's scheduler. `byHand` is a run the owner asked for, which a
     * paused Hook does too. R41: `event` is what the Hook emits to the Boxes of the run.
     */
    readonly fireHook: (input: {
      readonly id: BoardStepId;
      readonly runId: string;
      readonly byHand: boolean;
      readonly event: BoardHookEvent | null;
    }) => Effect.Effect<BoardApplyResult, BoardStorageError>;
    /** R15: makes a Box of each existing chat. A chat that is already a Box, or is gone, adds none. */
    readonly addChats: (
      input: BoardAddChatsInput,
    ) => Effect.Effect<BoardAddChatsResult, BoardStorageError | BoardChatReadError>;
    /** R37: how a program on this machine reaches this Board (`BoardCommandLine`). */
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

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir, baseDir, workflowsDir } = yield* ServerConfig.ServerConfig;
  const chats = yield* BoardChatReader.BoardChatReader;
  const events = yield* BoardHookEvents.BoardHookEvents;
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

  const loaded = (current: Option.Option<Board>) =>
    Option.isSome(current) ? Effect.succeed(current.value) : readStored();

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
      operation.type !== "hook.fire"
    ) {
      return operation;
    }
    const now = DateTime.setZone(yield* DateTime.now, DateTime.zoneMakeLocal());
    return { ...operation, at: runStartedAt(now) };
  });

  // R41: the runs that can still start a Box: the ones a Box or an OUTPUT on its way is of.
  const runsOf = (board: Board): ReadonlySet<string> =>
    new Set(
      [...board.boxes, ...board.deliveries].flatMap(({ run }) => (run === undefined ? [] : run.id)),
    );

  // `emitted` has the event of each operation that starts a Hook with one, by its place in
  // `operations`.
  const applyEmitting = Effect.fn("BoardService.apply")(
    function* (
      operations: ReadonlyArray<BoardOperation>,
      emitted: ReadonlyMap<number, BoardHookEvent>,
    ) {
      const asked = yield* Effect.forEach(operations, settled);
      const kept = asked.flatMap((operation, index) =>
        operation === null ? [] : [{ operation, index }],
      );
      return yield* SynchronizedRef.modifyEffect(state, (stored) =>
        Effect.gen(function* () {
          const board = yield* loaded(stored);
          const carried = yield* Effect.forEach(kept, ({ operation }) =>
            Effect.flatMap(carrying(board, operation), timed),
          );
          const result = applyBoardOperations(board, carried);
          const accepted = carried.filter((_, index) => result.applied[index]);
          if (accepted.length > 0) {
            // R41: an event is kept before the Board that starts its run is, so a Box of that
            // run never starts without it.
            yield* Effect.forEach(
              carried,
              (operation, at) => {
                const event = emitted.get(kept[at]?.index ?? -1);
                const starts = operation.type === "hook.fire" || operation.type === "step.run";
                if (event === undefined || !starts || result.applied[at] !== true) {
                  return Effect.void;
                }
                const before = applyBoardOperations(board, carried.slice(0, at)).board;
                return events.save(
                  boardHookRuns(before, operation).map((run) => run.group.id),
                  event,
                );
              },
              { discard: true },
            );
            yield* store(result.board);
            yield* PubSub.publish(changes, {
              type: "operations",
              operations: accepted,
              revision: result.board.revision,
            });
            if (emitted.size > 0) yield* events.keepOnly(runsOf(result.board));
          }
          let next = 0;
          const applied = asked.map(
            (operation) => operation !== null && result.applied[next++] === true,
          );
          return [{ applied, revision: result.board.revision }, Option.some(result.board)] as const;
        }),
      );
    },
    // A cancelled request must not store a change without telling the subscribers.
    Effect.uninterruptible,
  );

  // R41: the `body` a program sends with `hook.fire` is the event. It is kept by the server and
  // is not part of the operation the subscribers are told, which can be as large as a webhook.
  const apply: BoardService["Service"]["apply"] = (operations) => {
    const emitted = new Map<number, BoardHookEvent>();
    const told = operations.map((operation, index) => {
      if (operation.type !== "hook.fire" || operation.body === undefined) return operation;
      const { body, ...fire } = operation;
      emitted.set(index, hookEventOfBody(body));
      return fire;
    });
    return applyEmitting(told, emitted);
  };

  const fireHook: BoardService["Service"]["fireHook"] = ({ id, runId, byHand, event }) =>
    applyEmitting(
      [{ type: byHand ? "step.run" : "hook.fire", id, runId }],
      new Map(event === null ? [] : [[0, event]]),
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

  // R37: what is offered to copy must work as copied, so it names this server's own program and
  // home, not a `t3` that may be another install. T3 Code finds its own entry
  // (../cli/invocation.ts); run from a file, as a dev server is, it is run with this Node.
  const commandLine = Effect.gen(function* () {
    const entry = yield* resolveEntryPath;
    const node = yield* HostProcess.ExecutablePath;
    const script = (yield* HostProcess.Arguments)[1];
    const program = entry === script && entry !== node ? [node, entry] : [entry];
    return { apply: [...program, "board", "apply", "--base-dir", baseDir], workflowsDir };
  }).pipe(Effect.provideService(FileSystem.FileSystem, fs), Effect.provideService(Path.Path, path));

  return BoardService.of({
    read: current,
    subscribe,
    apply,
    fireHook,
    commandLine,
    addChats,
    chatUsage: chats.usage,
  });
});

/**
 * The Board stored in the server's state directory. Needs `ServerConfig`, `BoardChatReader` and
 * `BoardHookEvents`.
 */
export const layer = Layer.effect(BoardService, make);
