import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { CommandId, ProjectId, ScheduledTaskId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  type Board,
  BoardApplyInput,
  type BoardBox,
  BoardBoxId,
  BoardLineId,
  type BoardOperation,
  BoardStepId,
  type BoardSubCanvas,
  BoardSubCanvasId,
  type BoardTrigger,
} from "@t3tools/contracts/board";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type { ScheduledTask, ScheduledTaskUpsertInput } from "@t3tools/contracts/scheduledTask";
import type { WorkflowDefinitionFiles } from "@t3tools/contracts/workflow";
import {
  boardTriggerOwnWorkflowFile,
  boardTriggerOwnWorkflowName,
  boardTriggerOwnWorkflowSource,
  boardTriggerTaskId,
  boardTriggerWorkflowFile,
  boardTriggerWorkflowName,
  boardTriggerWorkflowSource,
  boardWroteWorkflowFile,
} from "@t3tools/shared/board";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import {
  makeScheduledTaskServiceLayer,
  makeStubLaunchResult,
} from "../../testkit/ScheduledTaskHarness.ts";
import * as ServerConfig from "../config.ts";
import type * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as ServerSettings from "../serverSettings.ts";
import { WorkflowAgents } from "../workflows/WorkflowAgents.ts";
import * as WorkflowEngine from "../workflows/WorkflowEngine.ts";
import { Issue, PullRequest, unavailable, WorkflowForge } from "../workflows/WorkflowForge.ts";
import * as WorkflowRuntime from "../workflows/WorkflowRuntime.ts";
import * as Workflows from "../workflows/Workflows.ts";
import * as BoardChatReader from "./BoardChatReader.ts";
import * as BoardService from "./BoardService.ts";
import * as BoardTriggerEvents from "./BoardTriggerEvents.ts";
import * as BoardTriggerRuns from "./BoardTriggerRuns.ts";
import * as BoardTriggers from "./BoardTriggers.ts";

const project = ProjectId.make("project-1");
const otherProject = ProjectId.make("project-2");
const newPr = BoardStepId.make("new-pr");
const review = BoardBoxId.make("review");
const workflowName = boardTriggerWorkflowName(newPr);
const workflowFile = boardTriggerWorkflowFile(newPr);
const NOON = "2027-01-02T12:00:00.000Z";

const webhook: BoardTrigger["on"] = {
  type: "webhook",
  filters: [{ path: "headers.x-github-event", op: "equals", value: "pull_request" }],
};
const everyMinute = { type: "interval", everyMs: 60_000 } as const;
const schedule: BoardTrigger["on"] = { type: "schedule", schedule: everyMinute };
const newPullRequest = {
  type: "workflow",
  event: "pullRequests",
} as const satisfies BoardTrigger["on"];
const custom: BoardTrigger["on"] = { type: "custom" };
const onceAt = (runAt: string): BoardTrigger["on"] => ({
  type: "schedule",
  schedule: { type: "once", runAt },
});

const trigger = (overrides: Partial<BoardTrigger> = {}): BoardTrigger => ({
  kind: "trigger",
  id: newPr,
  x: 0,
  y: 0,
  subCanvasId: null,
  name: "New pull request",
  on: webhook,
  location: project,
  paused: false,
  ...overrides,
});

const box = (id: BoardBoxId = review): BoardBox => ({
  id,
  x: 0,
  y: 0,
  prompt: "Review pull request ${trigger.body.pull_request.number} in brief.",
  location: project,
  model: null,
  threadId: null,
  subCanvasId: null,
});

const subCanvas = (overrides: Partial<BoardSubCanvas> = {}): BoardSubCanvas => ({
  id: BoardSubCanvasId.make("ci"),
  name: "CI/CD",
  x: 0,
  y: 0,
  width: 400,
  height: 300,
  colour: "amber",
  ...overrides,
});

const line = (from: BoardStepId, to: BoardBoxId): BoardOperation => ({
  type: "line.add",
  line: { id: BoardLineId.make(`${from}>${to}`), from, to },
});

const LONG_AGO = "2026-12-01T00:00:00.000Z";
const decodePullRequest = Schema.decodeSync(PullRequest);
const pullRequest = (number: number, overrides: Partial<typeof PullRequest.Encoded> = {}) =>
  decodePullRequest({
    provider: "github",
    host: "github.com",
    projectId: project,
    projectTitle: "app",
    repository: "me/app",
    number,
    title: "Billing retries",
    url: `https://github.com/me/app/pull/${number}`,
    author: null,
    headBranch: `branch-${number}`,
    baseBranch: "main",
    state: "open",
    isDraft: false,
    mergeability: "mergeable",
    additions: 0,
    deletions: 0,
    createdAt: LONG_AGO,
    updatedAt: LONG_AGO,
    viewerReviewRequested: false,
    labels: [],
    ...overrides,
  });
const decodeIssue = Schema.decodeSync(Issue);
const issue = (key: string, overrides: Partial<typeof Issue.Encoded> = {}) =>
  decodeIssue({
    projectId: project,
    projectTitle: "app",
    tracker: "github",
    host: "github.com",
    scope: "me/app",
    key,
    displayKey: `#${key}`,
    title: `Issue ${key}`,
    url: `https://github.com/me/app/issues/${key}`,
    author: null,
    state: { name: "open", category: "open" },
    createdAt: LONG_AGO,
    updatedAt: LONG_AGO,
    closedAt: null,
    assignees: [],
    labels: [],
    commentCount: 0,
    ...overrides,
  });

const decodeWords = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Array(Schema.String)));
const decodeNumbered = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ number: Schema.Number })),
);
// As `t3 board apply` reads its argument (../cli/board.ts).
const decodeOperations = Schema.decodeUnknownEffect(
  Schema.fromJsonString(BoardApplyInput.fields.operations),
);

/** What is open on the trackers T3 Code looks at. A test opens something by adding to it. */
interface Trackers {
  readonly pullRequests: Array<PullRequest>;
  readonly issues: Array<Issue>;
}

interface T3Code {
  /** Every chat T3 Code's scheduler asked for. */
  readonly launches: Queue.Queue<ThreadLaunchService.ThreadLaunchInput>;
  readonly trackers: Trackers;
  /** Every draft in the workflows folder: T3 Code writes one each time it is asked to save a file. */
  readonly drafts: Queue.Queue<string>;
  /** What T3 Code waits for before it writes a draft, so a test can hold the Board in a save. */
  readonly beforeDraft: Ref.Ref<Effect.Effect<void>>;
  /** What the operating system tells T3 Code's watch of the workflows folder. */
  readonly folderChanges: Queue.Queue<FileSystem.WatchEvent>;
  /** An entry for each time T3 Code has read its scheduled tasks: it reads where their URLs are next. */
  readonly taskReads: Queue.Queue<void>;
  /** The T3 home of the test: a temporary directory. */
  readonly home: string;
}

interface Options {
  /** Whether the owner has Workflows on, in Settings, Labs. */
  readonly workflows?: boolean;
  /** Files that are in the workflows folder before the server starts, by name. */
  readonly files?: Readonly<Record<string, string>>;
  /** The most access an administrator allows on this machine. */
  readonly maxRuntimeMode?: RuntimeMode;
}

// The network is the boundary: what GitHub answers is stood in for, as in ../workflows/Workflows.test.ts.
const layerTrackers = ({ pullRequests, issues }: Trackers) =>
  Layer.succeed(
    WorkflowForge,
    WorkflowForge.of({
      pullRequests: {
        ...unavailable.pullRequests,
        listPage: (query) =>
          Effect.sync(() => ({
            entries: pullRequests.filter((entry) => entry.projectId === query.project),
            localSearchHosts: new Set(["github.com"]),
            incomplete: false,
            cursors: undefined,
          })),
      },
      issues: {
        ...unavailable.issues,
        listPage: (query) =>
          Effect.sync(() => ({
            entries: issues.filter(
              (entry) =>
                entry.projectId === query.project &&
                entry.title.includes(query.query ?? "") &&
                (query.labels ?? []).every((label) =>
                  entry.labels.some((held) => held.name === label),
                ),
            ),
            incomplete: false,
          })),
      },
    }),
  );

// T3 Code's own workflow files and engine, over the workflows folder of the test's home. No
// workflow of a Trigger starts an agent. The watch of the folder is stood in for, as in
// ../workflows/WorkflowRuntime.test.ts, and tells of T3 Code's own changes as the real one does.
const layerWorkflows = ({ trackers, drafts, beforeDraft, folderChanges }: T3Code) =>
  Layer.effectContext(
    Effect.gen(function* () {
      const { workflowsDir } = yield* ServerConfig.ServerConfig;
      const settings = yield* ServerSettings.ServerSettingsService;
      const fileSystem = yield* FileSystem.FileSystem;
      const told = (path: string) => Queue.offer(folderChanges, { _tag: "Update", path });
      const changes = yield* settings.subscribeChanges;
      const gated = yield* WorkflowRuntime.gate(
        WorkflowRuntime.make(
          Effect.succeed((definitions) =>
            WorkflowEngine.layer(definitions).pipe(
              Layer.provide(
                Layer.succeed(
                  WorkflowAgents,
                  WorkflowAgents.of({
                    start: () => Effect.die("a Trigger's workflow starts no agent"),
                    result: () => Effect.never,
                    interrupt: () => Effect.succeed("ended"),
                  }),
                ),
              ),
              Layer.provide(layerTrackers(trackers)),
            ),
          ),
          workflowsDir,
          Effect.succeed(false),
        ).pipe(
          Effect.provideService(FileSystem.FileSystem, {
            ...fileSystem,
            watch: () => Stream.fromQueue(folderChanges),
            writeFileString: (file, ...contents) =>
              Effect.gen(function* () {
                if (file.startsWith(`${workflowsDir}/.`)) {
                  yield* Queue.offer(drafts, file);
                  yield* yield* Ref.get(beforeDraft);
                }
                yield* fileSystem.writeFileString(file, ...contents);
                yield* told(file);
              }),
            remove: (file, options) =>
              Effect.andThen(fileSystem.remove(file, options), Effect.asVoid(told(file))),
          }),
        ),
        workflowsDir,
      );
      yield* gated.turn((yield* settings.getSettings).workflowsEnabled);
      yield* changes.pipe(
        Stream.map((current) => current.workflowsEnabled),
        Stream.runForEach(gated.turn),
        Effect.forkScoped,
      );
      return gated.context;
    }),
  );

const layerT3Code = (t3: T3Code, options: Options) =>
  layerWorkflows(t3).pipe(
    Layer.provideMerge(
      Layer.unwrap(
        Effect.map(ProcessRunner.make(), (processRunner) =>
          makeScheduledTaskServiceLayer({
            processRunner,
            policy:
              options.maxRuntimeMode === undefined
                ? undefined
                : {
                    schemaVersion: 1,
                    organization: "Example Corp",
                    limits: { maxRuntimeMode: options.maxRuntimeMode },
                  },
            decorateLaunch: (real) => ({
              ...real,
              isNonGitProject: () => Effect.succeed(false),
              launch: (input) =>
                Queue.offer(t3.launches, input).pipe(
                  Effect.as(makeStubLaunchResult(ThreadId.make("thread-1"), input, false)),
                ),
            }),
          }),
        ),
      ),
    ),
    Layer.provide(
      Layer.succeed(
        ScheduledTaskService.ScheduledTaskWebhookOrigin,
        Effect.as(Queue.offer(t3.taskReads, undefined), { relayHookBaseUrl: null }),
      ),
    ),
    Layer.provideMerge(ServerSettings.layerTest({ workflowsEnabled: options.workflows ?? true })),
    // The one hand-over, for the scheduler and for the Board, as the server gives it.
    Layer.provideMerge(BoardTriggerRuns.layer),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), t3.home)),
    Layer.provideMerge(NodeServices.layer),
  );

const layerBoardAlone = BoardService.layer.pipe(Layer.provide(BoardChatReader.layer));
const layerBoard = BoardTriggers.layer.pipe(Layer.provideMerge(layerBoardAlone));
/** The Board, to which someone makes `change` between a run that comes and its start. */
const layerBoardChangedBeforeRun = (change: BoardOperation) =>
  BoardTriggers.layer.pipe(
    Layer.provideMerge(
      Layer.effect(
        BoardService.BoardService,
        Effect.map(BoardService.BoardService, (boards) => ({
          ...boards,
          fireTrigger: (input) => Effect.andThen(boards.apply([change]), boards.fireTrigger(input)),
        })),
      ).pipe(Layer.provideMerge(layerBoardAlone)),
    ),
  );

type T3CodeServices = Layer.Success<ReturnType<typeof layerT3Code>>;
type BoardServices = Layer.Success<typeof layerBoard>;

/** T3 Code over a fresh home, without the Board, so a test can say when the Board starts. */
const t3Code = <A, E>(
  body: (t3: T3Code) => Effect.Effect<A, E, T3CodeServices>,
  options: Options = {},
) =>
  Effect.gen(function* () {
    // Before T3 Code starts: a jump of years afterwards runs every timer it has for all of them.
    yield* TestClock.setTime(Date.parse(NOON));
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const t3: T3Code = {
      launches: yield* Queue.unbounded<ThreadLaunchService.ThreadLaunchInput>(),
      trackers: { pullRequests: [], issues: [] },
      drafts: yield* Queue.unbounded<string>(),
      beforeDraft: yield* Ref.make<Effect.Effect<void>>(Effect.void),
      folderChanges: yield* Queue.unbounded<FileSystem.WatchEvent>(),
      taskReads: yield* Queue.unbounded<void>(),
      home: yield* fs.makeTempDirectoryScoped({ prefix: "t3-board-triggers-test-" }),
    };
    const folder = path.join(t3.home, "workflows");
    yield* fs.makeDirectory(folder);
    yield* Effect.forEach(Object.entries(options.files ?? {}), ([name, source]) =>
      fs.writeFileString(path.join(folder, name), source),
    );
    return yield* body(t3).pipe(Effect.provide(layerT3Code(t3, options)));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

/** What the `t3` of the test's server is: this Node, running this file of the test's home. */
const entryOf = (t3: T3Code) => `${t3.home}/t3.mjs`;

/** One life of the Board beside T3 Code. Twice over one T3 Code is a restart of the Board. */
const withBoard = <A, E, R>(t3: T3Code, body: Effect.Effect<A, E, R>, layer = layerBoard) =>
  body.pipe(
    Effect.provide(layer),
    Effect.provideService(HostProcess.Environment, {}),
    Effect.provideService(HostProcess.Arguments, [process.execPath, entryOf(t3)]),
  );

const serving = <A, E>(
  body: (t3: T3Code) => Effect.Effect<A, E, T3CodeServices | BoardServices>,
  options: Options = {},
) => t3Code((t3) => withBoard(t3, body(t3)), options);

// T3 Code's workflow engine does everything on the clock, so time runs for as long as it is up.
const whileTimePasses = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.raceFirst(effect, Effect.forever(TestClock.adjust("1 second")));

const servingWorkflows = <A, E>(
  body: (t3: T3Code) => Effect.Effect<A, E, T3CodeServices | BoardServices>,
  options: Options = {},
) => whileTimePasses(serving(body, options));

const apply = (operations: ReadonlyArray<BoardOperation>) =>
  Effect.flatMap(BoardService.BoardService, (boards) => boards.apply(operations));
const update = (change: Omit<Extract<BoardOperation, { type: "step.update" }>, "type" | "id">) =>
  apply([{ type: "step.update", id: newPr, ...change }]);
const readBoard = Effect.flatMap(BoardService.BoardService, (boards) => boards.read);

/** The Trigger with a Line to one Box. */
const onBoard = (step: BoardTrigger) =>
  apply([{ type: "box.add", box: box() }, { type: "step.add", step }, line(step.id, review)]);

/** As `onBoard`, with the Box in a Sub-canvas, whose history has an entry for each run (R33). */
const onSubCanvas = (step: BoardTrigger) => {
  const canvas = subCanvas();
  return apply([
    { type: "subCanvas.add", subCanvas: canvas },
    { type: "box.add", box: { ...box(), subCanvasId: canvas.id } },
    { type: "step.add", step },
    line(step.id, review),
  ]);
};

/** Hands a run of a Trigger's task to the Board, as T3 Code's scheduler does. */
const start = (id: BoardStepId, run: Partial<BoardTriggerRuns.BoardTriggerTaskRun> = {}) =>
  Effect.flatMap(
    BoardTriggerRuns.BoardTriggerRuns,
    (runs) =>
      runs.start(
        { id: boardTriggerTaskId(id) },
        { key: "a", slot: null, request: null, byHand: false, ...run },
      ) ?? assert.fail("the task is not a Trigger's"),
  );

/** The first value of a stream that `done` holds for. Nothing is polled. */
const firstWhere = <A, E, R>(values: Stream.Stream<A, E, R>, done: (value: A) => boolean) =>
  values.pipe(
    Stream.filter(done),
    Stream.runHead,
    Effect.map(Option.getOrElse(() => assert.fail("the changes ended"))),
  );

const boardWhen = (done: (board: Board) => boolean) =>
  Effect.flatMap(BoardService.BoardService, (boards) =>
    firstWhere(
      Stream.mapEffect(boards.subscribe(), () => boards.read),
      done,
    ),
  );
const startedBoxes = (board: Board) => board.deliveries.map((delivery) => delivery.to);

const tasksWhen = (done: (tasks: ReadonlyArray<ScheduledTask>) => boolean) =>
  Effect.flatMap(ScheduledTaskService.ScheduledTaskService, (service) =>
    firstWhere(
      Stream.map(service.subscribeList(), ({ tasks }) => tasks),
      done,
    ),
  );
const taskOf = (tasks: ReadonlyArray<ScheduledTask>, id: BoardStepId) =>
  tasks.find((task) => task.id === boardTriggerTaskId(id));
const taskWhen = (done: (task: ScheduledTask) => boolean = () => true, id: BoardStepId = newPr) =>
  tasksWhen((tasks) => {
    const task = taskOf(tasks, id);
    return task !== undefined && done(task);
  }).pipe(Effect.map((tasks) => taskOf(tasks, id) ?? assert.fail("the Trigger has no task")));
const noTaskWhen = (id: BoardStepId = newPr) =>
  tasksWhen((tasks) => taskOf(tasks, id) === undefined);

/** Deletes the task of a Trigger as T3 Code's settings do. The Board is not told. */
const deleteTaskOf = (id: BoardStepId) =>
  Effect.flatMap(ScheduledTaskService.ScheduledTaskService, (service) =>
    service.delete({ id: boardTriggerTaskId(id) }),
  );

/** Adds a task to T3 Code that no Trigger on the Board asked for. */
const addOwnTask = Effect.fn(function* (id: string) {
  const tasks = yield* ScheduledTaskService.ScheduledTaskService;
  const settings = yield* ServerSettings.ServerSettingsService;
  const { textGenerationModelSelection } = yield* settings.getSettings;
  const { task } = yield* tasks.upsert({
    id: ScheduledTaskId.make(id),
    title: "Daily digest",
    prompt: "Write the digest",
    enabled: true,
    schedule: { type: "interval", everyMs: 3_600_000 },
    projectId: project,
    workspaceStrategy: { type: "root" },
    modelSelection: textGenerationModelSelection,
    runtimeMode: "approval-required",
    interactionMode: "default",
  });
  return task;
});

/** Changes a task in T3 Code's settings, where the form sends the whole task. */
const editTask = (task: ScheduledTask, change: Partial<ScheduledTaskUpsertInput>) =>
  Effect.flatMap(ScheduledTaskService.ScheduledTaskService, (service) =>
    service.upsert({
      id: task.id,
      title: task.title,
      prompt: task.prompt,
      enabled: task.enabled,
      schedule: task.schedule,
      projectId: task.projectId,
      workspaceStrategy: task.workspaceStrategy,
      modelSelection: task.modelSelection,
      runtimeMode: task.runtimeMode,
      interactionMode: task.interactionMode,
      ...change,
    }),
  ).pipe(Effect.map((saved) => saved.task));
const switchTask = (id: BoardStepId, enabled: boolean) =>
  Effect.flatMap(ScheduledTaskService.ScheduledTaskService, (service) =>
    service.setEnabled({ id: boardTriggerTaskId(id), enabled }),
  );

/** T3 Code lists no task at all while it cannot read one of them. Gives what mends the list. */
const breakTaskList = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const tasks = yield* ScheduledTaskService.ScheduledTaskService;
  const { id } = yield* addOwnTask("damaged");
  yield* sql`UPDATE scheduled_tasks SET schedule_json = '{' WHERE task_id = ${id}`;
  return tasks.delete({ id });
});

// T3 Code says its counts again each time it loads a change to the workflows folder, or is turned on
// or off. A file it is writing at that moment can be read as empty.
const folderWhen = (done: (folder: WorkflowDefinitionFiles) => boolean) =>
  Effect.gen(function* () {
    const workflows = yield* Workflows.Workflows;
    const definitions = yield* WorkflowRuntime.WorkflowDefinitions;
    return yield* firstWhere(
      Stream.mapEffect(workflows.counts, () => definitions.read),
      (folder) => folder.files.every(({ source }) => source !== "") && done(folder),
    );
  });
const filesIn = (folder: WorkflowDefinitionFiles) =>
  new Map(folder.files.map((file) => [file.name, file.source]));
const filesWhen = (done: (files: ReadonlyMap<string, string>) => boolean) =>
  Effect.map(
    folderWhen((folder) => done(filesIn(folder))),
    filesIn,
  );

/** A workflow file as a person writes one. It defines the workflow `name` and does nothing. */
const ownWorkflow = (name: string) =>
  `T3.workflow(${JSON.stringify(name)}, { version: 1, payload: Schema.Struct({}) }, () => Effect.void);\n`;
const isDraftOf = (file: string) => (draft: string) => draft.includes(`/.${file}.`);
/** Changes the workflows folder as a person does outside T3 Code. `null` deletes the file. */
const changeOnDisk = Effect.fn(function* (
  { home, folderChanges }: T3Code,
  file: string,
  source: string | null,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = `${home}/workflows/${file}`;
  yield* source === null ? fs.remove(path) : fs.writeFileString(path, source);
  yield* Queue.offer(folderChanges, { _tag: "Update", path });
});
/** Turns Workflows on or off as the owner does, and waits until T3 Code has. */
const turnWorkflows = Effect.fn(function* (on: boolean) {
  const settings = yield* ServerSettings.ServerSettingsService;
  yield* settings.updateSettings({ workflowsEnabled: on });
  yield* folderWhen(({ problems }) => (problems.length === 0) === on);
});

const addedLast = BoardStepId.make("added-last");
// The Board's changes reach T3 Code's tasks in order, so every change made before this has reached
// them once the task of a Trigger that is added now has come and gone.
const caughtUp = Effect.gen(function* () {
  yield* apply([{ type: "step.add", step: trigger({ id: addedLast }) }]);
  yield* taskWhen(undefined, addedLast);
  yield* apply([{ type: "step.remove", id: addedLast }]);
  return yield* noTaskWhen(addedLast);
});
// As `caughtUp`, for T3 Code's workflow files, which do not wait for its tasks.
const filesCaughtUp = Effect.gen(function* () {
  const file = boardTriggerWorkflowFile(addedLast);
  yield* apply([{ type: "step.add", step: trigger({ id: addedLast, on: newPullRequest }) }]);
  yield* filesWhen((files) => files.has(file));
  yield* apply([{ type: "step.remove", id: addedLast }]);
  return yield* filesWhen((files) => !files.has(file));
});

const body = JSON.stringify({ action: "opened", pull_request: { number: 7 } });
const requestFor = (
  task: ScheduledTask,
  overrides: Partial<ScheduledTaskService.WebhookTriggerRequest> = {},
): ScheduledTaskService.WebhookTriggerRequest => ({
  hookId: task.id,
  token: task.webhook?.path.split("/").at(-1) ?? "",
  method: "POST",
  path: `/api/hooks/${task.id}`,
  query: "",
  headers: { "content-type": "application/json", "x-github-event": "pull_request" },
  body: new TextEncoder().encode(overrides.bodyText ?? body),
  bodyText: body,
  ...overrides,
});
const request = (
  task: ScheduledTask,
  overrides?: Partial<ScheduledTaskService.WebhookTriggerRequest>,
) =>
  Effect.flatMap(ScheduledTaskService.ScheduledTaskService, (service) =>
    service.triggerWebhook(requestFor(task, overrides)),
  );

describe("The task T3 Code watches a webhook or a schedule Trigger with", () => {
  it.effect(
    "R46: a Trigger that no task can watch for has none: a custom one, and one with no project",
    () =>
      serving(() =>
        Effect.gen(function* () {
          yield* apply([
            { type: "step.add", step: trigger({ on: custom }) },
            {
              type: "step.add",
              step: trigger({ id: BoardStepId.make("nowhere"), location: null }),
            },
          ]);

          assert.deepStrictEqual(yield* caughtUp, []);
        }),
      ),
  );

  it.effect("R46: a Trigger whose type changes is watched for as the type it has now", () =>
    serving(() =>
      Effect.gen(function* () {
        yield* onBoard(trigger());
        const first = yield* taskWhen((task) => task.schedule.type === "webhook");

        yield* update({ on: { ...schedule, gateScript: "test -f ready" } });
        const timed = yield* taskWhen((task) => task.schedule.type === "interval");
        yield* update({ on: webhook });
        const again = yield* taskWhen((task) => task.schedule.type === "webhook");
        yield* update({ on: custom });
        yield* noTaskWhen();

        assert.strictEqual(timed.gateScript, "test -f ready");
        assert.isUndefined(timed.webhook);
        assert.isUndefined(again.gateScript);
        // The URL of a webhook that was given up is not one that works again.
        assert.notStrictEqual(again.webhook?.path, first.webhook?.path);
      }),
    ),
  );

  it.effect(
    "R38: a Trigger that is renamed or moved to another project keeps its task and its URL",
    () =>
      serving(() =>
        Effect.gen(function* () {
          yield* onBoard(trigger());
          const before = yield* taskWhen();

          yield* update({ name: "Pull request opened", location: otherProject });
          const after = yield* taskWhen((task) => task.title === "Pull request opened");

          assert.strictEqual(after.projectId, otherProject);
          assert.strictEqual(after.webhook?.path, before.webhook?.path);
          assert.lengthOf(yield* caughtUp, 1);
        }),
      ),
  );

  it.effect("R32: a Trigger with no project is watched for once its Sub-canvas is given one", () =>
    serving(() =>
      Effect.gen(function* () {
        const canvas = subCanvas();
        yield* apply([
          { type: "subCanvas.add", subCanvas: canvas },
          { type: "step.add", step: trigger({ subCanvasId: canvas.id, location: null }) },
        ]);
        assert.deepStrictEqual(yield* caughtUp, []);

        yield* apply([{ type: "subCanvas.update", id: canvas.id, location: otherProject }]);

        assert.strictEqual((yield* taskWhen()).projectId, otherProject);
      }),
    ),
  );

  it.effect(
    "R38: removing one of two Triggers, or its Sub-canvas, leaves the task of the other as it was",
    () =>
      serving(() =>
        Effect.gen(function* () {
          const canvas = subCanvas();
          const nightly = BoardStepId.make("nightly");
          const inside = BoardStepId.make("inside");
          yield* apply([
            { type: "subCanvas.add", subCanvas: canvas },
            { type: "step.add", step: trigger() },
            { type: "step.add", step: trigger({ id: nightly, on: schedule }) },
            { type: "step.add", step: trigger({ id: inside, subCanvasId: canvas.id }) },
          ]);
          const kept = yield* taskWhen();
          yield* taskWhen(undefined, inside);

          yield* apply([{ type: "step.remove", id: nightly }]);
          yield* noTaskWhen(nightly);
          yield* apply([{ type: "subCanvas.remove", id: canvas.id }]);
          yield* noTaskWhen(inside);

          assert.deepStrictEqual(yield* caughtUp, [kept]);
        }),
      ),
  );

  it.effect(
    "R1: a change that leaves what a Trigger waits for as it is does not touch its task",
    () =>
      serving(() =>
        Effect.gen(function* () {
          yield* onBoard(trigger());
          const before = yield* taskWhen();
          yield* TestClock.adjust("1 hour");

          yield* update({ x: 400, y: 20 });
          yield* update({ name: before.title, paused: false });
          yield* apply([{ type: "box.add", box: box(BoardBoxId.make("post")) }]);

          assert.deepStrictEqual(yield* caughtUp, [before]);
        }),
      ),
  );

  it.effect(
    "R1: a task of the owner's own is never touched, and one left from a Trigger that is gone is removed",
    () =>
      t3Code((t3) =>
        Effect.gen(function* () {
          const gone = BoardStepId.make("gone");
          const own = yield* addOwnTask(`digest-of-${boardTriggerTaskId(newPr)}`);
          yield* addOwnTask(boardTriggerTaskId(gone));

          yield* withBoard(
            t3,
            Effect.gen(function* () {
              yield* noTaskWhen(gone);
              assert.deepStrictEqual(yield* caughtUp, [own]);
            }),
          );
        }),
      ),
  );

  it.effect(
    "R1: a task left from a Trigger that is gone goes at the next change to a Trigger too, and one that only looks like a Trigger's stays",
    () =>
      serving(() =>
        Effect.gen(function* () {
          yield* onBoard(trigger());
          const kept = yield* taskWhen();
          const prefix = kept.id.slice(0, -newPr.length);
          const alike = [
            yield* addOwnTask(prefix),
            yield* addOwnTask(prefix.replace(":", "s")),
            yield* addOwnTask(`my-${kept.id}`),
          ];
          yield* addOwnTask(boardTriggerTaskId(BoardStepId.make("gone")));

          assert.sameDeepMembers([...(yield* caughtUp)], [kept, ...alike]);
        }),
      ),
  );

  it.effect(
    "R40: a schedule Trigger whose task is deleted in T3 Code has one again, and still starts its steps",
    () =>
      serving(() =>
        Effect.gen(function* () {
          yield* onBoard(trigger({ on: schedule }));
          yield* caughtUp;
          const first = yield* taskWhen();
          const before = yield* readBoard;
          yield* TestClock.adjust("1 second");

          yield* deleteTaskOf(newPr);
          const again = yield* taskWhen();
          const unchanged = yield* readBoard;
          yield* TestClock.adjust("66 seconds");
          const board = yield* boardWhen((current) => current.deliveries.length > 0);

          assert.notStrictEqual(again.createdAt, first.createdAt);
          assert.deepStrictEqual(again.schedule, first.schedule);
          assert.strictEqual(unchanged, before);
          assert.deepStrictEqual(startedBoxes(board), [review]);
        }),
      ),
  );

  it.effect(
    "R40: a webhook Trigger whose task is deleted in T3 Code the moment it is there has one again at a new URL, and the old URL starts nothing",
    () =>
      serving(() =>
        Effect.gen(function* () {
          yield* onBoard(trigger());
          const first = yield* taskWhen();
          const before = yield* readBoard;

          yield* deleteTaskOf(newPr);
          const again = yield* taskWhen();
          const refused = yield* request(first);
          const unchanged = yield* readBoard;
          yield* request(again);
          const board = yield* boardWhen((current) => current.deliveries.length > 0);

          assert.notStrictEqual(again.webhook?.path, first.webhook?.path);
          assert.strictEqual(refused._tag, "not_found");
          assert.strictEqual(unchanged, before);
          assert.deepStrictEqual(startedBoxes(board), [review]);
        }),
      ),
  );

  it.effect(
    "R36: a one-time Trigger that has run gets no new task when its own is deleted in T3 Code, and does not run again",
    () =>
      serving(() =>
        Effect.gen(function* () {
          const once = BoardStepId.make("once");
          yield* onBoard(trigger({ id: once, on: onceAt("2027-01-02T12:01:00Z") }));
          yield* apply([{ type: "step.add", step: trigger() }]);
          yield* taskWhen();
          yield* TestClock.adjust("66 seconds");
          yield* taskWhen((task) => task.runCount === 1, once);
          const before = yield* readBoard;

          yield* deleteTaskOf(once);
          yield* deleteTaskOf(newPr);
          // `once` is first on the Board, so it was asked for before this one was made again.
          const again = yield* taskWhen();
          yield* TestClock.adjust("66 seconds");
          const after = yield* readBoard;

          assert.deepStrictEqual(startedBoxes(before), [review]);
          assert.strictEqual(after, before);
          assert.deepStrictEqual(yield* caughtUp, [again]);
        }),
      ),
  );

  it.effect(
    "R36: a schedule T3 Code refuses takes nothing from the other Triggers, and is asked for again only when its own Trigger changes",
    () =>
      serving(() =>
        Effect.gen(function* () {
          const once = BoardStepId.make("once");
          yield* apply([
            { type: "step.add", step: trigger({ id: once, on: onceAt("2027-01-02T11:30:00Z") }) },
            { type: "step.add", step: trigger() },
          ]);
          const other = yield* taskWhen();
          const refused = yield* caughtUp;

          // A refusal leaves no trace. With the clock put back, T3 Code would take the task if asked.
          yield* TestClock.setTime(Date.parse("2027-01-02T11:00:00.000Z"));
          const own = yield* addOwnTask("digest");
          const left = yield* caughtUp;
          yield* apply([{ type: "step.update", id: once, name: "Once" }]);
          const taken = yield* taskWhen(undefined, once);

          assert.deepStrictEqual(refused, [other]);
          assert.sameDeepMembers([...left], [other, own]);
          assert.strictEqual(taken.nextRunAt, "2027-01-02T11:30:00.000Z");
        }),
      ),
  );

  it.effect(
    "R36: a Trigger changed to what T3 Code refuses no longer starts as it was, and starts again once T3 Code takes it",
    () =>
      serving(() =>
        Effect.gen(function* () {
          yield* onBoard(trigger({ on: schedule }));
          const first = yield* taskWhen();
          const before = yield* readBoard;

          yield* update({ on: onceAt("2027-01-02T11:30:00Z") });
          const off = yield* taskWhen((task) => !task.enabled);
          yield* TestClock.adjust("66 seconds");
          const left = taskOf(yield* caughtUp, newPr);
          const unchanged = yield* readBoard;
          yield* update({ on: onceAt("2027-01-02T12:02:00Z") });
          const taken = yield* taskWhen((task) => task.enabled);
          yield* TestClock.adjust("66 seconds");
          const board = yield* boardWhen((current) => current.deliveries.length > 0);

          assert.deepStrictEqual(off.schedule, first.schedule);
          assert.deepStrictEqual(left, off);
          assert.deepStrictEqual(startedBoxes(before), startedBoxes(unchanged));
          assert.strictEqual(taken.schedule.type, "once");
          assert.deepStrictEqual(startedBoxes(board), [review]);
        }),
      ),
  );

  it.effect(
    "R40: a Trigger's task that is renamed, switched off or switched on in T3 Code is again what the Trigger says",
    () =>
      serving(() =>
        Effect.gen(function* () {
          const isPaused = BoardStepId.make("paused");
          yield* onBoard(trigger());
          yield* apply([{ type: "step.add", step: trigger({ id: isPaused, paused: true }) }]);
          const first = yield* taskWhen();
          yield* taskWhen(undefined, isPaused);
          const before = yield* readBoard;

          const renamed = yield* editTask(first, { title: "Renamed in T3 Code" });
          const named = yield* taskWhen((task) => task.title === first.title);
          const off = yield* switchTask(newPr, false);
          yield* taskWhen((task) => task.enabled);
          const on = yield* switchTask(isPaused, true);
          yield* taskWhen((task) => !task.enabled, isPaused);

          assert.notStrictEqual(renamed.title, first.title);
          assert.deepStrictEqual([off.task.enabled, on.task.enabled], [false, true]);
          assert.strictEqual(named.webhook?.path, first.webhook?.path);
          assert.strictEqual(yield* readBoard, before);
        }),
      ),
  );

  it.effect.each<Partial<ScheduledTaskUpsertInput>>([
    { prompt: "Say hello" },
    { threadMode: "continue" },
    { workspaceStrategy: { type: "worktree", baseRef: "main" } },
    { runtimeMode: "approval-required" },
    { interactionMode: "plan" },
    { gateScript: "exit 1" },
  ])("R40: what someone sets in T3 Code for a Trigger's task is set back: %j", (change) =>
    serving(() =>
      Effect.gen(function* () {
        yield* onBoard(trigger({ on: schedule }));
        const first = yield* taskWhen();

        const edited = yield* editTask(first, change);
        const after = taskOf(yield* caughtUp, newPr);

        assert.notDeepEqual(edited, first);
        assert.deepStrictEqual(after, first);
      }),
    ),
  );

  it.effect.each([
    { allowed: "every access", maxRuntimeMode: undefined, runtimeMode: "full-access" },
    {
      allowed: "less",
      maxRuntimeMode: "auto-accept-edits",
      runtimeMode: "auto-accept-edits",
    },
  ] as const)(
    "R1: where an administrator allows $allowed, a Trigger's task is on, with the access $runtimeMode, so no agent with less can change it",
    ({ maxRuntimeMode, runtimeMode }) =>
      serving(
        () =>
          Effect.gen(function* () {
            yield* onBoard(trigger());

            const task = yield* taskWhen();

            assert.isTrue(task.enabled);
            assert.strictEqual(task.runtimeMode, runtimeMode);
          }),
        maxRuntimeMode === undefined ? {} : { maxRuntimeMode },
      ),
  );

  const signature = {
    header: "x-hub-signature-256",
    encoding: "hex",
    prefix: "sha256=",
  } as const;

  it.effect(
    "R36: a signature saved in T3 Code while the Board waits to change that webhook's task is kept",
    () =>
      servingWorkflows(({ beforeDraft, drafts, taskReads }) =>
        Effect.gen(function* () {
          const saved = yield* Deferred.make<void>();
          yield* onBoard(trigger());
          const task = yield* taskWhen();
          yield* Queue.clear(taskReads);
          yield* Ref.set(beforeDraft, Deferred.await(saved));

          const signed = yield* Effect.gen(function* () {
            // The Board changes one thing at a time, so its tasks wait while a workflow file is saved.
            yield* apply([
              {
                type: "step.add",
                step: trigger({ id: BoardStepId.make("other"), on: newPullRequest }),
              },
            ]);
            yield* Queue.take(taskReads);
            yield* Queue.take(drafts);
            yield* update({ name: "Pull request opened" });
            yield* Queue.take(taskReads);
            return yield* editTask(task, {
              schedule: { type: "webhook", signature: { ...signature, secret: "s3cret" } },
            });
          }).pipe(Effect.ensuring(Deferred.succeed(saved, undefined)));
          const after = yield* taskWhen((current) => current.title === "Pull request opened");

          assert.strictEqual(signed.title, task.title);
          assert.deepStrictEqual(after.schedule, signed.schedule);
          assert.isTrue(after.webhook?.hasSecret);
        }),
      ),
  );

  it.effect(
    "R36: a Trigger whose change T3 Code could not store goes on as it was, and the change is stored at the next change to a Trigger",
    () =>
      serving(() =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* onBoard(trigger());
          const first = yield* taskWhen();
          yield* sql`
            CREATE TRIGGER no_rename BEFORE UPDATE OF title ON scheduled_tasks
            WHEN NEW.title <> OLD.title
            BEGIN SELECT RAISE(ABORT, 'simulated write failure'); END
          `;

          yield* update({ name: "Pull request opened" });
          const left = taskOf(yield* caughtUp, newPr);
          yield* sql`DROP TRIGGER no_rename`;
          const stored = taskOf(yield* caughtUp, newPr);

          assert.deepStrictEqual(left, first);
          assert.strictEqual(stored?.title, "Pull request opened");
          assert.isTrue(stored?.enabled);
        }),
      ),
  );

  it.effect(
    "R36: an older task T3 Code could not switch off is switched off at the next change to a Trigger",
    () =>
      serving(() =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* onBoard(trigger({ on: schedule }));
          yield* taskWhen();
          yield* sql`
            CREATE TRIGGER no_switch BEFORE UPDATE OF enabled ON scheduled_tasks
            WHEN NEW.enabled <> OLD.enabled
            BEGIN SELECT RAISE(ABORT, 'simulated write failure'); END
          `;

          yield* update({ on: onceAt("2027-01-02T11:30:00Z") });
          const left = taskOf(yield* caughtUp, newPr);
          yield* sql`DROP TRIGGER no_switch`;
          const after = taskOf(yield* caughtUp, newPr);

          assert.isTrue(left?.enabled);
          assert.isFalse(after?.enabled);
        }),
      ),
  );

  it.effect(
    "R36: the signature set for a webhook in T3 Code is left as it is, also when its Trigger changes later",
    () =>
      serving(() =>
        Effect.gen(function* () {
          yield* onBoard(trigger());
          const signed = yield* editTask(yield* taskWhen(), {
            schedule: { type: "webhook", signature: { ...signature, secret: "s3cret" } },
          });
          yield* TestClock.adjust("1 second");
          const left = taskOf(yield* caughtUp, newPr);

          yield* update({ name: "Pull request opened", on: { type: "webhook" } });
          const changed = yield* taskWhen((task) => task.title === "Pull request opened");

          assert.deepStrictEqual(left, signed);
          assert.deepInclude(changed.schedule, { type: "webhook", signature });
          assert.notDeepEqual(changed.schedule, signed.schedule);
          assert.isTrue(changed.webhook?.hasSecret);
        }),
      ),
  );

  it.effect(
    "R36: a change T3 Code could not be told of is made good at the next change to a Trigger",
    () =>
      serving(() =>
        Effect.gen(function* () {
          const tasks = yield* ScheduledTaskService.ScheduledTaskService;
          const nightly = BoardStepId.make("nightly");
          yield* onBoard(trigger());
          yield* taskWhen();
          const mend = yield* breakTaskList;

          yield* apply([{ type: "step.add", step: trigger({ id: nightly, on: schedule }) }]);
          yield* TestClock.adjust("1 second");
          const missed = yield* tasks.find(boardTriggerTaskId(nightly));
          yield* mend;
          const held = yield* caughtUp;

          assert.isNull(missed);
          assert.sameMembers(
            held.map((task) => task.id),
            [boardTriggerTaskId(newPr), boardTriggerTaskId(nightly)],
          );
        }),
      ),
  );

  it.effect(
    "R38: a restart of the server keeps a webhook's URL, and runs a one-time Trigger no second time",
    () =>
      t3Code((t3) =>
        Effect.gen(function* () {
          const once = BoardStepId.make("once");
          const before = yield* withBoard(
            t3,
            Effect.gen(function* () {
              yield* onBoard(trigger());
              yield* apply([
                {
                  type: "step.add",
                  step: trigger({ id: once, on: onceAt("2027-01-02T12:01:00Z") }),
                },
              ]);
              yield* taskWhen(undefined, once);
              yield* TestClock.adjust("66 seconds");
              yield* taskWhen((task) => task.runCount === 1, once);
              return yield* caughtUp;
            }),
          );

          const after = yield* withBoard(
            t3,
            Effect.gen(function* () {
              yield* caughtUp;
              yield* TestClock.adjust("66 seconds");
              return yield* caughtUp;
            }),
          );

          assert.strictEqual(
            taskOf(after, newPr)?.webhook?.path,
            taskOf(before, newPr)?.webhook?.path,
          );
          assert.strictEqual(taskOf(after, once)?.runCount, 1);
          assert.isNull(taskOf(after, once)?.nextRunAt);
        }),
      ),
  );
});

describe("A webhook or a schedule starts the Trigger's steps", () => {
  it.effect(
    "R36, R40: a request for a webhook Trigger starts its steps, with no chat in between",
    () =>
      serving(({ launches }) =>
        Effect.gen(function* () {
          const events = yield* BoardTriggerEvents.BoardTriggerEvents;
          yield* onBoard(trigger());
          const task = yield* taskWhen();

          const taken = yield* request(task);
          const board = yield* boardWhen((current) => current.deliveries.length > 0);
          const ran = yield* taskWhen((current) => current.runCount === 1);

          assert.deepInclude(taken, { _tag: "accepted", outcome: "accepted" });
          assert.deepStrictEqual(startedBoxes(board), [review]);
          assert.strictEqual(yield* Queue.size(launches), 0);
          assert.strictEqual(ran.lastRunStatus, "succeeded");
          // R41: the event is the request T3 Code took.
          const event = yield* events.read(board.boxes[0]?.run?.id ?? "");
          assert.strictEqual(event?.bodyText, body);
          assert.strictEqual(event?.headers["x-github-event"], "pull_request");
        }),
      ),
  );

  it.effect(
    "R41: the event kept of a webhook request has no credential of its headers or query",
    () =>
      serving(() =>
        Effect.gen(function* () {
          const secret = "s3cret";
          const events = yield* BoardTriggerEvents.BoardTriggerEvents;
          yield* onBoard(trigger());

          yield* request(yield* taskWhen(), {
            query: `token=${secret}&ref=main`,
            headers: {
              "x-github-event": "pull_request",
              authorization: `Bearer ${secret}`,
              cookie: `session=${secret}`,
              "x-hub-signature-256": `sha256=${secret}`,
            },
          });
          const board = yield* boardWhen((current) => current.deliveries.length > 0);
          const event = yield* events.read(board.boxes[0]?.run?.id ?? "");

          assert.notInclude(JSON.stringify(event), secret);
          assert.include(event?.query, "ref=main");
          assert.strictEqual(event?.headers["x-github-event"], "pull_request");
          assert.strictEqual(event?.bodyText, body);
        }),
      ),
  );

  it.effect("R36: a request that does not match the Trigger's filters starts nothing", () =>
    serving(({ launches }) =>
      Effect.gen(function* () {
        yield* onBoard(trigger());
        const task = yield* taskWhen();
        const before = yield* readBoard;

        const taken = yield* request(task, { headers: { "x-github-event": "issues" } });

        assert.deepInclude(taken, { _tag: "accepted", outcome: "filtered" });
        assert.strictEqual(yield* readBoard, before);
        assert.strictEqual(yield* Queue.size(launches), 0);
      }),
    ),
  );

  it.effect(
    "R36: an event a webhook sends twice starts the steps once, by the Trigger's replay key",
    () =>
      serving(() =>
        Effect.gen(function* () {
          yield* onSubCanvas(
            trigger({
              on: { type: "webhook", dedupe: { replayKey: "{{headers.x-github-delivery}}" } },
            }),
          );
          const task = yield* taskWhen();
          const deliver = (id: string) => request(task, { headers: { "x-github-delivery": id } });

          yield* deliver("a");
          yield* boardWhen((board) => board.runs.length === 1);
          const again = yield* deliver("a");
          yield* deliver("b");
          const board = yield* boardWhen((current) => current.runs.length > 1);
          yield* taskWhen((current) => current.runCount === 2);

          assert.deepInclude(again, { _tag: "accepted", outcome: "duplicate" });
          assert.lengthOf(board.runs, 2);
        }),
      ),
  );

  it.effect(
    "R36, R41: requests the Trigger joins into one start its steps once, with the last one's event",
    () =>
      serving(() =>
        Effect.gen(function* () {
          const events = yield* BoardTriggerEvents.BoardTriggerEvents;
          yield* onBoard(
            trigger({
              on: {
                type: "webhook",
                dedupe: { coalesceKey: "{{body.pull_request.number}}", coalesceWindowSeconds: 10 },
              },
            }),
          );
          const task = yield* taskWhen();
          const last = JSON.stringify({ action: "synchronize", pull_request: { number: 7 } });

          yield* request(task);
          const joined = yield* request(task, { bodyText: last });
          const before = yield* readBoard;
          yield* TestClock.adjust("20 seconds");
          const board = yield* boardWhen((current) => current.deliveries.length > 0);
          const ran = yield* taskWhen((current) => current.runCount > 0);

          assert.deepInclude(joined, { _tag: "accepted", outcome: "coalesced" });
          assert.deepStrictEqual(startedBoxes(before), []);
          assert.strictEqual(ran.runCount, 1);
          const event = yield* events.read(board.boxes[0]?.run?.id ?? "");
          assert.strictEqual(event?.bodyText, last);
        }),
      ),
  );

  it.effect(
    "R36, R38: a paused Trigger starts nothing, and its same URL works again once it is not paused",
    () =>
      serving(() =>
        Effect.gen(function* () {
          yield* onBoard(trigger());
          const task = yield* taskWhen();

          yield* update({ paused: true });
          yield* taskWhen((current) => !current.enabled);
          const before = yield* readBoard;
          const refused = yield* request(task);
          const unchanged = yield* readBoard;
          yield* update({ paused: false });
          yield* taskWhen((current) => current.enabled);
          yield* request(task);
          const board = yield* boardWhen((current) => current.deliveries.length > 0);

          assert.strictEqual(refused._tag, "disabled");
          assert.strictEqual(unchanged, before);
          assert.deepStrictEqual(startedBoxes(board), [review]);
        }),
      ),
  );

  it.effect("R39: the URL of a Trigger that was removed starts nothing", () =>
    serving(({ launches }) =>
      Effect.gen(function* () {
        yield* onBoard(trigger());
        const task = yield* taskWhen();
        yield* apply([{ type: "step.remove", id: newPr }]);
        yield* noTaskWhen();
        const before = yield* readBoard;

        const refused = yield* request(task);

        assert.strictEqual(refused._tag, "not_found");
        assert.strictEqual(yield* readBoard, before);
        assert.strictEqual(yield* Queue.size(launches), 0);
      }),
    ),
  );

  it.effect("R38: each Trigger's URL starts the steps of that Trigger and of no other", () =>
    serving(() =>
      Effect.gen(function* () {
        const released = BoardStepId.make("released");
        const announce = BoardBoxId.make("announce");
        yield* onBoard(trigger());
        yield* apply([
          { type: "box.add", box: box(announce) },
          { type: "step.add", step: trigger({ id: released }) },
          line(released, announce),
        ]);
        const first = yield* taskWhen();
        const second = yield* taskWhen(undefined, released);

        const crossed = yield* request(second, { token: requestFor(first).token });
        yield* request(second);
        const board = yield* boardWhen((current) => current.deliveries.length > 0);

        assert.strictEqual(crossed._tag, "not_found");
        assert.deepStrictEqual(startedBoxes(board), [announce]);
      }),
    ),
  );

  it.effect(
    "R36: a schedule Trigger starts its steps when its time comes, and while it is paused only by hand",
    () =>
      serving(({ launches }) =>
        Effect.gen(function* () {
          const tasks = yield* ScheduledTaskService.ScheduledTaskService;
          const events = yield* BoardTriggerEvents.BoardTriggerEvents;
          yield* onBoard(trigger({ on: schedule, paused: true }));
          const task = yield* taskWhen();

          yield* TestClock.adjust("66 seconds");
          yield* caughtUp;
          assert.deepStrictEqual(startedBoxes(yield* readBoard), []);

          yield* tasks.runNow({ id: task.id });
          const byHand = yield* boardWhen((board) => board.deliveries.length > 0);
          yield* taskWhen((current) => current.runCount === 1);
          const firstRun = byHand.boxes[0]?.run?.id ?? "";

          yield* update({ paused: false });
          yield* taskWhen((current) => current.enabled);
          yield* TestClock.adjust("66 seconds");
          const onTime = yield* boardWhen((board) => board.boxes[0]?.run?.id !== firstRun);

          assert.deepStrictEqual(startedBoxes(byHand), [review]);
          assert.deepStrictEqual(startedBoxes(onTime), [review]);
          // R41: neither was started by an event, so there is none to name a value of.
          assert.isNull(yield* events.read(firstRun));
          assert.strictEqual(yield* Queue.size(launches), 0);
        }),
      ),
  );

  it.effect(
    "R37: a schedule's script decides each time, in the project's folder: nothing starts until it succeeds",
    () =>
      serving(({ home }) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const projects = yield* ProjectService.ProjectService;
          const folder = path.join(home, "project");
          yield* fs.makeDirectory(folder);
          yield* projects.create({
            commandId: CommandId.make("command:project"),
            projectId: project,
            title: "Project",
            workspaceRoot: folder,
          });
          yield* onBoard(trigger({ on: { ...schedule, gateScript: "test -f ready" } }));
          const first = yield* taskWhen();

          yield* TestClock.adjust("66 seconds");
          const skipped = yield* taskWhen((task) => task.nextRunAt !== first.nextRunAt);
          const before = yield* readBoard;
          yield* fs.writeFileString(path.join(folder, "ready"), "");
          yield* TestClock.adjust("60 seconds");
          const board = yield* boardWhen((current) => current.deliveries.length > 0);

          assert.strictEqual(skipped.lastRunStatus, "never");
          assert.deepStrictEqual(startedBoxes(before), []);
          assert.deepStrictEqual(startedBoxes(board), [review]);
        }),
      ),
  );

  it.effect(
    "R36: a scheduled run of a paused Trigger starts nothing, and T3 Code shows why as its task's last error",
    () =>
      serving(({ launches }) =>
        Effect.gen(function* () {
          yield* onBoard(trigger({ on: schedule }));
          yield* taskWhen();
          // T3 Code is not told of the pause, so the task is still on when its time comes.
          const mend = yield* breakTaskList;
          yield* update({ paused: true });
          const before = yield* readBoard;

          yield* TestClock.adjust("66 seconds");
          yield* mend;
          const ran = yield* taskWhen((task) => task.lastRunStatus === "failed");

          assert.strictEqual(ran.lastRunError, "The Trigger is paused.");
          assert.strictEqual(yield* readBoard, before);
          assert.strictEqual(yield* Queue.size(launches), 0);
        }),
      ),
  );

  it.effect(
    "R36: a Trigger with no Line starts nothing, and T3 Code shows why as its task's last error",
    () =>
      serving(({ launches }) =>
        Effect.gen(function* () {
          yield* apply([{ type: "step.add", step: trigger({ on: schedule }) }]);
          yield* taskWhen();
          const before = yield* readBoard;

          yield* TestClock.adjust("66 seconds");
          const ran = yield* taskWhen((task) => task.lastRunStatus === "failed");

          assert.strictEqual(ran.lastRunError, "The Trigger has no Line, so it started nothing.");
          assert.strictEqual(yield* readBoard, before);
          assert.strictEqual(yield* Queue.size(launches), 0);
        }),
      ),
  );

  it.effect(
    "R46: a run of the task a Trigger had before its type changed starts nothing, and T3 Code shows why as its task's last error",
    () =>
      serving(({ launches }) =>
        Effect.gen(function* () {
          yield* onBoard(trigger({ on: schedule }));
          yield* taskWhen();
          // T3 Code is not told of the new type, so it still has the task of the old one.
          const mend = yield* breakTaskList;
          yield* update({ on: webhook });
          const before = yield* readBoard;

          yield* TestClock.adjust("66 seconds");
          yield* mend;
          const ran = yield* taskWhen((task) => task.lastRunStatus === "failed");

          assert.strictEqual(
            ran.lastRunError,
            "The Trigger now waits for something else, so this started nothing.",
          );
          assert.strictEqual(yield* readBoard, before);
          assert.strictEqual(yield* Queue.size(launches), 0);
        }),
      ),
  );

  it.effect.each<{ what: string; change: BoardOperation; reason: string }>([
    {
      what: "paused",
      change: { type: "step.update", id: newPr, paused: true },
      reason: "The Trigger is paused.",
    },
    {
      what: "removed",
      change: { type: "step.remove", id: newPr },
      reason: "The Trigger is no longer on the Board.",
    },
    {
      what: "left with no Line",
      change: { type: "box.remove", id: review },
      reason: "The Trigger has no Line, so it started nothing.",
    },
  ])(
    "R36: a Trigger that is $what just before a run reaches the Board fails that run with the reason",
    ({ change, reason }) =>
      t3Code((t3) =>
        withBoard(
          t3,
          Effect.gen(function* () {
            yield* onBoard(trigger({ on: schedule }));

            const failed = yield* Effect.flip(start(newPr));

            assert.strictEqual(failed.message, reason);
            assert.deepStrictEqual(startedBoxes(yield* readBoard), []);
          }),
          layerBoardChangedBeforeRun(change),
        ),
      ),
  );

  it.effect("R39: a run for a Trigger that is gone, or for a Box, fails and changes nothing", () =>
    serving(() =>
      Effect.gen(function* () {
        yield* onBoard(trigger());
        const before = yield* readBoard;

        const gone = yield* Effect.flip(start(BoardStepId.make("gone"), { byHand: true }));
        const ofBox = yield* Effect.flip(start(review, { byHand: true }));

        assert.strictEqual(gone.message, "The Trigger is no longer on the Board.");
        assert.strictEqual(ofBox.message, gone.message);
        assert.strictEqual(yield* readBoard, before);
      }),
    ),
  );

  it.effect(
    "R36: a run T3 Code sends again, or begins again for the same time, succeeds and starts nothing twice",
    () =>
      serving(() =>
        Effect.gen(function* () {
          const slot = yield* DateTime.now;
          yield* onSubCanvas(trigger({ on: schedule }));

          yield* start(newPr, { key: "sent" });
          const sent = yield* readBoard;
          yield* start(newPr, { key: "sent" });
          const sentAgain = yield* readBoard;
          yield* start(newPr, { key: "before a restart", slot });
          const begun = yield* readBoard;
          yield* start(newPr, { key: "after a restart", slot });
          const begunAgain = yield* readBoard;
          yield* start(newPr, { key: "later", slot: DateTime.add(slot, { minutes: 1 }) });
          const later = yield* readBoard;

          assert.deepStrictEqual(
            [sent, begun, later].map((board) => board.runs.length),
            [1, 2, 3],
          );
          assert.strictEqual(sentAgain, sent);
          assert.strictEqual(begunAgain, begun);
        }),
      ),
  );

  it.effect("R36: a run that comes before the Board is up waits for it, and starts the steps", () =>
    t3Code((t3) =>
      Effect.gen(function* () {
        yield* onBoard(trigger({ on: schedule })).pipe(Effect.provide(layerBoardAlone));
        const waiting = yield* Effect.forkChild(start(newPr));

        const board = yield* withBoard(t3, Effect.andThen(Fiber.join(waiting), readBoard));

        assert.deepStrictEqual(startedBoxes(board), [review]);
      }),
    ),
  );

  it.effect("R1: a task of the owner's own starts its chat as ever, and nothing on the Board", () =>
    serving(({ launches }) =>
      Effect.gen(function* () {
        yield* onBoard(trigger());
        yield* taskWhen();
        const own = yield* addOwnTask("digest");
        const before = yield* readBoard;

        yield* TestClock.adjust("3606 seconds");
        yield* tasksWhen((tasks) =>
          tasks.some((task) => task.id === own.id && task.runCount === 1),
        );

        assert.strictEqual(yield* Queue.size(launches), 1);
        assert.strictEqual(yield* readBoard, before);
      }),
    ),
  );
});

describe("The file T3 Code watches a workflow Trigger with", () => {
  it.effect(
    "R1, R46: T3 Code loads one file for a workflow Trigger, and its scheduler has no task for it",
    () =>
      servingWorkflows(() =>
        Effect.gen(function* () {
          const definitions = yield* WorkflowRuntime.WorkflowDefinitions;
          yield* onBoard(trigger({ on: newPullRequest }));
          yield* filesWhen((files) => files.size > 0);

          const { files } = yield* definitions.read;

          assert.deepStrictEqual(
            files.map(({ name, workflows, problems }) => ({ name, workflows, problems })),
            [{ name: workflowFile, workflows: [`${workflowName}@1`], problems: [] }],
          );
          assert.deepStrictEqual(yield* caughtUp, []);
        }),
      ),
  );

  it.effect(
    "R46: a workflow Trigger that becomes another type, or goes, has no file; one that changes has a new one",
    () =>
      servingWorkflows(() =>
        Effect.gen(function* () {
          yield* onBoard(trigger({ on: newPullRequest }));
          const first = yield* filesWhen((files) => files.size > 0);

          yield* update({ on: { type: "workflow", event: "issues", labels: ["bug"] } });
          yield* filesWhen((files) => files.get(workflowFile) !== first.get(workflowFile));
          yield* update({ on: webhook });
          yield* filesWhen((files) => files.size === 0);
          const webhookTask = yield* taskWhen();
          yield* update({ on: newPullRequest });
          const again = yield* filesWhen((files) => files.size > 0);
          yield* noTaskWhen();
          yield* apply([{ type: "step.remove", id: newPr }]);
          yield* filesWhen((files) => files.size === 0);

          assert.strictEqual(webhookTask.schedule.type, "webhook");
          assert.deepStrictEqual(again, first);
        }),
      ),
  );

  it.effect(
    "R38: each workflow Trigger has a file of its own, and removing one leaves the other's",
    () =>
      servingWorkflows(() =>
        Effect.gen(function* () {
          const canvas = subCanvas();
          const newIssue = BoardStepId.make("0b9f7c1e-5d3a-4c62-9a57-2f1de0c4b8a6");
          yield* onBoard(trigger({ on: newPullRequest }));
          yield* apply([
            { type: "subCanvas.add", subCanvas: canvas },
            {
              type: "step.add",
              step: trigger({
                id: newIssue,
                subCanvasId: canvas.id,
                on: { type: "workflow", event: "issues" },
              }),
            },
          ]);
          const both = yield* filesWhen((files) => files.size === 2);

          yield* apply([{ type: "subCanvas.remove", id: canvas.id }]);
          const left = yield* filesWhen((files) => files.size < 2);

          assert.sameMembers([...both.keys()], [boardTriggerWorkflowFile(newIssue), workflowFile]);
          assert.deepStrictEqual([...left], [[workflowFile, both.get(workflowFile)]]);
        }),
      ),
  );

  it.effect.each([
    ["a b", "a-b"],
    ["PR", "pr"],
    ["検査", "確認"],
  ] as const)(
    "R38: two Triggers whose ids a file name cannot tell apart have a file each, and removing one leaves the other's: %s, %s",
    ([removed, stays]) =>
      servingWorkflows(({ home }) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const onDisk = fs.readDirectory(`${home}/workflows`);
          const add = (id: string): BoardOperation => ({
            type: "step.add",
            step: trigger({ id: BoardStepId.make(id), on: newPullRequest }),
          });
          yield* apply([add(removed), add(stays)]);
          const both = yield* folderWhen(({ files }) => files.length === 2);
          const names = yield* onDisk;

          yield* apply([{ type: "step.remove", id: BoardStepId.make(removed) }]);
          const left = yield* folderWhen(({ files }) => files.length < 2);

          // macOS and Windows take names that differ only in case for one file.
          assert.strictEqual(new Set(names.map((name) => name.toLowerCase())).size, 2);
          assert.deepStrictEqual(
            both.files.map(({ workflows, problems }) => [workflows.length, problems]),
            [
              [1, []],
              [1, []],
            ],
          );
          assert.deepStrictEqual(
            left.files,
            both.files.filter(({ source }) => source.includes(`id: ${JSON.stringify(stays)}`)),
          );
          assert.deepStrictEqual(
            yield* onDisk,
            left.files.map((file) => file.name),
          );
          assert.lengthOf(left.files, 1);
        }),
      ),
  );

  it.effect(
    "R36, R46: moving or renaming a workflow Trigger leaves its file alone, and while it is paused it has none",
    () =>
      servingWorkflows(({ drafts }) =>
        Effect.gen(function* () {
          yield* onBoard(trigger({ on: newPullRequest }));
          const first = yield* filesWhen((files) => files.size > 0);

          yield* update({ x: 400, y: 20 });
          yield* update({ name: "Pull request opened" });
          const moved = yield* filesCaughtUp;
          const saved = (yield* Queue.clear(drafts)).filter(isDraftOf(workflowFile));
          yield* update({ paused: true });
          yield* filesWhen((files) => files.size === 0);
          yield* update({ paused: false });
          const again = yield* filesWhen((files) => files.size > 0);

          assert.lengthOf(saved, 1);
          assert.deepStrictEqual(moved, first);
          assert.deepStrictEqual(again, first);
        }),
      ),
  );

  it.effect(
    "R46: only a file the Board wrote is the Board's: that of a Trigger that is gone goes, and every file of a person stays",
    () => {
      const written = (id: BoardStepId) =>
        boardTriggerWorkflowSource(
          { id, on: newPullRequest, project },
          { apply: ["t3"], workflowsDir: "" },
        );
      const gone = BoardStepId.make("gone");
      const mine = BoardStepId.make("mine");
      const copy = BoardStepId.make("copy");
      const own = {
        "release.ts": ownWorkflow("release"),
        // R47: what a person saved for a custom Trigger.
        [boardTriggerOwnWorkflowFile(gone)]: ownWorkflow(boardTriggerOwnWorkflowName(gone)),
        [boardTriggerWorkflowFile(mine)]: ownWorkflow(boardTriggerWorkflowName(mine)),
        [boardTriggerWorkflowFile(copy)]: written(BoardStepId.make("copied")),
      };
      return servingWorkflows(
        () =>
          Effect.gen(function* () {
            yield* filesWhen((files) => !files.has(boardTriggerWorkflowFile(gone)));

            assert.deepStrictEqual(Object.fromEntries(yield* filesCaughtUp), own);
          }),
        { files: { ...own, [boardTriggerWorkflowFile(gone)]: written(gone) } },
      );
    },
  );

  const edited = "// Changed by a person.\n";
  it.effect.each([
    { how: "changed in T3 Code", inT3Code: true, addition: edited },
    { how: "deleted in T3 Code", inT3Code: true, addition: null },
    { how: "changed on disk", inT3Code: false, addition: edited },
    { how: "deleted on disk", inT3Code: false, addition: null },
  ])(
    "R46: a Trigger's file that is $how is written again once, with no change to a Trigger",
    ({ inT3Code, addition }) =>
      servingWorkflows((t3) =>
        Effect.gen(function* () {
          const definitions = yield* WorkflowRuntime.WorkflowDefinitions;
          yield* onBoard(trigger({ on: newPullRequest }));
          const first = yield* filesWhen((files) => files.size > 0);
          const source = first.get(workflowFile) ?? assert.fail("the Trigger has no file");
          const other = addition === null ? null : `${source}${addition}`;
          yield* Queue.clear(t3.drafts);

          yield* inT3Code
            ? other === null
              ? definitions.remove(workflowFile)
              : definitions.save(workflowFile, other)
            : changeOnDisk(t3, workflowFile, other);
          // A file saved in T3 Code has a draft of its own, and the next one is the Board's.
          if (inT3Code && other !== null) yield* Queue.take(t3.drafts);
          const draft = yield* Queue.take(t3.drafts);
          const again = yield* filesCaughtUp;
          const more = (yield* Queue.clear(t3.drafts)).filter(isDraftOf(workflowFile));

          assert.isTrue(isDraftOf(workflowFile)(draft));
          assert.deepStrictEqual(again, first);
          assert.deepStrictEqual(more, []);
        }),
      ),
  );

  it.effect("R46: a Trigger's file that changed while the Board was down is written again", () =>
    whileTimePasses(
      t3Code((t3) =>
        Effect.gen(function* () {
          const first = yield* withBoard(
            t3,
            Effect.andThen(
              onBoard(trigger({ on: newPullRequest })),
              filesWhen((files) => files.size > 0),
            ),
          );
          const changed = `${first.get(workflowFile)}${edited}`;
          yield* changeOnDisk(t3, workflowFile, changed);
          const left = yield* filesWhen((files) => files.size > 0);

          const started = yield* withBoard(t3, filesCaughtUp);

          assert.strictEqual(left.get(workflowFile), changed);
          assert.deepStrictEqual(started, first);
        }),
      ),
    ),
  );

  it.effect(
    "R46: a file a person saved under the very name of a Trigger's is never changed or removed, and the Trigger has its own once it is gone",
    () => {
      const own = { [workflowFile]: ownWorkflow("release") };
      return servingWorkflows(
        () =>
          Effect.gen(function* () {
            const definitions = yield* WorkflowRuntime.WorkflowDefinitions;
            const left: Array<Record<string, string>> = [];
            for (const change of [
              onBoard(trigger({ on: newPullRequest })),
              update({ on: { type: "workflow", event: "issues" } }),
              update({ paused: true }),
              update({ paused: false }),
            ]) {
              yield* change;
              left.push(Object.fromEntries(yield* filesCaughtUp));
            }

            const { changed } = yield* definitions.remove(workflowFile);
            const files = yield* filesWhen((held) => held.has(workflowFile));

            assert.deepStrictEqual(left, [own, own, own, own]);
            assert.isTrue(changed);
            assert.isTrue(boardWroteWorkflowFile(workflowFile, files.get(workflowFile) ?? ""));
          }),
        { files: own },
      );
    },
  );

  // A person's file that defines the workflow of the Trigger's, so T3 Code refuses the Trigger's.
  const clash = "release.ts";
  const clashing = { [clash]: ownWorkflow(workflowName) };

  it.effect(
    "R46: a file T3 Code refused is saved once the file it clashed with defines another workflow",
    () =>
      servingWorkflows(
        ({ drafts }) =>
          Effect.gen(function* () {
            const definitions = yield* WorkflowRuntime.WorkflowDefinitions;
            yield* onBoard(trigger({ on: newPullRequest }));
            const draft = yield* Queue.take(drafts);
            // The Board tells T3 Code of one change at a time, so by then it knows of the refusal.
            yield* caughtUp;
            const refused = filesIn(yield* definitions.read);

            yield* definitions.save(clash, ownWorkflow("release"));
            const files = yield* filesWhen((held) => held.has(workflowFile));

            assert.isTrue(isDraftOf(workflowFile)(draft));
            assert.deepStrictEqual(Object.fromEntries(refused), clashing);
            assert.sameMembers([...files.keys()], [clash, workflowFile]);
            assert.strictEqual(files.get(clash), ownWorkflow("release"));
          }),
        { files: clashing },
      ),
  );

  it.effect(
    "R46: a file T3 Code refuses is not saved over and over: it is tried again once what T3 Code holds is different",
    () => {
      const alsoClashes = "released.ts";
      const held = { ...clashing, [alsoClashes]: ownWorkflow(workflowName) };
      return servingWorkflows(
        ({ drafts }) =>
          Effect.gen(function* () {
            const definitions = yield* WorkflowRuntime.WorkflowDefinitions;
            const workflows = yield* Workflows.Workflows;
            yield* caughtUp;
            yield* onBoard(trigger({ on: newPullRequest }));
            const draft = yield* Queue.take(drafts);

            // T3 Code holds one of the two files back, and so says its counts again after each draft.
            yield* workflows.counts.pipe(Stream.take(4), Stream.runDrain);
            const more = yield* Queue.clear(drafts);
            const refused = filesIn(yield* definitions.read);
            yield* definitions.remove(alsoClashes);
            yield* definitions.remove(clash);
            const taken = yield* filesWhen((files) => files.has(workflowFile));

            assert.isTrue(isDraftOf(workflowFile)(draft));
            assert.deepStrictEqual(more, []);
            assert.deepStrictEqual(Object.fromEntries(refused), held);
            assert.deepStrictEqual([...taken.keys()], [workflowFile]);
          }),
        { files: held },
      );
    },
  );

  it.effect(
    "R46: a workflow Trigger has its file also while T3 Code cannot read its scheduled tasks",
    () =>
      servingWorkflows(() =>
        Effect.gen(function* () {
          const nightly = BoardStepId.make("nightly");
          yield* apply([{ type: "step.add", step: trigger({ id: nightly, on: schedule }) }]);
          yield* taskWhen(undefined, nightly);
          yield* Effect.asVoid(breakTaskList);

          yield* apply([{ type: "step.add", step: trigger({ on: newPullRequest }) }]);
          const files = yield* filesWhen((held) => held.size > 0);

          assert.deepStrictEqual([...files.keys()], [workflowFile]);
        }),
      ),
  );

  it.effect(
    "R46: what changes while Workflows is off reaches T3 Code once the owner turns it on",
    () =>
      servingWorkflows(
        ({ home }) =>
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            const onDisk = fs.readDirectory(`${home}/workflows`);
            yield* onBoard(trigger({ on: newPullRequest }));
            yield* caughtUp;
            const before = yield* onDisk;

            yield* turnWorkflows(true);
            yield* filesWhen((files) => files.size > 0);
            const added = yield* onDisk;
            yield* turnWorkflows(false);
            yield* apply([{ type: "step.remove", id: newPr }]);
            yield* caughtUp;
            const left = yield* onDisk;
            yield* turnWorkflows(true);
            yield* filesWhen((files) => files.size === 0);

            assert.deepStrictEqual(before, []);
            assert.deepStrictEqual(added, [workflowFile]);
            assert.deepStrictEqual(left, [workflowFile]);
            assert.deepStrictEqual(yield* onDisk, []);
          }),
        { workflows: false },
      ),
  );

  it.effect(
    "R39: the file of a removed Trigger stays while a run of it has not ended, and then goes",
    () =>
      servingWorkflows(() =>
        Effect.gen(function* () {
          const workflows = yield* Workflows.Workflows;
          yield* onBoard(trigger({ on: newPullRequest }));
          yield* filesWhen((files) => files.size > 0);
          // There is no `t3` at this home, so the run cannot do its step, and waits to be resumed.
          const { runId } = yield* workflows.start(workflowName, pullRequest(7), {
            idempotencyKey: "a",
          });
          yield* workflows.waitFor(runId, (run) => run.status === "paused");

          yield* apply([{ type: "step.remove", id: newPr }]);
          const held = yield* filesCaughtUp;
          yield* workflows.cancel(runId);
          yield* filesWhen((files) => files.size === 0);

          assert.deepStrictEqual([...held.keys()], [workflowFile]);
        }),
      ),
  );
});

describe("The file a person saves for a custom Trigger", () => {
  it.effect.each(["new-pr", `"; process.exit(1); // ' \` \${process.exit(1)} \\`, "../../outside"])(
    "R47: T3 Code takes the file as the Board gives it, whatever the Trigger's id is, and the Board leaves it: %j",
    (text) =>
      servingWorkflows(() =>
        Effect.gen(function* () {
          const boards = yield* BoardService.BoardService;
          const definitions = yield* WorkflowRuntime.WorkflowDefinitions;
          const id = BoardStepId.make(text);
          const file = boardTriggerOwnWorkflowFile(id);
          const source = boardTriggerOwnWorkflowSource(id, yield* boards.commandLine);
          yield* onBoard(trigger({ id, on: custom }));

          const taken = yield* definitions.save(file, source);
          yield* filesCaughtUp;
          const { files } = yield* definitions.read;

          assert.deepStrictEqual(taken, { changed: true, problems: [] });
          assert.deepStrictEqual(files, [
            {
              name: file,
              source,
              workflows: [`${boardTriggerOwnWorkflowName(id)}@1`],
              problems: [],
            },
          ]);
        }),
      ),
  );
});

describe("What the file of a workflow Trigger does", () => {
  const t3Answer = '{"applied":[true],"revision":1}\n';
  // Stands in for the `t3` program, whose own server is not running: it notes what it was asked.
  const t3Program = `import { appendFileSync } from "node:fs";
appendFileSync(new URL("./asked.jsonl", import.meta.url), JSON.stringify(process.argv.slice(2)) + "\\n");
process.stdout.write(${JSON.stringify(t3Answer)});
`;
  const askedOf = Effect.fn(function* (t3: T3Code) {
    const fs = yield* FileSystem.FileSystem;
    const lines = (yield* fs.readFileString(`${t3.home}/asked.jsonl`)).trimEnd().split("\n");
    return yield* Effect.forEach(lines, (asked) => decodeWords(asked));
  });
  const ended = (count: number) =>
    Effect.gen(function* () {
      const workflows = yield* Workflows.Workflows;
      yield* firstWhere(workflows.counts, ({ total }) => total >= count);
      yield* Effect.forEach(yield* workflows.list(), ({ runId }) =>
        workflows.waitFor(runId, (run) => run.status === "completed"),
      );
    });

  it.effect(
    "R36, R41, R46: a new pull request of the Trigger's project that matches starts its steps, with itself as the event, and its run in T3 Code says what the Board answered",
    () =>
      servingWorkflows((t3) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const workflows = yield* Workflows.Workflows;
          const events = yield* BoardTriggerEvents.BoardTriggerEvents;
          const { pullRequests } = t3.trackers;
          yield* fs.writeFileString(entryOf(t3), t3Program);
          pullRequests.push(pullRequest(1, { title: "Billing, open before the Trigger" }));
          yield* onBoard(trigger({ on: { ...newPullRequest, query: "billing" } }));
          yield* filesWhen((files) => files.size > 0);
          yield* workflows.sweep;

          const first = DateTime.formatIso(yield* DateTime.now);
          pullRequests.push(
            pullRequest(2, { createdAt: first, updatedAt: first, title: "Docs" }),
            pullRequest(3, { createdAt: first, updatedAt: first, projectId: otherProject }),
            pullRequest(7, { createdAt: first, updatedAt: first }),
          );
          yield* ended(1);
          const second = DateTime.formatIso(yield* DateTime.now);
          pullRequests.push(pullRequest(8, { createdAt: second, updatedAt: second }));
          yield* ended(2);

          const asked = yield* askedOf(t3);
          const started = yield* Effect.forEach(
            asked,
            Effect.fnUntraced(function* (words) {
              // What `t3 board apply` does with the words it is given.
              yield* apply(yield* decodeOperations(words.at(-1)));
              const board = yield* readBoard;
              const event = yield* events.read(board.boxes[0]?.run?.id ?? "");
              const { number } = yield* decodeNumbered(event?.bodyText);
              return { words: words.slice(0, -1), boxes: startedBoxes(board), number };
            }),
          );
          const words = ["board", "apply", "--base-dir", t3.home];
          assert.deepStrictEqual(started, [
            { words, boxes: [review], number: 7 },
            { words, boxes: [review], number: 8 },
          ]);
          const answers = yield* Effect.forEach(yield* workflows.list(), ({ runId }) =>
            Effect.map(workflows.get(runId), ({ steps }) =>
              steps.map(({ name, result }) => ({ name, result })),
            ),
          );
          const fire = { name: "fire", result: t3Answer };
          assert.deepStrictEqual(answers, [[fire], [fire]]);
        }),
      ),
  );

  it.effect.each([
    `"; process.exit(1); // ' \` \${process.exit(1)} \\`,
    "*/ process.exit(1); /*\nprocess.exit(1)",
    "../../outside/../name",
  ])("R46: a Trigger's id, project, labels and words are only ever text in its file: %j", (text) =>
    servingWorkflows((t3) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const workflows = yield* Workflows.Workflows;
        const id = BoardStepId.make(text);
        const projectId = ProjectId.make(text);
        yield* fs.writeFileString(entryOf(t3), t3Program);
        yield* onBoard(
          trigger({
            id,
            location: projectId,
            on: { type: "workflow", event: "issues", labels: [text], query: text },
          }),
        );
        const files = yield* filesWhen((held) => held.size > 0);
        yield* workflows.sweep;

        const opened = { createdAt: DateTime.formatIso(yield* DateTime.now), projectId };
        t3.trackers.issues.push(
          issue("1", { ...opened, title: text }),
          issue("2", { ...opened, labels: [{ name: text, color: null }] }),
          issue("3", { ...opened, title: text, labels: [{ name: text, color: null }] }),
        );
        yield* ended(1);

        const asked = yield* askedOf(t3);
        const [fire] = yield* decodeOperations(asked[0]?.at(-1));
        assert.lengthOf(asked, 1);
        assert.strictEqual(fire?.type, "trigger.fire");
        assert.deepInclude(fire, { id });
        assert.include(JSON.stringify(fire), '"key":"3"');
        const written = yield* fs.readDirectory(t3.home, { recursive: true });
        assert.deepStrictEqual(
          written.filter((file) => file.endsWith(".ts")),
          [...files.keys()].map((file) => `workflows/${file}`),
        );
      }),
    ),
  );
});
