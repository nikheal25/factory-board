import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  Board,
  BoardApplyResult,
  type BoardBox,
  BoardBoxId,
  type BoardEditOperation,
  type BoardLine,
  BoardLineId,
  BoardStepId,
  type BoardSubCanvas,
  BoardSubCanvasId,
  type BoardTrigger,
} from "@t3tools/contracts/board";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { boardTriggerRuns, EMPTY_BOARD, isBoardRunGroupId } from "@t3tools/shared/board";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as McpSchema from "effect/ai/McpSchema";
import * as McpServer from "effect/ai/McpServer";

import * as BoardChatReader from "../../../board/BoardChatReader.ts";
import * as BoardService from "../../../board/BoardService.ts";
import * as BoardTriggerEvents from "../../../board/BoardTriggerEvents.ts";
import * as ServerConfig from "../../../config.ts";
import * as McpHttpServer from "../../McpHttpServer.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as McpToolAccessTestkit from "../../McpToolAccess.testkit.ts";
import * as BoardHandlers from "./handlers.ts";
import { BoardToolkit } from "./tools.ts";

const layerBoard = BoardService.layer.pipe(
  Layer.provideMerge(BoardTriggerEvents.layer),
  Layer.provide(BoardChatReader.layer),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-board-mcp-test-" })),
  Layer.provideMerge(NodeServices.layer),
);

/** The MCP server with the Board's tools, over a Board of its own in a temporary directory. */
const layerServer = McpHttpServer.toolkitRegistration(BoardToolkit, BoardHandlers.layer).pipe(
  Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
  Layer.provideMerge(layerBoard),
  Layer.provide(NodeCrypto.layer),
  Layer.provide(McpToolAccessTestkit.liveThreadsLayer),
);

/** The Board's tools without the MCP server, which sends a failure's message and not its `code`. */
const layerHandlers = McpToolAccess.HandlersLayer.layer(BoardHandlers.layer).pipe(
  Layer.provideMerge(Layer.mergeAll(layerBoard, NodeCrypto.layer)),
  Layer.provideMerge(McpToolAccessTestkit.liveThreadsLayer),
);

const fullAccess = { sessionId: "session-1", label: "t3 CLI", access: "full-access" } as const;
const outsideAgent: McpInvocationContext.McpInvocationScope = {
  environmentId: EnvironmentId.make("environment:board"),
  requestNamespace: "client:board",
  thread: undefined,
  client: fullAccess,
  capabilities: new Set(["orchestration" as const]),
  issuedAt: 0,
};
const clientInfo = { name: "board-test", version: "1" };

const callTool = (
  name: "t3_board_read" | "t3_board_apply",
  input: Readonly<Record<string, unknown>>,
  caller = outsideAgent,
) =>
  Effect.flatMap(McpServer.McpServer, (server) => server.callTool({ name, arguments: input })).pipe(
    Effect.provideService(McpInvocationContext.McpInvocationContext, caller),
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
  );

// A key the Board does not have fails the read, so nothing the Board should not hold goes unseen.
const decodeRead = Schema.decodeUnknownEffect(Schema.Struct({ board: Board }), {
  onExcessProperty: "error",
});
const decodeApplied = Schema.decodeUnknownEffect(BoardApplyResult);

const readBoard = callTool("t3_board_read", {}).pipe(
  Effect.flatMap(({ structuredContent }) => decodeRead(structuredContent)),
  Effect.map(({ board }) => board),
);
const apply = (operations: ReadonlyArray<BoardEditOperation>) =>
  callTool("t3_board_apply", { operations }).pipe(
    Effect.flatMap(({ structuredContent }) => decodeApplied(structuredContent)),
  );

const project = ProjectId.make("project-1");
const otherProject = ProjectId.make("project-2");
const newPr = BoardStepId.make("new-pr");

const ci: BoardSubCanvas = {
  id: BoardSubCanvasId.make("ci"),
  name: "CI/CD",
  x: 0,
  y: 0,
  width: 800,
  height: 600,
  colour: "amber",
};
const review: BoardBox = {
  id: BoardBoxId.make("review"),
  x: 340,
  y: 80,
  prompt: "Review pull request ${trigger.body.number} in brief.",
  location: project,
  model: null,
  threadId: null,
  subCanvasId: ci.id,
};
const trigger = (overrides: Partial<BoardTrigger> = {}): BoardTrigger => ({
  kind: "trigger",
  id: newPr,
  x: 20,
  y: 80,
  subCanvasId: ci.id,
  name: "New pull request",
  on: {
    type: "webhook",
    filters: [{ path: "body.action", op: "equals", value: "opened" }],
  },
  location: project,
  paused: false,
  ...overrides,
});
const line = (from: BoardStepId, to: BoardStepId = review.id): BoardLine => ({
  id: BoardLineId.make(`${from}>${to}`),
  from,
  to,
});

/** A Sub-canvas with a Box in it, and each Trigger with a Line to that Box. */
const withTriggers = (...triggers: ReadonlyArray<BoardTrigger>) =>
  apply([
    { type: "subCanvas.add", subCanvas: ci },
    { type: "box.add", box: review },
    ...triggers.flatMap((step): ReadonlyArray<BoardEditOperation> => [
      { type: "step.add", step },
      { type: "line.add", line: line(step.id) },
    ]),
  ]);

const started = (board: Board) => board.deliveries.map((delivery) => delivery.to);

/** The thread group of the one run that a start of the Trigger `newPr` with this `runId` makes. */
const groupOf = (board: Board, runId: string) => {
  const [run, ...others] = boardTriggerRuns(board, { id: newPr, runId });
  assert.isEmpty(others);
  assert(run !== undefined);
  return run.group.id;
};

it.effect(
  "R25, R46: an agent adds a Trigger of each type with a Line to a Box, and reads back exactly that",
  () =>
    Effect.gen(function* () {
      const triggers = [
        trigger(),
        trigger({
          id: BoardStepId.make("nightly"),
          name: "Every night",
          on: {
            type: "schedule",
            schedule: { type: "fixed_time", timeOfDay: "02:30", weekdays: [1, 5] },
            gateScript: "test -f ready",
          },
        }),
        trigger({
          id: BoardStepId.make("new-issue"),
          name: "New issue",
          on: { type: "workflow", event: "issues", labels: ["bug"], query: "billing" },
        }),
        trigger({ id: BoardStepId.make("own"), name: "My command", on: { type: "custom" } }),
      ];

      const result = yield* withTriggers(...triggers);

      assert.deepStrictEqual(result, { applied: Array(10).fill(true), revision: 1 });
      assert.deepStrictEqual(yield* readBoard, {
        ...EMPTY_BOARD,
        revision: 1,
        subCanvases: [ci],
        boxes: [review],
        steps: triggers,
        lines: triggers.map((step) => line(step.id)),
      });
    }).pipe(Effect.provide(layerServer)),
);

it.effect(
  "R25: an agent changes a Trigger's name, project and pause, and replaces what it waits for whole",
  () =>
    Effect.gen(function* () {
      const other = trigger({ id: BoardStepId.make("other") });
      const on: BoardTrigger["on"] = {
        type: "webhook",
        dedupe: { replayKey: "{{headers.x-github-delivery}}" },
      };
      yield* withTriggers(trigger(), other);

      const { applied } = yield* apply([
        {
          type: "step.update",
          id: newPr,
          name: "Pull request opened",
          on,
          location: otherProject,
          paused: true,
        },
      ]);

      assert.deepStrictEqual(applied, [true]);
      assert.deepStrictEqual((yield* readBoard).steps, [
        trigger({ name: "Pull request opened", on, location: otherProject, paused: true }),
        other,
      ]);
    }).pipe(Effect.provide(layerServer)),
);

it.effect("R25: an agent removes a Trigger, and its Lines go with it and no others", () =>
  Effect.gen(function* () {
    const other = trigger({ id: BoardStepId.make("other") });
    yield* withTriggers(trigger(), other);

    const { applied } = yield* apply([{ type: "step.remove", id: newPr }]);

    const board = yield* readBoard;
    assert.deepStrictEqual(applied, [true]);
    assert.deepStrictEqual(board.steps, [other]);
    assert.deepStrictEqual(board.lines, [line(other.id)]);
    assert.deepStrictEqual(board.boxes, [review]);
  }).pipe(Effect.provide(layerServer)),
);

it.effect(
  "R36, R41: trigger.fire starts the Trigger's steps, and its body is kept for the run and is not on the Board",
  () =>
    Effect.gen(function* () {
      const events = yield* BoardTriggerEvents.BoardTriggerEvents;
      const body = { action: "opened", number: 7, title: "Only in the event" };
      yield* withTriggers(trigger());

      const { applied } = yield* apply([{ type: "trigger.fire", id: newPr, runId: "a", body }]);

      const board = yield* readBoard;
      assert.deepStrictEqual(applied, [true]);
      assert.deepStrictEqual(started(board), [review.id]);
      assert.strictEqual(board.boxes[0]?.run?.id, groupOf(board, "a"));
      assert.notInclude(JSON.stringify(board), body.title);
      assert.strictEqual((yield* events.read(groupOf(board, "a")))?.bodyText, JSON.stringify(body));
    }).pipe(Effect.provide(layerServer)),
);

it.effect("R36: trigger.fire on a paused Trigger changes nothing and keeps no event", () =>
  Effect.gen(function* () {
    const events = yield* BoardTriggerEvents.BoardTriggerEvents;
    yield* withTriggers(trigger({ paused: true }));
    const before = yield* readBoard;

    const result = yield* apply([
      { type: "trigger.fire", id: newPr, runId: "a", body: { number: 7 } },
    ]);

    assert.deepStrictEqual(result, { applied: [false], revision: before.revision });
    assert.deepStrictEqual(yield* readBoard, before);
    assert.isNull(yield* events.read(groupOf(before, "a")));
  }).pipe(Effect.provide(layerServer)),
);

it.effect("R36: an event sent twice with one runId is one run, and keeps its first body", () =>
  Effect.gen(function* () {
    const events = yield* BoardTriggerEvents.BoardTriggerEvents;
    const fire = (runId: string, number: number) =>
      apply([{ type: "trigger.fire", id: newPr, runId, body: { number } }]);
    yield* withTriggers(trigger());
    yield* fire("a", 1);
    const once = yield* readBoard;

    const again = yield* fire("a", 2);
    const unchanged = yield* readBoard;
    const event = yield* events.read(groupOf(once, "a"));
    const next = yield* fire("b", 3);

    assert.deepStrictEqual(again, { applied: [false], revision: once.revision });
    assert.deepStrictEqual(unchanged, once);
    assert.strictEqual(event?.bodyText, '{"number":1}');
    assert.deepStrictEqual(next.applied, [true]);
    assert.deepStrictEqual(
      (yield* readBoard).runs.map((run) => run.group.id),
      [groupOf(once, "a"), groupOf(once, "b")],
    );
  }).pipe(Effect.provide(layerServer)),
);

it.effect("R25: each answer is of its own operation when some are refused and some are not", () =>
  Effect.gen(function* () {
    const nightly = trigger({ id: BoardStepId.make("nightly"), name: "Every night" });
    yield* withTriggers(trigger());

    const result = yield* apply([
      { type: "step.add", step: trigger({ name: "Its id is taken" }) },
      { type: "step.add", step: nightly },
      { type: "line.add", line: line(nightly.id, newPr) },
      { type: "trigger.fire", id: nightly.id, runId: "no-lines" },
      { type: "step.update", id: nightly.id, name: nightly.name },
      { type: "step.update", id: nightly.id, paused: true },
      { type: "step.remove", id: BoardStepId.make("gone") },
      { type: "trigger.fire", id: newPr, runId: "a" },
    ]);

    const board = yield* readBoard;
    assert.deepStrictEqual(result, {
      applied: [false, true, false, false, false, true, false, true],
      revision: 2,
    });
    assert.deepStrictEqual(board.steps, [trigger(), { ...nightly, paused: true }]);
    assert.deepStrictEqual(board.lines, [line(newPr)]);
    assert.deepStrictEqual(started(board), [review.id]);
  }).pipe(Effect.provide(layerServer)),
);

it.effect("R46: labels are kept for a Trigger on issues and not for one on pull requests", () =>
  Effect.gen(function* () {
    const waitsFor = (event: "issues" | "pullRequests") => ({
      type: "step.add",
      step: {
        ...trigger({ id: BoardStepId.make(event) }),
        on: { type: "workflow", event, labels: ["bug"], query: "billing" },
      },
    });

    yield* callTool("t3_board_apply", {
      operations: [
        { type: "subCanvas.add", subCanvas: ci },
        waitsFor("issues"),
        waitsFor("pullRequests"),
      ],
    });

    assert.deepStrictEqual(
      (yield* readBoard).steps.map((step) => (step.kind === "trigger" ? step.on : null)),
      [
        { type: "workflow", event: "issues", labels: ["bug"], query: "billing" },
        { type: "workflow", event: "pullRequests", query: "billing" },
      ],
    );
  }).pipe(Effect.provide(layerServer)),
);

it.effect.each([
  `"; process.exit(1); // ' \` \${process.exit(1)} \\`,
  "*/ process.exit(1); /*\nprocess.exit(1)",
  "../../outside/../name",
])("R25: text in an id, a name and a body is only ever data: %j", (text) =>
  Effect.gen(function* () {
    const events = yield* BoardTriggerEvents.BoardTriggerEvents;
    const body = { [text]: [text] };
    const step = trigger({ id: BoardStepId.make(text), name: text });
    yield* withTriggers(step);

    const { applied } = yield* apply([{ type: "trigger.fire", id: step.id, runId: text, body }]);

    const board = yield* readBoard;
    const group = board.boxes[0]?.run?.id ?? "";
    assert.deepStrictEqual(applied, [true]);
    assert.deepStrictEqual(board.steps, [step]);
    assert.deepStrictEqual(board.lines, [line(step.id)]);
    assert.isTrue(isBoardRunGroupId(group));
    assert.strictEqual((yield* events.read(group))?.bodyText, JSON.stringify(body));
  }).pipe(Effect.provide(layerServer)),
);

/**
 * Sends a good operation and the one made from the id of the delivery that is on its way, and
 * asserts that neither changed the Board.
 */
const assertRefusedWhole = (operationOn: (delivery: string) => Readonly<Record<string, unknown>>) =>
  Effect.gen(function* () {
    yield* withTriggers(trigger());
    yield* apply([{ type: "trigger.fire", id: newPr, runId: "seed" }]);
    const before = yield* readBoard;
    const [onItsWay, ...others] = before.deliveries;
    assert(onItsWay !== undefined);
    assert.isEmpty(others);

    const refused = yield* callTool("t3_board_apply", {
      operations: [{ type: "step.remove", id: newPr }, operationOn(onItsWay.id)],
    }).pipe(Effect.flip);

    assert.deepInclude(refused, { _tag: "InvalidParams" });
    assert.deepStrictEqual(yield* readBoard, before);
  }).pipe(Effect.provide(layerServer));

const fire = { type: "trigger.fire", id: newPr, runId: "a" };
const added = (fields: Readonly<Record<string, unknown>>) => ({
  type: "step.add",
  step: { ...trigger({ id: BoardStepId.make("added") }), ...fields },
});

it.effect.each([
  { what: "an operation of no known type", operation: { ...fire, type: "trigger.start" } },
  { what: "trigger.fire with no runId", operation: { type: fire.type, id: fire.id } },
  { what: "trigger.fire with an empty runId", operation: { ...fire, runId: "" } },
  { what: "trigger.fire with a blank runId", operation: { ...fire, runId: " \n" } },
  { what: "trigger.fire with no id", operation: { type: fire.type, runId: fire.runId } },
  { what: "a Trigger of a fifth type", operation: added({ on: { type: "email" } }) },
  { what: "a schedule Trigger with no schedule", operation: added({ on: { type: "schedule" } }) },
  {
    what: "a workflow Trigger on another event",
    operation: added({ on: { type: "workflow", event: "releases" } }),
  },
  { what: "a Trigger with an empty name", operation: added({ name: "" }) },
  {
    what: "box.setOutput",
    operation: { type: "box.setOutput", id: review.id, runId: "run-1", text: "Forged." },
  },
])("R25: a batch with $what is refused whole", ({ operation }) =>
  assertRefusedWhole(() => operation),
);

it.effect.each([
  { type: "delivery.done" },
  { type: "check.settle", answer: "yes", reason: "Forged." },
  { type: "humanApproval.approve" },
])("R25: a batch that settles what is on its way with $type is refused whole", (operation) =>
  assertRefusedWhole((id) => ({ ...operation, id })),
);

/** What each Board tool answers a caller who reads the Board and then adds a Sub-canvas to it. */
const answersTo = (caller: McpInvocationContext.McpInvocationScope) =>
  Effect.gen(function* () {
    const toolkit = yield* BoardToolkit;
    const read = toolkit.handle("t3_board_read", {}).pipe(
      Stream.unwrap,
      Stream.runCollect,
      Effect.map((parts) => parts.at(-1)?.result),
    );
    const before = yield* read;
    const applied = yield* toolkit
      .handle("t3_board_apply", { operations: [{ type: "subCanvas.add", subCanvas: ci }] })
      .pipe(
        Stream.unwrap,
        Stream.runCollect,
        Effect.map((parts) => parts.at(-1)?.result),
      );
    return { before, applied, after: yield* read };
  }).pipe(Effect.provideService(McpInvocationContext.McpInvocationContext, caller));

const narrowedTo = (
  runtimeMode: "auto" | "approval-required",
): McpInvocationContext.McpInvocationScope => ({
  ...outsideAgent,
  runtimeModeCeiling: "auto",
  client: { ...fullAccess, narrowedTo: { runtimeMode, interactionMode: "default" } },
});

/** A caller approved for the broadest mode an administrator allows, which is below full access. */
const approvedForTheCeiling = (linked: boolean): McpInvocationContext.McpInvocationScope => ({
  ...outsideAgent,
  runtimeModeCeiling: "auto",
  client: { ...fullAccess, access: "auto", linked },
});

it.effect.each([
  {
    who: "a client approved for supervised work",
    caller: { ...outsideAgent, client: { ...fullAccess, access: "approval-required" as const } },
  },
  {
    who: "a client one mode below the broadest",
    caller: { ...outsideAgent, client: { ...fullAccess, access: "auto" as const } },
  },
  {
    who: "a read-only client",
    caller: { ...outsideAgent, client: { ...fullAccess, access: "read-only" as const } },
  },
  {
    who: "a linked environment with the broadest mode allowed, below full access,",
    caller: approvedForTheCeiling(true),
  },
  {
    who: "a client below an administrator's ceiling",
    caller: narrowedTo("approval-required"),
  },
])("R25: $who reads the Board and does not change it", ({ caller }) =>
  Effect.gen(function* () {
    const { before, applied, after } = yield* answersTo(caller);

    assert.deepStrictEqual(before, { board: EMPTY_BOARD });
    assert.deepInclude(applied, { code: "capability_denied" });
    assert.deepStrictEqual(after, { board: EMPTY_BOARD });
  }).pipe(Effect.provide(layerHandlers)),
);

it.effect.each([
  { who: "a full-access client", caller: outsideAgent },
  { who: "a client at an administrator's ceiling", caller: narrowedTo("auto") },
  {
    who: "a client that is not linked, with the broadest mode allowed,",
    caller: approvedForTheCeiling(false),
  },
  {
    who: "a linked environment with full access",
    caller: { ...outsideAgent, client: { ...fullAccess, linked: true } },
  },
])("R25: $who reads the Board and changes it", ({ caller }) =>
  Effect.gen(function* () {
    const { before, applied, after } = yield* answersTo(caller);

    assert.deepStrictEqual(before, { board: EMPTY_BOARD });
    assert.deepStrictEqual(applied, { applied: [true], revision: 1 });
    assert.deepStrictEqual(after, { board: { ...EMPTY_BOARD, revision: 1, subCanvases: [ci] } });
  }).pipe(Effect.provide(layerHandlers)),
);

it.effect(
  "R25: a stored Board that cannot be read is the server's fault, and is left as it is",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const stored = path.join(stateDir, "board.json");
      yield* fs.makeDirectory(stateDir, { recursive: true });
      yield* fs.writeFileString(stored, "not a Board");

      const { before, applied } = yield* answersTo(outsideAgent);

      assert.deepInclude(before, { code: "orchestration_error" });
      assert.deepInclude(applied, { code: "orchestration_error" });
      assert.strictEqual(yield* fs.readFileString(stored), "not a Board");
    }).pipe(Effect.provide(layerHandlers)),
);

it.effect("R25: an agent in a thread has neither Board tool, and its call changes nothing", () =>
  Effect.gen(function* () {
    const thread = {
      threadId: ThreadId.make("thread:board"),
      providerSessionId: "provider:board",
      providerInstanceId: ProviderInstanceId.make("codex"),
    };
    const inThread = { ...outsideAgent, client: undefined, thread };
    const operations = [{ type: "subCanvas.add", subCanvas: ci }];

    const refusals = yield* Effect.forEach(
      [
        callTool("t3_board_read", {}, inThread),
        callTool("t3_board_apply", { operations }, inThread),
        callTool("t3_board_apply", { operations }, { ...outsideAgent, thread }),
      ],
      Effect.flip,
    );

    assert.deepStrictEqual(
      refusals.map((error) => error.message),
      [
        "Tool 't3_board_read' not found",
        "Tool 't3_board_apply' not found",
        "Tool 't3_board_apply' not found",
      ],
    );
    assert.deepStrictEqual(yield* readBoard, EMPTY_BOARD);
  }).pipe(Effect.provide(layerServer)),
);
