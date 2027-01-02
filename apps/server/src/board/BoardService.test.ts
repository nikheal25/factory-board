import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  type BoardBox,
  BoardBoxId,
  BoardLineId,
  BoardStepId,
  type BoardStreamItem,
  type BoardSubCanvas,
  BoardSubCanvasId,
} from "@t3tools/contracts/board";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { EMPTY_BOARD } from "@t3tools/shared/board";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as BoardChatReader from "./BoardChatReader.ts";
import * as BoardHookEvents from "./BoardHookEvents.ts";
import * as BoardService from "./BoardService.ts";

const location = ProjectId.make("project-1");
const model = { instanceId: ProviderInstanceId.make("claude"), model: "haiku" };
const existingChat = ThreadId.make("thread-existing");

// What the one chat is doing when a Line is drawn from its Box.
interface ChatNow {
  readonly working: boolean;
  readonly latest: BoardChatReader.BoardChatOutput | null;
}

// Stands in for the orchestrator: one chat exists, every other id is unknown.
const layerChats = (chat: ChatNow) =>
  Layer.succeed(
    BoardChatReader.BoardChatReader,
    BoardChatReader.BoardChatReader.of({
      usage: () => Stream.empty,
      read: (threadId) =>
        Effect.succeed(
          threadId === existingChat
            ? {
                prompt: "analyse the code\nand create understanding.md",
                location,
                model,
                runtimeMode: "approval-required" as const,
                working: chat.working,
              }
            : null,
        ),
      outputOf: () => Effect.succeed(null),
      latestOutput: () => Effect.succeed(chat.latest),
      outputsAfter: () => Effect.succeed([]),
      ordinalOf: () => Effect.succeed(null),
    }),
  );

// Each test gets its own state directory. The Board service is provided inside the test, so a test
// can build it twice over the same directory, which is what a server restart does.
const layerStateWith = (chat: ChatNow) =>
  Layer.merge(
    ServerConfig.layerTest(process.cwd(), { prefix: "t3-board-test-" }),
    layerChats(chat),
  ).pipe(Layer.provideMerge(NodeServices.layer));
const layerState = layerStateWith({ working: false, latest: null });

const withBoard = <A, E>(effect: Effect.Effect<A, E, BoardService.BoardService>) =>
  effect.pipe(Effect.provide(BoardService.layer.pipe(Layer.provide(BoardHookEvents.layer))));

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
  location,
  model,
  threadId: null,
  subCanvasId: null,
};

const claimStart = (threadId: ThreadId) =>
  ({
    type: "box.claimStart",
    id: box.id,
    threadId,
    prompt: box.prompt,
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

      assert.deepStrictEqual(restarted, {
        ...EMPTY_BOARD,
        revision: 1,
        subCanvases: [subCanvas],
        boxes: [box],
      });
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
          { type: "snapshot", board: EMPTY_BOARD },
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
          location,
          model,
          runtimeMode: "approval-required",
          threadId: existingChat,
          subCanvasId: null,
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

  // A Box whose chat finished a turn, a Box to draw to, and the Line between them.
  const finished = { ...box, id: BoardBoxId.make("finished"), threadId: existingChat };
  const firstTurn = { runId: RunId.make("run-1"), ordinal: 1, text: "CVE-2026-1 in lodash" };
  const drawLine = {
    type: "line.add",
    line: { id: BoardLineId.make("l1"), from: finished.id, to: box.id },
  } as const;
  const withFinishedBox = Effect.gen(function* () {
    const board = yield* BoardService.BoardService;
    yield* board.apply([
      { type: "box.add", box: finished },
      { type: "box.add", box },
      { type: "box.setOutput", id: finished.id, runId: firstTurn.runId, text: firstTurn.text },
    ]);
    return board;
  });

  it.effect("R8, R10: a Line drawn from a Box that already finished carries its OUTPUT", () =>
    withBoard(
      Effect.gen(function* () {
        const board = yield* withFinishedBox;

        yield* board.apply([drawLine]);

        assert.deepStrictEqual(
          (yield* board.read).deliveries.map((delivery) => [delivery.to, delivery.text]),
          [[box.id, firstTurn.text]],
        );
      }),
    ).pipe(Effect.provide(layerStateWith({ working: false, latest: firstTurn }))),
  );

  it.effect(
    "R10: a Line drawn from a Box whose chat is working carries nothing, and the turn's OUTPUT goes along it",
    () =>
      withBoard(
        Effect.gen(function* () {
          const board = yield* withFinishedBox;

          yield* board.apply([drawLine]);
          assert.deepStrictEqual((yield* board.read).deliveries, []);

          yield* board.apply([
            { type: "box.setOutput", id: finished.id, runId: RunId.make("run-2"), text: "fixed" },
          ]);
          assert.deepStrictEqual(
            (yield* board.read).deliveries.map((delivery) => delivery.text),
            ["fixed"],
          );
        }),
      ).pipe(Effect.provide(layerStateWith({ working: true, latest: null }))),
  );

  it.effect(
    "R10: a Line drawn before the Box holds its latest OUTPUT does not carry the older one",
    () =>
      withBoard(
        Effect.gen(function* () {
          const board = yield* withFinishedBox;

          yield* board.apply([drawLine]);

          assert.deepStrictEqual((yield* board.read).deliveries, []);
        }),
      ).pipe(
        Effect.provide(
          layerStateWith({
            working: false,
            latest: { runId: RunId.make("run-2"), ordinal: 2, text: "fixed" },
          }),
        ),
      ),
  );

  it.effect(
    "R41: the event a program sends with hook.fire is kept for its run, and is not told to the clients",
    () =>
      Effect.gen(function* () {
        const review = { ...box, id: BoardBoxId.make("review") };
        const hook = {
          kind: "hook" as const,
          id: BoardStepId.make("new-pr"),
          x: 0,
          y: 0,
          subCanvasId: null,
          name: "New pull request",
          trigger: { type: "command" as const },
          location: null,
          paused: false,
        };
        const fire = (runId: string, number: number) =>
          ({ type: "hook.fire", id: hook.id, runId, body: { pull_request: { number } } }) as const;

        const { told, first, dropped, second } = yield* Effect.gen(function* () {
          const board = yield* BoardService.BoardService;
          const events = yield* BoardHookEvents.BoardHookEvents;
          yield* board.apply([
            { type: "box.add", box: review },
            { type: "step.add", step: hook },
            {
              type: "line.add",
              line: { id: BoardLineId.make("l1"), from: hook.id, to: review.id },
            },
          ]);
          const subscribed = yield* Deferred.make<void>();
          const changes = yield* board.subscribe().pipe(
            Stream.tap(() => Deferred.succeed(subscribed, undefined)),
            Stream.take(2),
            Stream.runCollect,
            Effect.forkChild,
          );
          yield* Deferred.await(subscribed);
          yield* board.apply([fire("a", 7)]);
          const first = yield* events.read("factory-board-run-a");
          // The Box is of the next run now, so nothing can start with the first event any more.
          yield* board.apply([fire("b", 8)]);
          return {
            told: yield* Fiber.join(changes),
            first,
            dropped: yield* events.read("factory-board-run-a"),
            second: yield* events.read("factory-board-run-b"),
          };
        }).pipe(
          Effect.provide(
            BoardService.layer.pipe(
              Layer.provideMerge(BoardHookEvents.layer),
              Layer.provide(layerState),
            ),
          ),
        );

        assert.strictEqual(first?.bodyText, '{"pull_request":{"number":7}}');
        assert.strictEqual(second?.bodyText, '{"pull_request":{"number":8}}');
        assert.isNull(dropped);
        const item = told[1];
        if (item?.type !== "operations") return assert.fail("the change was not told");
        assert.deepStrictEqual(
          item.operations.map(({ type, ...rest }) => [type, "body" in rest]),
          [["hook.fire", false]],
        );
      }),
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

  it.effect("R33: only a Board stored with no history is given the runs its Boxes are of", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const boardPath = path.join(stateDir, "board.json");
      const run = { id: "factory-board-run-a", name: "CI/CD · run 1 Jan 14:05" };
      const chat = ThreadId.make("t1");
      const ran = { ...box, subCanvasId: subCanvas.id, threadId: chat, run };
      const stored = { revision: 4, subCanvases: [subCanvas], boxes: [ran] };
      yield* fs.makeDirectory(stateDir, { recursive: true });

      yield* fs.writeFileString(boardPath, JSON.stringify(stored));
      const before = yield* withBoard(snapshot);
      // The Sub-canvas's history was removed since: the run its Box is of does not come back.
      yield* fs.writeFileString(boardPath, JSON.stringify({ ...stored, runs: [] }));
      const after = yield* withBoard(snapshot);

      assert.deepStrictEqual(before.runs, [
        { group: run, subCanvasId: subCanvas.id, chats: [{ boxId: box.id, threadId: chat }] },
      ]);
      assert.deepStrictEqual(after.runs, []);
    }).pipe(Effect.provide(layerState)),
  );
});
