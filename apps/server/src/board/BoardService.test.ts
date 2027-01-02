import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  type Board,
  type BoardBox,
  BoardBoxId,
  type BoardCheck,
  type BoardCommandLine,
  BoardLineId,
  type BoardOperation,
  type BoardStart,
  BoardStepId,
  type BoardStorageError,
  type BoardStreamItem,
  type BoardSubCanvas,
  BoardSubCanvasId,
  type BoardTrigger,
} from "@t3tools/contracts/board";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  BOARD_THREAD_GROUP,
  boardRunGroup,
  boardTriggerRuns,
  EMPTY_BOARD,
  isBoardRunGroupId,
} from "@t3tools/shared/board";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import type * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { posixLauncherScript } from "../cloud/pinnedRuntime.ts";
import * as ServerConfig from "../config.ts";
import * as BoardChatReader from "./BoardChatReader.ts";
import { triggerEventOfBody } from "./BoardFlow.logic.ts";
import * as BoardService from "./BoardService.ts";
import * as BoardTriggerEvents from "./BoardTriggerEvents.ts";

const location = ProjectId.make("project-1");
const model = { instanceId: ProviderInstanceId.make("claude"), model: "haiku" };
const existingChat = ThreadId.make("thread-existing");
const BOARD_FILE = "board.json";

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

const withBoard = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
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

  it.effect("R2: a Board file that cannot be decoded is reported and left as it is", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const boardPath = path.join(stateDir, BOARD_FILE);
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
      const boardPath = path.join(stateDir, BOARD_FILE);
      const run = boardRunGroup({ runId: "a", subCanvasName: subCanvas.name, at: "1 Jan 14:05" });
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

const layerBoard = BoardService.layer.pipe(Layer.provideMerge(layerState));

describe("BoardService: how a program reaches this Board", () => {
  const NODE = "/opt/node/bin/node";
  const SCRIPT = "/opt/t3/dist/bin.mjs";
  const BINARY = "/opt/t3/t3";
  const DESKTOP_APP = "/Applications/T3 Code.app/Contents/MacOS/T3 Code";
  const runAsNode = { ELECTRON_RUN_AS_NODE: "1" };

  interface Host {
    readonly program: string;
    /** Absent for a standalone binary, which is named a second time where a script would be. */
    readonly script?: string;
    readonly env?: NodeJS.ProcessEnv;
  }
  const commandLineOn = ({ program, script, env = {} }: Host) =>
    Effect.flatMap(BoardService.BoardService, (board) => board.commandLine).pipe(
      Effect.provideService(HostProcess.ExecutablePath, program),
      Effect.provideService(HostProcess.Arguments, [program, script ?? program]),
      Effect.provideService(HostProcess.IsExecutable, script === undefined),
      Effect.provideService(HostProcess.Environment, env),
    );
  const reachedBy = (...[program, ...words]: BoardCommandLine["apply"]) =>
    Effect.map(ServerConfig.ServerConfig, ({ baseDir, workflowsDir }): BoardCommandLine => ({
      apply: [program, ...words, "board", "apply", "--base-dir", baseDir],
      workflowsDir,
    }));

  const layerServerOf = ({
    mode = "web",
    devUrl,
    baseDirIsExplicit = false,
  }: {
    readonly mode?: ServerConfig.RuntimeMode;
    readonly devUrl?: URL;
    readonly baseDirIsExplicit?: boolean;
  }) =>
    BoardService.layer.pipe(
      Layer.provideMerge(
        Layer.effect(
          ServerConfig.ServerConfig,
          Effect.gen(function* () {
            const config = yield* ServerConfig.ServerConfig;
            const paths = yield* ServerConfig.deriveServerPaths(config.baseDir, devUrl, {
              baseDirIsExplicit,
            });
            return ServerConfig.make({ ...config, ...paths, devUrl, mode });
          }),
        ),
      ),
      Layer.provideMerge(layerState),
    );
  const layerDesktop = layerServerOf({ mode: "desktop" });
  const makeShim = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const shim = path.join((yield* ServerConfig.ServerConfig).baseDir, 't3 of "$(me)"\'s');
    yield* fs.writeFileString(shim, "");
    return shim;
  });

  const installs: ReadonlyArray<{
    readonly what: string;
    readonly host: Host;
    readonly program: BoardCommandLine["apply"];
  }> = [
    { what: "a script", host: { program: NODE, script: SCRIPT }, program: [NODE, SCRIPT] },
    { what: "a standalone binary", host: { program: BINARY }, program: [BINARY] },
    {
      what: "the desktop app run as Node",
      host: { program: DESKTOP_APP, script: SCRIPT, env: runAsNode },
      program: ["env", "ELECTRON_RUN_AS_NODE=1", DESKTOP_APP, SCRIPT],
    },
    {
      what: "a standalone binary that the desktop app started",
      host: { program: BINARY, env: runAsNode },
      program: [BINARY],
    },
  ];

  it.effect.each(installs)(
    "R37: a server of the desktop app that is $what and has no shim names its own program and home, word by word",
    ({ host, program }) =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const { baseDir } = yield* ServerConfig.ServerConfig;
        const shims = [undefined, "", "  ", path.join(baseDir, "shim-that-is-gone")];

        const lines = yield* Effect.forEach(shims, (shim) =>
          commandLineOn({ ...host, env: { ...host.env, T3CODE_CLI_PATH: shim } }),
        );

        const expected = yield* reachedBy(...program);
        assert.deepStrictEqual(
          lines,
          shims.map(() => expected),
        );
      }).pipe(Effect.provide(layerDesktop)),
  );

  it.effect.each(installs)(
    "R37: a server of the desktop app that is $what names the app's shim alone",
    ({ host }) =>
      Effect.gen(function* () {
        const shim = yield* makeShim;

        const line = yield* commandLineOn({ ...host, env: { ...host.env, T3CODE_CLI_PATH: shim } });

        assert.deepStrictEqual(line, yield* reachedBy(shim));
      }).pipe(Effect.provide(layerDesktop)),
  );

  it.effect.each(installs)(
    "R37: a server that is $what and was started in a terminal of the desktop app names its own program, not the app's shim",
    ({ host, program }) =>
      Effect.gen(function* () {
        const shim = yield* makeShim;

        const line = yield* commandLineOn({ ...host, env: { ...host.env, T3CODE_CLI_PATH: shim } });

        assert.deepStrictEqual(line, yield* reachedBy(...program));
      }).pipe(Effect.provide(layerBoard)),
  );

  it.effect(
    "R37: a downloaded version names the launcher that an update leaves in place, and itself when it has none",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { baseDir } = yield* ServerConfig.ServerConfig;
        const version = path.join(baseDir, "runtime", "versions", "1.0.0", "t3");
        const launcher = path.join(baseDir, "bin", "t3");
        yield* fs.makeDirectory(path.dirname(version), { recursive: true });
        yield* fs.makeDirectory(path.dirname(launcher));
        yield* fs.writeFileString(version, "", { mode: 0o755 });
        yield* fs.writeFileString(launcher, posixLauncherScript(version), { mode: 0o755 });
        const withPath = (PATH: string) =>
          commandLineOn({ program: version, env: { PATH } }).pipe(
            Effect.provideService(HostProcess.InvokedAs, version),
            Effect.provideService(HostProcess.HomeDirectory, baseDir),
            Effect.provideService(HostProcess.Platform, "linux"),
          );

        const launched = yield* withPath(path.dirname(launcher));
        const direct = yield* withPath("");

        assert.deepStrictEqual(launched, yield* reachedBy(launcher));
        assert.deepStrictEqual(direct, yield* reachedBy(version));
      }).pipe(Effect.provide(layerBoard)),
  );

  const devUrl = new URL("http://localhost:5733");
  it.effect("R37: a development server with no home of its own is reached by its dev URL", () =>
    Effect.gen(function* () {
      const { apply } = yield* commandLineOn({ program: NODE, script: SCRIPT });

      assert.deepStrictEqual(apply, [NODE, SCRIPT, "board", "apply", "--dev-url", devUrl.href]);
    }).pipe(Effect.provide(layerServerOf({ devUrl }))),
  );

  it.effect("R37: a development server with a home of its own is reached by that home", () =>
    Effect.gen(function* () {
      const line = yield* commandLineOn({ program: NODE, script: SCRIPT });

      assert.deepStrictEqual(line, yield* reachedBy(NODE, SCRIPT));
    }).pipe(Effect.provide(layerServerOf({ devUrl, baseDirIsExplicit: true }))),
  );

  it.effect(
    "R37: the workflows folder is the one that `T3CODE_WORKFLOWS` names, or that the file it names is in",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const folder = path.join((yield* ServerConfig.ServerConfig).baseDir, "my workflows");
        const file = path.join(folder, "release.ts");
        yield* fs.makeDirectory(folder);
        yield* fs.writeFileString(file, "");
        const gone = path.join(folder, "gone");

        const folders = yield* Effect.forEach([folder, file, gone, "relative"], (named) =>
          withBoard(Effect.flatMap(BoardService.BoardService, (board) => board.commandLine)).pipe(
            Effect.provide(
              ConfigProvider.layer(ConfigProvider.fromEnv({ env: { T3CODE_WORKFLOWS: named } })),
            ),
            Effect.map(({ workflowsDir }) => workflowsDir),
          ),
        );

        assert.deepStrictEqual(folders, [folder, folder, gone, path.resolve("relative")]);
      }).pipe(Effect.provide(layerState)),
  );

  it.effect("R37: a script that was started by a relative path is named by its absolute one", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const script = path.join("dist", "bin.mjs");

      const line = yield* commandLineOn({ program: NODE, script });

      const absolute = path.join(yield* HostProcess.WorkingDirectory, script);
      assert.deepStrictEqual(line, yield* reachedBy(NODE, absolute));
    }).pipe(Effect.provide(layerBoard)),
  );
});

describe("BoardService: what starts a Trigger", () => {
  const { EVENTS_DIR, eventFileName } = BoardTriggerEvents;

  const boxIn = (id: string, subCanvasId: BoardSubCanvasId | null): BoardBox => ({
    ...box,
    id: BoardBoxId.make(id),
    subCanvasId,
  });
  const release = { ...subCanvas, id: BoardSubCanvasId.make("release"), name: "Release" };
  const unit = boxIn("unit", subCanvas.id);
  const lint = boxIn("lint", subCanvas.id);
  const ship = boxIn("ship", release.id);
  const review = boxIn("review", null);

  const trigger: BoardTrigger = {
    kind: "trigger",
    id: BoardStepId.make("new-pr"),
    x: 0,
    y: 0,
    subCanvasId: null,
    name: "New pull request",
    on: { type: "custom" },
    location: null,
    paused: false,
  };
  const nightly = { ...trigger, id: BoardStepId.make("nightly"), name: "Nightly" };
  const paused = { ...trigger, id: BoardStepId.make("paused"), paused: true };
  const check: BoardCheck = {
    kind: "check",
    id: BoardStepId.make("vuln"),
    x: 0,
    y: 0,
    subCanvasId: null,
    question: "Vuln present?",
    model,
  };
  const start: BoardStart = {
    kind: "start",
    id: BoardStepId.make("by-hand"),
    x: 0,
    y: 0,
    subCanvasId: null,
  };

  const lineTo = (from: BoardStepId, to: BoardStepId) =>
    ({
      type: "line.add",
      line: { id: BoardLineId.make(`${from}>${to}`), from, to },
    }) as const;
  const fire = (runId: string, body: Schema.Json, id = trigger.id) =>
    ({ type: "trigger.fire", id, runId, body }) as const;

  // The event of a start with the body `{ number }`.
  const pullRequest = (number: number) => triggerEventOfBody({ number });

  // The id of the thread group of the run that one start of a Trigger makes where the step is.
  const groupOf = (board: Board, runId: string, stepId = unit.id, triggerId = trigger.id) =>
    boardTriggerRuns(board, { id: triggerId, runId }).find(({ lines }) =>
      lines.some((line) => line.to === stepId),
    )?.group.id ?? assert.fail("the Trigger starts no run there");
  const runOf = (board: Board, id: BoardBoxId) =>
    board.boxes.find((entry) => entry.id === id)?.run?.id ?? assert.fail("the Box is of no run");

  const triggerLeadingTo = (...boxes: ReadonlyArray<BoardBox>) =>
    Effect.gen(function* () {
      const board = yield* BoardService.BoardService;
      yield* board.apply([
        { type: "subCanvas.add", subCanvas },
        { type: "subCanvas.add", subCanvas: release },
        ...boxes.map((entry) => ({ type: "box.add", box: entry }) as const),
        { type: "step.add", step: trigger },
        ...boxes.map((entry) => lineTo(trigger.id, entry.id)),
      ]);
      return board;
    });

  // What a restart would read: the Board's file, and the run of each event's file.
  const onDisk = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const files = yield* fs.readDirectory(stateDir, { recursive: true });
    return {
      board: yield* fs.readFileString(path.join(stateDir, BOARD_FILE)),
      events: files
        .map((file) => path.parse(file))
        .filter(({ name, base }) => isBoardRunGroupId(name) && base === eventFileName(name))
        .map(({ name }) => name)
        .toSorted(),
    };
  });

  // Everything a subscriber is told while `change` runs. A last change of its own ends the wait.
  const toldWhile = <A, E, R>(change: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const board = yield* BoardService.BoardService;
      const last = { type: "box.add", box: boxIn("told-last", null) } as const;
      const subscribed = yield* Deferred.make<void>();
      const received = yield* board.subscribe().pipe(
        Stream.tap(() => Deferred.succeed(subscribed, undefined)),
        Stream.flatMap((item) =>
          Stream.fromIterable(item.type === "snapshot" ? [] : item.operations),
        ),
        Stream.takeUntil(
          (operation) => operation.type === "box.add" && operation.box.id === last.box.id,
        ),
        Stream.runCollect,
        Effect.forkChild,
      );
      yield* Deferred.await(subscribed);
      const result = yield* change;
      yield* board.apply([last]);
      const told: ReadonlyArray<BoardOperation> = yield* Fiber.join(received);
      return { result, told: told.slice(0, -1) };
    });

  const startsNothing = [
    { what: "an id the Board does not have", id: BoardStepId.make("gone") },
    { what: "a Box", id: review.id },
    { what: "a Check", id: check.id },
    { what: "a Start", id: start.id },
    { what: "a Trigger with no Line", id: nightly.id },
  ];
  it.effect.each(startsNothing)(
    "R36: $what that T3 Code, the owner or a program fires starts nothing, is told to nobody and keeps no event",
    ({ id }) =>
      Effect.gen(function* () {
        const board = yield* triggerLeadingTo(review);
        yield* board.apply([
          { type: "step.add", step: check },
          { type: "step.add", step: start },
          { type: "step.add", step: nightly },
          lineTo(start.id, review.id),
        ]);
        const before = { board: yield* board.read, disk: yield* onDisk };

        const { result, told } = yield* toldWhile(
          Effect.gen(function* () {
            const event = pullRequest(7);
            return {
              byT3: yield* board.fireTrigger({ id, runId: "a", byHand: false, event }),
              byHand: yield* board.fireTrigger({ id, runId: "b", byHand: true, event }),
              byProgram: yield* board.apply([fire("c", { number: 7 }, id)]),
              after: { board: yield* board.read, disk: yield* onDisk },
            };
          }),
        );

        const refused = { applied: [false], revision: before.board.revision };
        assert.deepStrictEqual(result, {
          byT3: refused,
          byHand: refused,
          byProgram: refused,
          after: before,
        });
        assert.deepStrictEqual(before.disk.events, []);
        assert.deepStrictEqual(told, []);
      }).pipe(Effect.provide(layerBoard)),
  );

  it.effect(
    "R39: a paused Trigger starts nothing by itself, and started by hand it starts its steps with the event and stays paused",
    () =>
      Effect.gen(function* () {
        const events = yield* BoardTriggerEvents.BoardTriggerEvents;
        const board = yield* triggerLeadingTo(unit);
        yield* board.apply([{ type: "step.update", id: trigger.id, paused: true }]);
        const before = yield* onDisk;
        const firing = { id: trigger.id, event: pullRequest(7) };

        const { result, told } = yield* toldWhile(
          Effect.gen(function* () {
            const byT3 = yield* board.fireTrigger({ ...firing, runId: "a", byHand: false });
            const byProgram = yield* board.apply([fire("b", { number: 7 })]);
            const unstarted = yield* onDisk;
            const byHand = yield* board.fireTrigger({ ...firing, runId: "c", byHand: true });
            return { applied: [byT3, byProgram, byHand].flatMap((one) => one.applied), unstarted };
          }),
        );

        const now = yield* board.read;
        const group = groupOf(now, "c");
        assert.deepStrictEqual(result, { applied: [false, false, true], unstarted: before });
        assert.deepStrictEqual(
          now.deliveries.map((delivery) => [delivery.to, delivery.run?.id]),
          [[unit.id, group]],
        );
        assert.deepStrictEqual(now.steps, [{ ...trigger, paused: true }]);
        assert.deepStrictEqual(
          told.map((operation) => operation.type),
          ["step.run"],
        );
        assert.deepStrictEqual((yield* onDisk).events, [group]);
        assert.deepStrictEqual(yield* events.read(group), firing.event);
      }).pipe(Effect.provide(layerBoard)),
  );

  it.effect(
    "R33, R36, R41: a Trigger that leads into two Sub-canvases and to a Box of none starts a run for each, and each has the event",
    () =>
      Effect.gen(function* () {
        const events = yield* BoardTriggerEvents.BoardTriggerEvents;
        const board = yield* triggerLeadingTo(unit, ship, review, lint);
        const event = pullRequest(7);

        yield* board.fireTrigger({ id: trigger.id, runId: "a", byHand: false, event });

        const now = yield* board.read;
        const inCi = runOf(now, unit.id);
        const inRelease = runOf(now, ship.id);
        const groups = [inCi, inRelease, runOf(now, review.id)];
        assert.strictEqual(new Set(groups).size, groups.length);
        assert.strictEqual(runOf(now, lint.id), inCi);
        assert.deepStrictEqual(
          now.runs.map((entry) => [
            entry.subCanvasId,
            entry.group.id,
            entry.group.name.split(" · ")[0],
          ]),
          [
            [subCanvas.id, inCi, subCanvas.name],
            [release.id, inRelease, release.name],
          ],
        );
        assert.deepStrictEqual((yield* onDisk).events, groups.toSorted());
        assert.deepStrictEqual(
          yield* Effect.forEach(groups, events.read),
          groups.map(() => event),
        );
      }).pipe(Effect.provide(layerBoard)),
  );

  it.effect(
    "R38, R41: one run id that two Triggers are fired with is a run of each, with its own event",
    () =>
      Effect.gen(function* () {
        const events = yield* BoardTriggerEvents.BoardTriggerEvents;
        const board = yield* triggerLeadingTo(unit);
        yield* board.apply([
          { type: "step.add", step: nightly },
          { type: "box.add", box: lint },
          lineTo(nightly.id, lint.id),
        ]);

        const { applied } = yield* board.apply([
          fire("a", { number: 7 }),
          fire("a", { number: 8 }, nightly.id),
        ]);

        const now = yield* board.read;
        assert.deepStrictEqual(applied, [true, true]);
        assert.strictEqual(now.runs.length, 2);
        assert.deepStrictEqual(
          yield* Effect.forEach([unit, lint], ({ id }) => events.read(runOf(now, id))),
          [pullRequest(7), pullRequest(8)],
        );
      }).pipe(Effect.provide(layerBoard)),
  );

  const started = ThreadId.make("thread-started");
  const claimed = { ...claimStart(started), id: unit.id };
  const chatOfRun = [
    claimed,
    { type: "box.setThread", id: unit.id, threadId: started },
  ] satisfies ReadonlyArray<BoardOperation>;
  const sentAgain: ReadonlyArray<{
    readonly when: string;
    readonly taken: boolean;
    readonly since: ReadonlyArray<BoardOperation>;
  }> = [
    { when: "while its delivery is on the Board", taken: false, since: [] },
    { when: "after its delivery was taken", taken: true, since: [] },
    { when: "after its Box has its chat", taken: true, since: chatOfRun },
    {
      when: "after its Box finished",
      taken: true,
      since: [
        ...chatOfRun,
        { type: "box.setOutput", id: unit.id, runId: RunId.make("turn-1"), text: "All pass." },
      ],
    },
  ];
  it.effect.each(sentAgain)(
    "R20, R36: a run id that is sent again $when starts nothing and changes nothing",
    ({ taken, since }) =>
      Effect.gen(function* () {
        const events = yield* BoardTriggerEvents.BoardTriggerEvents;
        const board = yield* triggerLeadingTo(unit);
        const run = { id: trigger.id, runId: "a" };
        yield* board.fireTrigger({ ...run, byHand: false, event: pullRequest(7) });
        const { deliveries } = yield* board.read;
        const arranged = yield* board.apply([
          ...since,
          ...(taken ? deliveries.map(({ id }) => ({ type: "delivery.done", id }) as const) : []),
        ]);
        const before = yield* board.read;

        const answers = [
          yield* board.fireTrigger({ ...run, byHand: false, event: pullRequest(8) }),
          yield* board.fireTrigger({ ...run, byHand: true, event: pullRequest(8) }),
          yield* board.apply([fire("a", { number: 8 })]),
        ];

        assert.notInclude(arranged.applied, false);
        assert.deepStrictEqual(
          answers.map((answer) => answer.applied),
          [[false], [false], [false]],
        );
        assert.deepStrictEqual(yield* board.read, before);
        assert.deepStrictEqual(yield* events.read(runOf(before, unit.id)), pullRequest(7));
      }).pipe(Effect.provide(layerBoard)),
  );

  it.effect(
    "R20, R36, R41: one run id that is sent twice at the same time is one run, with the event of the one that started it",
    () =>
      Effect.gen(function* () {
        const events = yield* BoardTriggerEvents.BoardTriggerEvents;
        const board = yield* triggerLeadingTo(unit);
        const sent = [pullRequest(7), pullRequest(8)];

        const answers = yield* Effect.forEach(
          sent,
          (event) => board.fireTrigger({ id: trigger.id, runId: "a", byHand: false, event }),
          { concurrency: "unbounded" },
        );

        const now = yield* board.read;
        const accepted = sent.filter((_, index) => answers[index]?.applied[0]);
        assert.strictEqual(accepted.length, 1);
        assert.strictEqual(now.deliveries.length, 1);
        assert.strictEqual(now.runs.length, 1);
        assert.deepStrictEqual(yield* events.read(runOf(now, unit.id)), accepted[0]);
      }).pipe(Effect.provide(layerBoard)),
  );

  it.effect(
    "R41: the event a program sends with trigger.fire is kept for its run, and is not told to the clients",
    () =>
      Effect.gen(function* () {
        const events = yield* BoardTriggerEvents.BoardTriggerEvents;
        const board = yield* triggerLeadingTo(review);
        const arranged = yield* board.read;
        const first = groupOf(arranged, "a", review.id);
        const second = groupOf(arranged, "b", review.id);

        const { result, told } = yield* toldWhile(
          Effect.gen(function* () {
            yield* board.apply([fire("a", { number: 7 })]);
            const ofFirst = yield* events.read(first);
            yield* board.apply([fire("b", { number: 8 })]);
            return {
              ofFirst,
              dropped: yield* events.read(first),
              ofSecond: yield* events.read(second),
            };
          }),
        );

        assert.deepStrictEqual(result, {
          ofFirst: pullRequest(7),
          dropped: null,
          ofSecond: pullRequest(8),
        });
        assert.deepStrictEqual(
          told.map(({ type, ...rest }) => [type, "body" in rest]),
          [
            ["trigger.fire", false],
            ["trigger.fire", false],
          ],
        );
      }).pipe(Effect.provide(layerBoard)),
  );

  it.effect("R41: the event T3 Code's scheduler brings is not told to the clients", () =>
    Effect.gen(function* () {
      const board = yield* triggerLeadingTo(unit);
      const title = "Only for the Boxes";
      const event = triggerEventOfBody({ title });

      const { told } = yield* toldWhile(
        board.fireTrigger({ id: trigger.id, runId: "a", byHand: false, event }),
      );

      assert.strictEqual(told.length, 1);
      assert.notInclude(JSON.stringify(told), title);
    }).pipe(Effect.provide(layerBoard)),
  );

  it.effect("R41: a run whose event cannot be kept is not started", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const board = yield* triggerLeadingTo(unit);
      // A file where the folder of the events has to be.
      yield* fs.writeFileString(path.join(stateDir, EVENTS_DIR), "");
      const before = { board: yield* board.read, disk: yield* onDisk };

      const error = yield* Effect.flip(board.apply([fire("a", { number: 7 })]));

      assert.strictEqual(error.operation, "write");
      assert.deepStrictEqual({ board: yield* board.read, disk: yield* onDisk }, before);
    }).pipe(Effect.provide(layerBoard)),
  );

  it.effect("R41: an event is kept as it was sent, whatever JSON it is", () =>
    Effect.gen(function* () {
      const events = yield* BoardTriggerEvents.BoardTriggerEvents;
      const board = yield* triggerLeadingTo(unit);
      const bodies: ReadonlyArray<Schema.Json> = [
        null,
        false,
        0,
        -1.5,
        "",
        'a "quoted" `${trigger.body}`\n../line\u2028',
        [],
        [1, [null, { deep: [] }]],
        {},
        { pull_request: { labels: [{ name: "ci" }], body: null } },
        { diff: "x".repeat(2_000_000) },
      ];

      const kept = yield* Effect.forEach(bodies, (body, index) =>
        board.apply([fire(`n${index}`, body)]).pipe(
          Effect.andThen(board.read),
          Effect.flatMap((now) => events.read(runOf(now, unit.id))),
        ),
      );

      assert.deepStrictEqual(
        kept.map((event) => JSON.parse(event?.bodyText ?? "")),
        [...bodies],
      );
    }).pipe(Effect.provide(layerBoard)),
  );

  it.effect("R41: a Trigger that is fired with no event starts its steps and keeps none", () =>
    Effect.gen(function* () {
      const board = yield* triggerLeadingTo(unit);

      const byT3 = yield* board.fireTrigger({
        id: trigger.id,
        runId: "a",
        byHand: false,
        event: null,
      });
      const byProgram = yield* board.apply([{ type: "trigger.fire", id: trigger.id, runId: "b" }]);

      assert.deepStrictEqual([byT3.applied, byProgram.applied], [[true], [true]]);
      assert.deepStrictEqual((yield* onDisk).events, []);
    }).pipe(Effect.provide(layerBoard)),
  );

  it.effect("R41: a run id that is a path puts the event in no other folder", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { baseDir, stateDir } = yield* ServerConfig.ServerConfig;
      const events = yield* BoardTriggerEvents.BoardTriggerEvents;
      const board = yield* triggerLeadingTo(unit);
      const filesOf = Effect.map(fs.readDirectory(baseDir, { recursive: true }), (files) =>
        files.map((file) => path.join(baseDir, file)),
      );
      const before = new Set(yield* filesOf);

      yield* board.apply([fire("../../settings", { number: 7 })]);

      const group = runOf(yield* board.read, unit.id);
      const folder = path.join(stateDir, EVENTS_DIR);
      assert.sameMembers(
        (yield* filesOf).filter((file) => !before.has(file)),
        [folder, path.join(folder, eventFileName(group))],
      );
      assert.strictEqual((yield* events.read(group))?.bodyText, '{"number":7}');
    }).pipe(Effect.provide(layerBoard)),
  );

  it.effect("R30: a run is named with the server's time, not with one that was sent", () =>
    Effect.gen(function* () {
      const board = yield* triggerLeadingTo(unit);

      const { told } = yield* toldWhile(
        board.apply([{ ...fire("a", { number: 7 }), at: "tomorrow" }]),
      );

      const [fired] = told;
      if (fired?.type !== "trigger.fire") return assert.fail("the start was not told");
      assert.match(fired.at ?? "", /^\d{1,2} [A-Z][a-z]{2} \d\d:\d\d$/);
      assert.strictEqual((yield* board.read).runs[0]?.group.name, `CI/CD · run ${fired.at}`);
    }).pipe(Effect.provide(layerBoard)),
  );

  const letsGo: ReadonlyArray<{ readonly when: string; readonly change: BoardOperation }> = [
    {
      when: "a later run by hand reaches its Box",
      change: { type: "step.run", id: unit.id, runId: "by-hand" },
    },
    {
      when: "a later run of the Trigger has no event",
      change: { type: "trigger.fire", id: trigger.id, runId: "b" },
    },
    { when: "its Box is removed", change: { type: "box.remove", id: unit.id } },
    { when: "its Sub-canvas is removed", change: { type: "subCanvas.remove", id: subCanvas.id } },
  ];
  it.effect.each(letsGo)("R41: the event of a run is dropped as soon as $when", ({ change }) =>
    Effect.gen(function* () {
      const board = yield* triggerLeadingTo(unit);
      yield* board.apply([fire("a", { number: 7 })]);
      const before = { run: runOf(yield* board.read, unit.id), disk: yield* onDisk };

      const { applied } = yield* board.apply([change]);

      assert.deepStrictEqual(applied, [true]);
      assert.deepStrictEqual(before.disk.events, [before.run]);
      assert.deepStrictEqual((yield* onDisk).events, []);
    }).pipe(Effect.provide(layerBoard)),
  );

  const holdsOn: ReadonlyArray<{ readonly when: string; readonly change: BoardOperation }> = [
    { when: "one of its two Boxes is removed", change: { type: "box.remove", id: unit.id } },
    { when: "its Trigger is removed", change: { type: "step.remove", id: trigger.id } },
    {
      when: "one of its two Boxes is run by hand",
      change: { type: "step.run", id: unit.id, runId: "by-hand" },
    },
  ];
  it.effect.each(holdsOn)("R41: the event of a run is still kept after $when", ({ change }) =>
    Effect.gen(function* () {
      const events = yield* BoardTriggerEvents.BoardTriggerEvents;
      const board = yield* triggerLeadingTo(unit, lint);
      yield* board.apply([fire("a", { number: 7 })]);
      const run = runOf(yield* board.read, lint.id);

      const { applied } = yield* board.apply([change]);

      assert.deepStrictEqual(applied, [true]);
      assert.deepStrictEqual(yield* events.read(run), pullRequest(7));
    }).pipe(Effect.provide(layerBoard)),
  );

  it.effect(
    "R41: the event of a run that only reaches a Check is kept until the Check answers",
    () =>
      Effect.gen(function* () {
        const board = yield* triggerLeadingTo();
        yield* board.apply([{ type: "step.add", step: check }, lineTo(trigger.id, check.id)]);
        yield* board.apply([fire("a", { number: 7 })]);
        const waiting = yield* onDisk;
        const [delivery] = (yield* board.read).deliveries;
        const id = delivery?.id ?? assert.fail("nothing reached the Check");

        yield* board.apply([{ type: "check.settle", id, answer: "no", reason: "" }]);

        assert.deepStrictEqual(waiting.events, [delivery?.run?.id]);
        assert.deepStrictEqual((yield* onDisk).events, []);
      }).pipe(Effect.provide(layerBoard)),
  );

  it.effect(
    "R41: a change that lets go of no run clears nothing, and one that does keeps the events of the other runs",
    () =>
      Effect.gen(function* () {
        const events = yield* BoardTriggerEvents.BoardTriggerEvents;
        const board = yield* triggerLeadingTo(unit);
        yield* board.apply([
          { type: "step.add", step: nightly },
          { type: "box.add", box: ship },
          lineTo(nightly.id, ship.id),
          fire("a", { number: 7 }),
          fire("b", { number: 8 }, nightly.id),
        ]);
        const now = yield* board.read;
        const ofUnit = runOf(now, unit.id);
        const ofShip = runOf(now, ship.id);
        // An event of no run on the Board: it goes only when the folder is looked through.
        const stray = groupOf(now, "stray");
        yield* events.save([stray], pullRequest(9));

        yield* board.apply([{ type: "box.update", id: unit.id, x: 99 }]);
        const afterMove = yield* onDisk;
        yield* board.apply([{ type: "box.remove", id: ship.id }]);
        const afterRemove = yield* onDisk;

        assert.deepStrictEqual(afterMove.events, [ofUnit, ofShip, stray].toSorted());
        assert.deepStrictEqual(afterRemove.events, [ofUnit]);
      }).pipe(Effect.provide(layerBoard)),
  );

  it.effect(
    "R36, R41: of several starts in one batch the refused ones change nothing and keep no event, and each has its own answer",
    () =>
      Effect.gen(function* () {
        const events = yield* BoardTriggerEvents.BoardTriggerEvents;
        const board = yield* triggerLeadingTo(unit);
        yield* board.apply([
          { type: "step.add", step: paused },
          { type: "box.add", box: ship },
          lineTo(paused.id, ship.id),
        ]);

        const { result, told } = yield* toldWhile(
          board.apply([
            fire("refused", { number: 1 }, paused.id),
            { type: "box.update", id: ship.id, x: 99 },
            fire("a", { number: 7 }),
            fire("a", { number: 8 }),
            fire("refused", { number: 2 }, BoardStepId.make("gone")),
            { type: "box.update", id: unit.id, x: 99 },
          ]),
        );

        assert.deepStrictEqual(result.applied, [false, true, true, false, false, true]);
        assert.deepStrictEqual(
          told.map((operation) => operation.type),
          ["box.update", "trigger.fire", "box.update"],
        );
        const now = yield* board.read;
        const run = runOf(now, unit.id);
        assert.deepStrictEqual(
          now.deliveries.map((delivery) => delivery.to),
          [unit.id],
        );
        assert.deepStrictEqual((yield* onDisk).events, [run]);
        assert.deepStrictEqual(yield* events.read(run), pullRequest(7));
      }).pipe(Effect.provide(layerBoard)),
  );

  const overInItsBatch: ReadonlyArray<{
    readonly when: string;
    readonly next: BoardOperation;
    readonly kept: ReadonlyArray<{ readonly runId: string; readonly number: number }>;
  }> = [
    {
      when: "a second start of its Trigger takes its place",
      next: fire("b", { number: 8 }),
      kept: [{ runId: "b", number: 8 }],
    },
    {
      when: "its Box is run by hand",
      next: { type: "step.run", id: unit.id, runId: "by-hand" },
      kept: [],
    },
    { when: "its only Box is removed", next: { type: "box.remove", id: unit.id }, kept: [] },
    {
      when: "its Sub-canvas is removed",
      next: { type: "subCanvas.remove", id: subCanvas.id },
      kept: [],
    },
  ];
  it.effect.each(overInItsBatch)(
    "R26, R41: a run keeps no event when, in the batch that starts it, $when",
    ({ next, kept }) =>
      Effect.gen(function* () {
        const events = yield* BoardTriggerEvents.BoardTriggerEvents;
        const board = yield* triggerLeadingTo(unit);
        const arranged = yield* board.read;

        const { applied } = yield* board.apply([fire("a", { number: 7 }), next]);

        const groups = (yield* onDisk).events;
        assert.deepStrictEqual(applied, [true, true]);
        assert.deepStrictEqual(
          groups,
          kept.map(({ runId }) => groupOf(arranged, runId)),
        );
        assert.deepStrictEqual(
          yield* Effect.forEach(groups, events.read),
          kept.map(({ number }) => pullRequest(number)),
        );
      }).pipe(Effect.provide(layerBoard)),
  );

  const eventFiles = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { stateDir } = yield* ServerConfig.ServerConfig;
    return (yield* fs.readDirectory(path.join(stateDir, EVENTS_DIR))).toSorted();
  });

  it.effect("R41: a run that cannot be stored is not started, and only its event is dropped", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const board = yield* triggerLeadingTo(unit);
      yield* board.apply([fire("a", { number: 7 })]);
      const before = yield* board.read;
      // A folder where the Board's file has to be.
      const boardPath = path.join(stateDir, BOARD_FILE);
      yield* fs.remove(boardPath);
      yield* fs.makeDirectory(path.join(boardPath, "in-the-way"), { recursive: true });

      const error = yield* Effect.flip(board.apply([fire("b", { number: 8 })]));

      assert.strictEqual(error.operation, "write");
      assert.deepStrictEqual(yield* board.read, before);
      assert.deepStrictEqual(yield* eventFiles, [eventFileName(runOf(before, unit.id))]);
    }).pipe(Effect.provide(layerBoard)),
  );

  // It stops with a run at a Box, one on its way to a Check, and the event of a run that is over.
  const serverThatStops = withBoard(
    Effect.gen(function* () {
      const events = yield* BoardTriggerEvents.BoardTriggerEvents;
      const board = yield* triggerLeadingTo(unit);
      yield* board.apply([
        { type: "step.add", step: nightly },
        { type: "step.add", step: check },
        lineTo(nightly.id, check.id),
        fire("a", { number: 7 }),
      ]);
      const { deliveries } = yield* board.read;
      yield* board.apply([
        ...deliveries.map(({ id }) => ({ type: "delivery.done", id }) as const),
        fire("b", { number: 8 }, nightly.id),
      ]);
      const now = yield* board.read;
      const over = groupOf(now, "over");
      yield* events.save([over], pullRequest(9));
      return { atBox: runOf(now, unit.id), toCheck: groupOf(now, "b", check.id, nightly.id), over };
    }),
  );

  const firstUses: ReadonlyArray<{
    readonly how: string;
    readonly use: Effect.Effect<unknown, BoardStorageError, BoardService.BoardService>;
  }> = [
    { how: "read", use: Effect.flatMap(BoardService.BoardService, (board) => board.read) },
    {
      how: "changed",
      use: Effect.flatMap(BoardService.BoardService, (board) =>
        board.apply([{ type: "box.update", id: unit.id, x: 99 }]),
      ),
    },
  ];
  it.effect.each(firstUses)(
    "R41: when a Board is first $how after a restart, the event of a run that is over goes, and the events of live runs and every other file stay",
    ({ use }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { stateDir } = yield* ServerConfig.ServerConfig;
        const { atBox, toCheck, over } = yield* serverThatStops;
        const notEvents = ["notes", BOARD_THREAD_GROUP.id].map(eventFileName);
        yield* Effect.forEach(notEvents, (file) =>
          fs.writeFileString(path.join(stateDir, EVENTS_DIR, file), "mine"),
        );
        const before = yield* eventFiles;

        const kept = yield* withBoard(
          Effect.gen(function* () {
            yield* use;
            const events = yield* BoardTriggerEvents.BoardTriggerEvents;
            return yield* Effect.forEach([atBox, toCheck, over], events.read);
          }),
        );

        const live = [...notEvents, eventFileName(atBox), eventFileName(toCheck)];
        assert.sameMembers(before, [...live, eventFileName(over)]);
        assert.sameMembers(yield* eventFiles, live);
        assert.deepStrictEqual(kept, [pullRequest(7), pullRequest(8), null]);
      }).pipe(Effect.provide(layerState)),
  );

  it.effect("R2, R41: a Board that cannot be decoded loses no event of its runs", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { stateDir } = yield* ServerConfig.ServerConfig;
      yield* serverThatStops;
      const before = yield* eventFiles;
      yield* fs.writeFileString(path.join(stateDir, BOARD_FILE), "not a board");

      const error = yield* withBoard(
        Effect.flatMap(BoardService.BoardService, (board) => Effect.flip(board.read)),
      );

      assert.strictEqual(error.operation, "decode");
      assert.deepStrictEqual(yield* eventFiles, before);
    }).pipe(Effect.provide(layerState)),
  );
});
