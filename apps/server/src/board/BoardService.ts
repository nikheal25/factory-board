import {
  Board,
  type BoardAddChatsInput,
  type BoardAddChatsResult,
  type BoardApplyResult,
  type BoardBox,
  type BoardChatReadError,
  type BoardOperation,
  BoardStorageError,
  type BoardStreamItem,
} from "@t3tools/contracts/board";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import { applyBoardOperations, EMPTY_BOARD } from "@t3tools/shared/board";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SynchronizedRef from "effect/SynchronizedRef";

import * as ServerConfig from "../config.ts";
import * as BoardChatReader from "./BoardChatReader.ts";

/**
 * The one Board of this environment (R2). It is stored as `board.json` in the state directory, the
 * way T3 Code stores `settings.json` and `keybindings.json` (../config.ts), so it survives a restart,
 * and every change is sent to every subscriber, so all connected clients show the same Board (R8).
 */
export class BoardService extends Context.Service<
  BoardService,
  {
    /** The whole Board once, then every accepted batch of operations, for as long as it is read. */
    readonly subscribe: () => Stream.Stream<BoardStreamItem, BoardStorageError>;
    /** Applies the operations in order, stores the result and tells every subscriber. */
    readonly apply: (
      operations: ReadonlyArray<BoardOperation>,
    ) => Effect.Effect<BoardApplyResult, BoardStorageError>;
    /** R15: makes a Box of each existing chat. A chat that is already a Box, or is gone, adds none. */
    readonly addChats: (
      input: BoardAddChatsInput,
    ) => Effect.Effect<BoardAddChatsResult, BoardStorageError | BoardChatReadError>;
  }
>()("t3/board/BoardService") {}

const BoardJson = Schema.fromJsonString(Board);
const decodeBoard = Schema.decodeUnknownEffect(BoardJson);
const encodeBoard = Schema.encodeEffect(BoardJson);

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const chats = yield* BoardChatReader.BoardChatReader;
  const boardPath = path.join(stateDir, "board.json");

  // None until the file has been read. A failed read stays None, so the next call reads again and
  // a file that cannot be decoded is never overwritten with an empty Board.
  const state = yield* SynchronizedRef.make(Option.none<Board>());
  // Every subscriber must see every batch, in order, or its Board would differ from the stored one.
  const changes = yield* PubSub.unbounded<ReadonlyArray<BoardOperation>>();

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
    return yield* decodeBoard(raw.value).pipe(
      Effect.mapError((cause) => new BoardStorageError({ operation: "decode", cause })),
    );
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

  const apply: BoardService["Service"]["apply"] = Effect.fn("BoardService.apply")(
    function* (operations) {
      return yield* SynchronizedRef.modifyEffect(state, (stored) =>
        Effect.gen(function* () {
          const board = yield* loaded(stored);
          const result = applyBoardOperations(board, operations);
          const accepted = operations.filter((_, index) => result.applied[index]);
          if (accepted.length > 0) {
            yield* store(result.board);
            yield* PubSub.publish(changes, accepted);
          }
          return [{ applied: result.applied }, Option.some(result.board)] as const;
        }),
      );
    },
    // A cancelled request must not store a change without telling the subscribers.
    Effect.uninterruptible,
  );

  const subscribe: BoardService["Service"]["subscribe"] = () =>
    Stream.unwrap(
      Effect.gen(function* () {
        // Subscribe before reading so a change between the two is not lost. Such a change can
        // then arrive twice, in the snapshot and as operations, which is harmless: applying an
        // operation that is already in the Board changes nothing.
        const subscription = yield* PubSub.subscribe(changes);
        const board = yield* current;
        return Stream.concat(
          Stream.succeed<BoardStreamItem>({ type: "snapshot", board }),
          Stream.fromSubscription(subscription).pipe(
            Stream.map((operations): BoardStreamItem => ({ type: "operations", operations })),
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
          // are the chat's.
          prompt: read.prompt,
          skill: null,
          location: read.location,
          model: read.model,
          threadId: chat.threadId,
        });
      }
      const { applied } = yield* apply(boxes.map((box) => ({ type: "box.add", box })));
      return { boxes: boxes.filter((_, index) => applied[index]) };
    },
  );

  return BoardService.of({ subscribe, apply, addChats });
});

export const layer = Layer.effect(BoardService, make);
