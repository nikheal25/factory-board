import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  type Board,
  type BoardBox,
  BoardBoxId,
  type BoardHook,
  BoardLineId,
  type BoardOperation,
  BoardStepId,
} from "@t3tools/contracts/board";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { boardHookTaskId } from "@t3tools/shared/board";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import {
  makeScheduledTaskServiceLayer,
  makeStubLaunchResult,
} from "../../testkit/ScheduledTaskHarness.ts";
import * as ServerConfig from "../config.ts";
import type * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as BoardChatReader from "./BoardChatReader.ts";
import * as BoardHookEvents from "./BoardHookEvents.ts";
import * as BoardHookRuns from "./BoardHookRuns.ts";
import * as BoardHooks from "./BoardHooks.ts";
import * as BoardService from "./BoardService.ts";

const project = ProjectId.make("project-1");
const newPr = BoardStepId.make("new-pr");
const review = BoardBoxId.make("review");

// The Board and its Hooks beside T3 Code's real scheduler over its own database. Only starting a
// chat is stood in for, and every chat the scheduler asks for is in `launches`.
const serving = <A, E>(
  body: (
    launches: Queue.Queue<ThreadLaunchService.ThreadLaunchInput>,
  ) => Effect.Effect<
    A,
    E,
    | BoardService.BoardService
    | BoardHookEvents.BoardHookEvents
    | ScheduledTaskService.ScheduledTaskService
  >,
) =>
  Effect.gen(function* () {
    const launches = yield* Queue.unbounded<ThreadLaunchService.ThreadLaunchInput>();
    const layerScheduler = makeScheduledTaskServiceLayer({
      decorateLaunch: (real) => ({
        ...real,
        isNonGitProject: () => Effect.succeed(false),
        launch: (input) =>
          Queue.offer(launches, input).pipe(
            Effect.as(makeStubLaunchResult(ThreadId.make("thread-1"), input, false)),
          ),
      }),
    });
    const layer = BoardHooks.layer.pipe(
      Layer.provideMerge(BoardService.layer),
      Layer.provideMerge(BoardHookEvents.layer),
      // The Board's own reader of chats, over the thread store the scheduler is given.
      Layer.provide(BoardChatReader.layer),
      Layer.provide(ServerSettings.layerTest()),
      Layer.provide(
        ServerConfig.layerTest(process.cwd(), { prefix: "t3-board-hooks-test-" }).pipe(
          Layer.provideMerge(NodeServices.layer),
        ),
      ),
      Layer.provideMerge(layerScheduler),
      // The one hand-over, for the scheduler and for the Board, as the server gives it.
      Layer.provide(BoardHookRuns.layer),
    );
    return yield* body(launches).pipe(Effect.provide(Layer.fresh(layer)));
  });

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

// T3 Code's task of the Hook once `done` holds for it: as T3 Code lists it now, then after each
// change of its tasks. Undefined stands for no task.
const taskWhen = (done: (task: ScheduledTask | undefined) => boolean) =>
  Effect.gen(function* () {
    const tasks = yield* ScheduledTaskService.ScheduledTaskService;
    const found = yield* tasks.subscribeList().pipe(
      Stream.map((list) => list.tasks.find((task) => task.id === boardHookTaskId(newPr))),
      Stream.filter(done),
      Stream.take(1),
      Stream.runCollect,
    );
    return found[0];
  });

const hook = (overrides: Partial<BoardHook> = {}): BoardHook => ({
  kind: "hook",
  id: newPr,
  x: 0,
  y: 0,
  subCanvasId: null,
  name: "New pull request",
  trigger: {
    type: "webhook",
    filters: [{ path: "headers.x-github-event", op: "equals", value: "pull_request" }],
  },
  location: project,
  paused: false,
  ...overrides,
});

const box: BoardBox = {
  id: review,
  x: 0,
  y: 0,
  prompt: "Review pull request ${hook.body.pull_request.number} in brief.",
  location: project,
  model: null,
  threadId: null,
  subCanvasId: null,
};

const onBoard = (step: BoardHook) =>
  apply([
    { type: "box.add", box },
    { type: "step.add", step },
    { type: "line.add", line: { id: BoardLineId.make("l1"), from: newPr, to: review } },
  ]);

const body = JSON.stringify({ action: "opened", pull_request: { number: 7 } });
const requestFor = (
  task: ScheduledTask,
  event: string,
): ScheduledTaskService.WebhookTriggerRequest => ({
  hookId: task.id,
  token: task.webhook?.path.split("/").at(-1) ?? "",
  method: "POST",
  path: `/api/hooks/${task.id}`,
  query: "",
  headers: { "content-type": "application/json", "x-github-event": event },
  body: new TextEncoder().encode(body),
  bodyText: body,
});

describe("Hooks and T3 Code's scheduler", () => {
  it.effect(
    "R36, R40: a request T3 Code takes for a Hook starts the Hook's steps, and no chat in between",
    () =>
      serving((launches) =>
        Effect.gen(function* () {
          const tasks = yield* ScheduledTaskService.ScheduledTaskService;
          const events = yield* BoardHookEvents.BoardHookEvents;
          yield* onBoard(hook());
          const task = yield* taskWhen((found) => found !== undefined);
          assert.isDefined(task);
          assert.strictEqual(task.title, "New pull request");
          assert.strictEqual(task.schedule.type, "webhook");

          const taken = yield* tasks.triggerWebhook(requestFor(task, "pull_request"));
          const board = yield* boardWhen((current) => current.deliveries.length > 0);

          assert.strictEqual(taken._tag, "accepted");
          assert.deepStrictEqual(
            board.deliveries.map((delivery) => delivery.to),
            [review],
          );
          // The task's own chat was never asked for: the Hook started the Box.
          assert.strictEqual(yield* Queue.size(launches), 0);
          // R41: the event is kept for the run, as the request T3 Code took.
          const run = board.boxes[0]?.run;
          assert.isDefined(run);
          const event = yield* events.read(run.id);
          assert.strictEqual(event?.bodyText, body);
          assert.strictEqual(event?.headers["x-github-event"], "pull_request");
          // T3 Code records the run as one of the task, as it does for any task.
          const ran = yield* taskWhen((found) => found?.runCount === 1);
          assert.strictEqual(ran?.lastRunStatus, "succeeded");
        }),
      ),
  );

  it.effect("R36: an event that does not match what the Hook waits for starts nothing", () =>
    serving((launches) =>
      Effect.gen(function* () {
        const tasks = yield* ScheduledTaskService.ScheduledTaskService;
        const boards = yield* BoardService.BoardService;
        yield* onBoard(hook());
        const task = yield* taskWhen((found) => found !== undefined);
        assert.isDefined(task);
        const before = yield* boards.read;

        const refused = yield* tasks.triggerWebhook(requestFor(task, "issues"));

        // T3 Code answers the sender as for any request it took, and logs it as filtered.
        assert.deepInclude(refused, { _tag: "accepted", outcome: "filtered" });
        assert.strictEqual(yield* boards.read, before);
        assert.strictEqual(yield* Queue.size(launches), 0);
      }),
    ),
  );

  it.effect("R36, R38: pausing a Hook turns its task off, and the Hook then starts nothing", () =>
    serving(() =>
      Effect.gen(function* () {
        const tasks = yield* ScheduledTaskService.ScheduledTaskService;
        const boards = yield* BoardService.BoardService;
        yield* onBoard(hook());
        const task = yield* taskWhen((found) => found !== undefined);
        assert.isDefined(task);

        yield* apply([{ type: "step.update", id: newPr, paused: true }]);
        const paused = yield* taskWhen((found) => found?.enabled === false);
        const before = yield* boards.read;
        const refused = yield* tasks.triggerWebhook(requestFor(task, "pull_request"));

        assert.strictEqual(paused?.webhook?.path, task.webhook?.path);
        assert.strictEqual(refused._tag, "disabled");
        assert.strictEqual(yield* boards.read, before);
      }),
    ),
  );

  it.effect(
    "R39: removing a Hook, or making it one people start themselves, removes its task",
    () =>
      serving(() =>
        Effect.gen(function* () {
          yield* onBoard(hook());
          yield* taskWhen((found) => found !== undefined);

          yield* apply([{ type: "step.update", id: newPr, trigger: { type: "command" } }]);
          assert.isUndefined(yield* taskWhen((found) => found === undefined));

          yield* apply([{ type: "step.update", id: newPr, trigger: hook().trigger }]);
          yield* taskWhen((found) => found !== undefined);
          yield* apply([{ type: "step.remove", id: newPr }]);
          assert.isUndefined(yield* taskWhen((found) => found === undefined));
        }),
      ),
  );

  it.effect("R36: T3 Code's Run now on a Hook's task runs the Hook, also while it is paused", () =>
    serving((launches) =>
      Effect.gen(function* () {
        const tasks = yield* ScheduledTaskService.ScheduledTaskService;
        yield* onBoard(hook({ paused: true, trigger: { type: "interval", everyMs: 600_000 } }));
        const task = yield* taskWhen((found) => found !== undefined);
        assert.isDefined(task);

        yield* tasks.runNow({ id: task.id });
        const board = yield* boardWhen((current) => current.deliveries.length > 0);

        assert.deepStrictEqual(
          board.deliveries.map((delivery) => delivery.to),
          [review],
        );
        assert.strictEqual(yield* Queue.size(launches), 0);
      }),
    ),
  );
});
