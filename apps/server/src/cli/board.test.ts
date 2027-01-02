import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  Board,
  BoardApplyResult,
  type BoardBox,
  BoardBoxId,
  type BoardEditOperation,
  type BoardLine,
  BoardLineId,
  BoardStepId,
  type BoardTrigger,
} from "@t3tools/contracts/board";
import { EMPTY_BOARD } from "@t3tools/shared/board";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NetService from "@t3tools/shared/Net";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as McpServer from "effect/ai/McpServer";
import * as Command from "effect/cli/Command";
import * as TestConsole from "effect/testing/TestConsole";

import * as BoardChatReader from "../board/BoardChatReader.ts";
import * as BoardService from "../board/BoardService.ts";
import * as BoardTriggerEvents from "../board/BoardTriggerEvents.ts";
import * as ServerConfig from "../config.ts";
import { AcpMcpBridgeError, type McpToolSession } from "../mcp/AcpMcpStdioBridge.ts";
import * as McpHttpServer from "../mcp/McpHttpServer.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccessTestkit from "../mcp/McpToolAccess.testkit.ts";
import * as BoardHandlers from "../mcp/toolkits/board/handlers.ts";
import { BoardToolkit } from "../mcp/toolkits/board/tools.ts";
import { resolveBaseDir } from "../os-jank.ts";
import {
  makePersistedServerRuntimeState,
  persistServerRuntimeState,
} from "../serverRuntimeState.ts";
import { boardCommand } from "./board.ts";
import { ThreadToolSessionConnector } from "./thread.ts";

/** The server's Board tools, over a Board of its own in a temporary directory. */
const layerServer = McpHttpServer.toolkitRegistration(BoardToolkit, BoardHandlers.layer).pipe(
  Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
  Layer.provideMerge(BoardService.layer),
  Layer.provide(BoardTriggerEvents.layer),
  Layer.provide(BoardChatReader.layer),
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-board-cli-server-" })),
  Layer.provide(NodeServices.layer),
  Layer.provide(NodeCrypto.layer),
  Layer.provide(McpToolAccessTestkit.liveThreadsLayer),
);

const clientInfo = { name: "t3-thread-cli", version: "1" };

/** Calls the server's own tools, without the HTTP request between the command and the server. */
const connect = Effect.map(McpServer.McpServer, (server): McpToolSession => ({
  call: (name, input) =>
    server.callTool({ name, arguments: input }).pipe(
      Effect.provideService(McpInvocationContext.McpInvocationContext, {
        environmentId: EnvironmentId.make("environment:board"),
        requestNamespace: "client:board",
        thread: undefined,
        client: { sessionId: "session-1", label: "t3 board cli", access: "full-access" },
        capabilities: new Set(["orchestration" as const]),
        issuedAt: 0,
      }),
      Effect.provideService(
        McpSchema.McpServerClient,
        McpSchema.McpServerClient.of({
          clientId: 1,
          protocolVersion: "2025-06-18",
          clientCapabilities: {},
          clientInfo,
          initializePayload: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo },
          getClient: Effect.die("unused"),
        }),
      ),
      Effect.mapError(
        ({ code, message }) => new AcpMcpBridgeError({ message, rpcError: { code, message } }),
      ),
    ),
}));

/**
 * Runs `t3 board <args>` with the flags that lead to the server: its home, or the dev URL of one
 * with no home of its own. Gives those flags, the error, the last line printed and the warnings.
 */
const runCli = (args: ReadonlyArray<string>, devUrl?: URL) =>
  Effect.gen(function* () {
    const logged = (yield* TestConsole.logLines).length;
    const warned = (yield* TestConsole.errorLines).length;
    const fs = yield* FileSystem.FileSystem;
    const userHome = yield* fs.makeTempDirectoryScoped({ prefix: "t3-board-cli-" });
    const inUserHome = Effect.provideService(HostProcess.HomeDirectory, userHome);
    const baseDir = yield* resolveBaseDir(devUrl === undefined ? userHome : undefined).pipe(
      inUserHome,
    );
    const location = devUrl === undefined ? ["--base-dir", baseDir] : ["--dev-url", devUrl.href];
    yield* persistServerRuntimeState({
      path: (yield* ServerConfig.deriveServerPaths(baseDir, devUrl)).serverRuntimeStatePath,
      state: yield* makePersistedServerRuntimeState({
        config: { host: "127.0.0.1", devUrl },
        port: 3_773,
      }),
    });
    const session = yield* connect;
    const error = yield* Command.runWith(boardCommand, { version: "0.0.0" })([
      ...args,
      ...location,
    ]).pipe(
      Effect.provideService(ThreadToolSessionConnector, () => Effect.succeed(session)),
      inUserHome,
      Effect.flip,
      Effect.orElseSucceed(() => undefined),
    );
    return {
      location: location.join(" "),
      error,
      printed: (yield* TestConsole.logLines).slice(logged).at(-1),
      warnings: (yield* TestConsole.errorLines).slice(warned),
    };
  }).pipe(
    Effect.scoped,
    // Not this process's own: a test run inside an agent's thread would answer as that thread.
    Effect.provideService(HostProcess.Environment, {}),
    Effect.provide(
      Layer.mergeAll(
        NodeServices.layer,
        NodeCrypto.layer,
        NetService.layer,
        ConfigProvider.layer(ConfigProvider.fromEnv({ env: { T3CODE_PORT: "3773" } })),
      ),
    ),
  );

const decodeShown = Schema.decodeUnknownEffect(Schema.fromJsonString(Board), {
  onExcessProperty: "error",
});
const decodeApplied = Schema.decodeUnknownEffect(Schema.fromJsonString(BoardApplyResult));

const printedBy = (args: ReadonlyArray<string>) =>
  Effect.map(runCli(args), ({ error, printed }) => {
    assert.isUndefined(error);
    return printed;
  });
const show = Effect.flatMap(printedBy(["show"]), (printed) => decodeShown(printed));
const apply = (operations: ReadonlyArray<BoardEditOperation>) =>
  Effect.flatMap(printedBy(["apply", JSON.stringify(operations)]), (printed) =>
    decodeApplied(printed),
  );

const project = ProjectId.make("project-1");
const review: BoardBox = {
  id: BoardBoxId.make("review"),
  x: 340,
  y: 80,
  prompt: "Review pull request ${trigger.body.number} in brief.",
  location: project,
  model: null,
  threadId: null,
  subCanvasId: null,
};
const trigger = (overrides: Partial<BoardTrigger> = {}): BoardTrigger => ({
  kind: "trigger",
  id: BoardStepId.make("new-pr"),
  x: 20,
  y: 80,
  subCanvasId: null,
  name: "New pull request",
  on: { type: "custom" },
  location: project,
  paused: false,
  ...overrides,
});
const line = (from: BoardStepId): BoardLine => ({
  id: BoardLineId.make(`${from}>${review.id}`),
  from,
  to: review.id,
});
const withTrigger = (step: BoardTrigger) =>
  apply([
    { type: "box.add", box: review },
    { type: "step.add", step },
    { type: "line.add", line: line(step.id) },
  ]);

it.effect("R25: what `t3 board apply` adds is what `t3 board show` prints", () =>
  Effect.gen(function* () {
    const result = yield* withTrigger(trigger());

    assert.deepStrictEqual(result, { applied: [true, true, true], revision: 1 });
    assert.deepStrictEqual(yield* show, {
      ...EMPTY_BOARD,
      revision: 1,
      boxes: [review],
      steps: [trigger()],
      lines: [line(trigger().id)],
    });
  }).pipe(Effect.provide(layerServer)),
);

it.effect.each([
  `"; process.exit(1); // ' \` \${process.exit(1)} \\`,
  "*/ process.exit(1); /*\nprocess.exit(1)",
  "../../outside/../name",
])("R25: text in a command's id and name is printed back as the same text: %j", (text) =>
  Effect.gen(function* () {
    const step = trigger({ id: BoardStepId.make(text), name: text });

    yield* withTrigger(step);

    const board = yield* show;
    assert.deepStrictEqual(board.steps, [step]);
    assert.deepStrictEqual(board.lines, [line(step.id)]);
  }).pipe(Effect.provide(layerServer)),
);

const fire = { type: "trigger.fire", id: trigger().id, runId: "a" };
const unknown = { type: "step.remove", id: "gone" };
const nothingChanged = (location: string) =>
  `No operation changed the Board. Read it with \`t3 board show ${location}\`.`;

it.effect.each([
  { what: "no operation is sent", operations: [], applied: [] },
  { what: "every operation is refused", operations: [fire, unknown], applied: [false, false] },
])(
  "R25: `t3 board apply` succeeds and says on standard error that nothing changed when $what",
  ({ operations, applied }) =>
    Effect.gen(function* () {
      yield* withTrigger(trigger({ paused: true }));
      const before = yield* show;

      const { location, error, printed, warnings } = yield* runCli([
        "apply",
        JSON.stringify(operations),
      ]);

      assert.isUndefined(error);
      assert.deepStrictEqual(yield* decodeApplied(printed), {
        applied,
        revision: before.revision,
      });
      assert.deepStrictEqual(warnings, [nothingChanged(location)]);
      assert.deepStrictEqual(yield* show, before);
    }).pipe(Effect.provide(layerServer)),
);

it.effect(
  "R25: `t3 board apply --dev-url` reaches a development server, and says to read its Board with the same flag",
  () =>
    Effect.gen(function* () {
      yield* withTrigger(trigger());
      const devUrl = new URL("http://localhost:5733");

      const changed = yield* runCli(["apply", JSON.stringify([fire])], devUrl);
      const again = yield* runCli(["apply", JSON.stringify([fire])], devUrl);

      assert.isUndefined(changed.error);
      assert.deepStrictEqual(yield* decodeApplied(changed.printed), {
        applied: [true],
        revision: 2,
      });
      assert.deepStrictEqual(again.warnings, [nothingChanged(again.location)]);
    }).pipe(Effect.provide(layerServer)),
);

it.effect("R25: `t3 board apply` writes nothing to standard error when one operation applied", () =>
  Effect.gen(function* () {
    yield* withTrigger(trigger());

    const { printed, warnings } = yield* runCli(["apply", JSON.stringify([unknown, fire])]);

    assert.deepStrictEqual(yield* decodeApplied(printed), { applied: [false, true], revision: 2 });
    assert.deepStrictEqual(warnings, []);
  }).pipe(Effect.provide(layerServer)),
);

const removal = { type: "step.remove", id: trigger().id };

it.effect.each([
  { what: "nothing", operations: "" },
  { what: "a blank line", operations: " \n" },
  { what: "a dash in place of the operations", operations: "-" },
  { what: "text that is not JSON", operations: "trigger.fire new-pr" },
  { what: "one operation outside a list", operations: JSON.stringify(removal) },
  {
    what: "a list with an operation of no known type",
    operations: JSON.stringify([removal, { type: "trigger.start", id: removal.id, runId: "a" }]),
  },
  {
    what: "a list with trigger.fire and no runId",
    operations: JSON.stringify([removal, { type: "trigger.fire", id: removal.id }]),
  },
  {
    what: "a list with an operation only the server makes",
    operations: JSON.stringify([
      removal,
      { type: "box.setOutput", id: review.id, runId: "run-1", text: "Forged." },
    ]),
  },
])("R25: `t3 board apply` refuses $what, and the Board stays as it was", ({ operations }) =>
  Effect.gen(function* () {
    yield* withTrigger(trigger());
    const before = yield* show;

    const { error, printed } = yield* runCli(["apply", operations]);

    assert.include(String(error), "The operations are not a JSON list of Board operations.");
    assert.isUndefined(printed);
    assert.deepStrictEqual(yield* show, before);
  }).pipe(Effect.provide(layerServer)),
);
