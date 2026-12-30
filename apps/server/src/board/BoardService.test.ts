import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  type BoardBox,
  BoardBoxId,
  type BoardStreamItem,
  type BoardSubCanvas,
  BoardSubCanvasId,
} from "@t3tools/contracts/board";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as BoardChatReader from "./BoardChatReader.ts";
import * as BoardService from "./BoardService.ts";

const location = ProjectId.make("project-1");
const model = { instanceId: ProviderInstanceId.make("claude"), model: "haiku" };
const existingChat = ThreadId.make("thread-existing");

// Stands in for the orchestrator: one chat exists, every other id is unknown.
const layerChats = Layer.succeed(
  BoardChatReader.BoardChatReader,
  BoardChatReader.BoardChatReader.of({
    read: (threadId) =>
      Effect.succeed(
        threadId === existingChat
          ? { prompt: "analyse the code\nand create understanding.md", location, model }
          : null,
      ),
  }),
);

// Each test gets its own state directory. The Board service is provided inside the test, so a test
// can build it twice over the same directory, which is what a server restart does.
const layerState = Layer.merge(
  ServerConfig.layerTest(process.cwd(), { prefix: "t3-board-test-" }),
  layerChats,
).pipe(Layer.provideMerge(NodeServices.layer));

const withBoard = <A, E>(effect: Effect.Effect<A, E, BoardService.BoardService>) =>
  effect.pipe(Effect.provide(BoardService.layer));

const snapshot = Effect.gen(function* () {
  const board = yield* BoardService.BoardService;
  const first = yield* board.subscribe().pipe(Stream.take(1), Stream.runCollect);
  const item = first[0];
  if (item?.type !== "snapshot") return assert.fail("the first item is not the Board");
  return item.board;
});

const subCanvas: BoardSubCanvas = {
  id: BoardSubCanvasId.make("ci"),
  name: "CI/CD",
  x: 10,
  y: 20,
  width: 400,
  height: 300,
  colour: "amber",
};

const box: BoardBox = {
  id: BoardBoxId.make("build"),
  x: 30,
  y: 40,
  prompt: "set up git",
  skill: "setup",
  location,
  model,
  threadId: null,
};

const claimStart = (threadId: ThreadId) =>
  ({
    type: "box.claimStart",
    id: box.id,
    threadId,
    prompt: box.prompt,
    skill: box.skill,
    location,
    model,
  }) as const;

describe("BoardService", () => {
  it.effect("R2: the Board is the same after a server restart", () =>
    Effect.gen(function* () {
      yield* withBoard(
        Effect.gen(function* () {
          const board = yield* BoardService.BoardService;
          yield* board.apply([
            { type: "subCanvas.add", subCanvas },
            { type: "box.add", box },
          ]);
        }),
      );

      const restarted = yield* withBoard(snapshot);

      assert.deepStrictEqual(restarted, { revision: 1, subCanvases: [subCanvas], boxes: [box] });
    }).pipe(Effect.provide(layerState)),
  );

  it.effect("R8: a connected client receives each change without asking again", () =>
    withBoard(
      Effect.gen(function* () {
        const board = yield* BoardService.BoardService;
        const subscribed = yield* Deferred.make<void>();
        const received = yield* board.subscribe().pipe(
          Stream.tap(() => Deferred.succeed(subscribed, undefined)),
          Stream.take(3),
          Stream.runCollect,
          Effect.forkChild,
        );
        yield* Deferred.await(subscribed);

        yield* board.apply([{ type: "subCanvas.add", subCanvas }]);
        // The second batch holds one operation that changes nothing; subscribers are not sent it.
        yield* board.apply([
          { type: "subCanvas.add", subCanvas },
          { type: "box.add", box },
        ]);

        const items: ReadonlyArray<BoardStreamItem> = yield* Fiber.join(received);
        assert.deepStrictEqual(items, [
          { type: "snapshot", board: { revision: 0, subCanvases: [], boxes: [] } },
          { type: "operations", operations: [{ type: "subCanvas.add", subCanvas }], revision: 1 },
          { type: "operations", operations: [{ type: "box.add", box }], revision: 2 },
        ]);
      }),
    ).pipe(Effect.provide(layerState)),
  );

  it.effect("R4: only the first of two starts of a Box is asked of T3 Code", () =>
    withBoard(
      Effect.gen(function* () {
        const board = yield* BoardService.BoardService;
        yield* board.apply([{ type: "box.add", box }]);
        const claim = (threadId: string) => board.apply([claimStart(ThreadId.make(threadId))]);

        const first = yield* claim("thread-1");
        const second = yield* claim("thread-2");

        assert.deepStrictEqual(first.applied, [true]);
        assert.deepStrictEqual(second.applied, [false]);
        assert.strictEqual((yield* snapshot).boxes[0]?.startingThreadId, "thread-1");
      }),
    ).pipe(Effect.provide(layerState)),
  );

  it.effect("R4: a start that made no chat is taken back, and the Box can start afresh", () =>
    withBoard(
      Effect.gen(function* () {
        const board = yield* BoardService.BoardService;
        const threadId = ThreadId.make("thread-never-made");
        yield* board.apply([{ type: "box.add", box }, claimStart(threadId)]);

        const released = yield* board.apply([{ type: "box.releaseStart", id: box.id, threadId }]);

        assert.deepStrictEqual(released.applied, [true]);
        assert.deepStrictEqual((yield* snapshot).boxes, [box]);
      }),
    ).pipe(Effect.provide(layerState)),
  );

  it.effect("R4: a start that T3 Code did make is not taken back: the Box is that chat", () =>
    withBoard(
      Effect.gen(function* () {
        const board = yield* BoardService.BoardService;
        yield* board.apply([{ type: "box.add", box }, claimStart(existingChat)]);

        yield* board.apply([{ type: "box.releaseStart", id: box.id, threadId: existingChat }]);

        assert.deepStrictEqual((yield* snapshot).boxes, [{ ...box, threadId: existingChat }]);
      }),
    ).pipe(Effect.provide(layerState)),
  );

  it.effect("R15: a dropped chat becomes a Box with the chat's starting message", () =>
    withBoard(
      Effect.gen(function* () {
        const board = yield* BoardService.BoardService;

        const added = yield* board.addChats({
          chats: [{ boxId: BoardBoxId.make("dropped"), threadId: existingChat, x: 5, y: 6 }],
        });

        const expected: BoardBox = {
          id: BoardBoxId.make("dropped"),
          x: 5,
          y: 6,
          prompt: "analyse the code\nand create understanding.md",
          skill: null,
          location,
          model,
          threadId: existingChat,
        };
        assert.deepStrictEqual(added.boxes, [expected]);
        assert.deepStrictEqual((yield* snapshot).boxes, [expected]);
      }),
    ).pipe(Effect.provide(layerState)),
  );

  it.effect("R15: a chat that is already a Box, or is gone, adds no Box", () =>
    withBoard(
      Effect.gen(function* () {
        const board = yield* BoardService.BoardService;
        yield* board.addChats({
          chats: [{ boxId: BoardBoxId.make("first"), threadId: existingChat, x: 0, y: 0 }],
        });

        const again = yield* board.addChats({
          chats: [
            { boxId: BoardBoxId.make("second"), threadId: existingChat, x: 9, y: 9 },
            { boxId: BoardBoxId.make("third"), threadId: ThreadId.make("thread-gone"), x: 1, y: 1 },
          ],
        });

        assert.deepStrictEqual(again.boxes, []);
        assert.deepStrictEqual(
          (yield* snapshot).boxes.map((entry) => entry.id),
          ["first"],
        );
      }),
    ).pipe(Effect.provide(layerState)),
  );

  it.effect("R2: a Board file that cannot be decoded is reported and left as it is", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const boardPath = path.join(stateDir, "board.json");
      yield* fs.makeDirectory(stateDir, { recursive: true });
      yield* fs.writeFileString(boardPath, "not a board");

      const error = yield* withBoard(
        Effect.gen(function* () {
          const board = yield* BoardService.BoardService;
          return yield* Effect.flip(board.apply([{ type: "box.add", box }]));
        }),
      );

      assert.strictEqual(error._tag, "BoardStorageError");
      assert.strictEqual(error.operation, "decode");
      assert.strictEqual(yield* fs.readFileString(boardPath), "not a board");
    }).pipe(Effect.provide(layerState)),
  );
});
