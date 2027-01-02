import type { ScheduledTaskId } from "@t3tools/contracts/baseSchemas";
import type { Board, BoardStepId } from "@t3tools/contracts/board";
import type { ScheduledTask, ScheduledTaskUpsertInput } from "@t3tools/contracts/scheduledTask";
import type { WorkflowCounts, WorkflowDefinitionChangeResult } from "@t3tools/contracts/workflow";
import { boardTriggerOfTask, boardTriggerTaskId } from "@t3tools/shared/board";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as WorkflowRuntime from "../workflows/WorkflowRuntime.ts";
import * as Workflows from "../workflows/Workflows.ts";
import { triggerEventOfRequest, triggerRunId } from "./BoardFlow.logic.ts";
import * as BoardService from "./BoardService.ts";
import * as BoardTriggerRuns from "./BoardTriggerRuns.ts";
import {
  changesTriggerTasks,
  hasTaskTriggers,
  refusesTriggerTask,
  takenTriggerTask,
  type TakenTriggerTask,
  triggerTaskInput,
  triggerTaskIsStale,
  triggerTaskKey,
  triggerTaskRunKey,
  triggerTaskRuntimeMode,
  triggerWorkflowFile,
  type TriggerWorkflowFileChange,
  triggerWorkflowFileChangeKey,
  triggerWorkflowFileChanges,
  watchedTriggers,
  whyTriggerStartsNothing,
  workflowFileProblems,
  workflowsStateKey,
} from "./BoardTriggers.logic.ts";

const LEFT_TO_ITS_WRITER: WorkflowDefinitionChangeResult = {
  changed: false,
  problems: [{ message: "The Board did not write the file that has this name, so it is left." }],
};

const make = Effect.gen(function* () {
  const boards = yield* BoardService.BoardService;
  const tasks = yield* ScheduledTaskService.ScheduledTaskService;
  const settings = yield* ServerSettings.ServerSettingsService;
  const workflows = yield* Workflows.Workflows;
  const definitions = yield* WorkflowRuntime.WorkflowDefinitions;
  const runs = yield* BoardTriggerRuns.BoardTriggerRuns;
  const policy = yield* ManagedPolicy.ManagedPolicy;
  const runtimeMode = triggerTaskRuntimeMode(policy.summary);

  const takenTasks = new Map<ScheduledTaskId, TakenTriggerTask>();
  const folder: { counts: WorkflowCounts | null; compared: boolean } = {
    counts: null,
    compared: true,
  };
  const refusedFiles = new Map<string, string>();
  const loggedProblems = new Map<string, string>();
  // One change at a time, so an older one never writes a task or a file last.
  const syncing = yield* Semaphore.make(1);

  // The task T3 Code still holds would go on starting the Trigger as it was, so it is switched off.
  const keepRefused = Effect.fn("BoardTriggers.keepRefused")(
    function* (trigger: BoardStepId, wanted: string, stored: ScheduledTask | undefined) {
      const id = boardTriggerTaskId(trigger);
      const held =
        stored?.enabled === true ? (yield* tasks.setEnabled({ id, enabled: false })).task : stored;
      takenTasks.set(id, { wanted, stored: held === undefined ? null : triggerTaskKey(held) });
    },
    (effect, trigger) =>
      effect.pipe(
        Effect.catch((error) =>
          Effect.logWarning("T3 Code did not switch off the older task of a Trigger", {
            trigger,
            error,
          }),
        ),
      ),
  );

  // Not cut short by a newer change, or T3 Code could hold a task the Board does not know it took.
  const writeTask = Effect.fn("BoardTriggers.writeTask")(function* (
    trigger: BoardStepId,
    input: ScheduledTaskUpsertInput,
    stored: ScheduledTask | undefined,
  ) {
    const id = boardTriggerTaskId(trigger);
    const written = yield* Effect.result(tasks.upsert(input));
    if (written._tag === "Failure") {
      const error = written.failure;
      yield* Effect.logWarning("T3 Code did not take the task of a Trigger", { trigger, error });
      if (refusesTriggerTask(error)) yield* keepRefused(trigger, triggerTaskKey(input), stored);
      return;
    }
    const taken = takenTriggerTask(input, written.success.task);
    if (taken === null) takenTasks.delete(id);
    else takenTasks.set(id, taken);
  }, Effect.uninterruptible);

  const syncTasks = Effect.fn("BoardTriggers.syncTasks")(function* (board: Board) {
    const { textGenerationModelSelection } = yield* settings.getSettings;
    const { tasks: stored } = yield* tasks.list();
    const held = new Map(stored.map((task) => [task.id, task]));
    const wanted = new Set<ScheduledTaskId>();
    for (const trigger of watchedTriggers(board)) {
      const id = boardTriggerTaskId(trigger.id);
      const current = held.get(id);
      const input = triggerTaskInput(trigger, textGenerationModelSelection, current, runtimeMode);
      if (input === null) continue;
      wanted.add(id);
      if (triggerTaskIsStale(takenTasks.get(id), triggerTaskKey(input), current)) {
        yield* writeTask(trigger.id, input, current);
      }
    }
    for (const { id } of stored) {
      if (boardTriggerOfTask(id) === null || wanted.has(id)) continue;
      yield* tasks.delete({ id }).pipe(
        Effect.catch((error) =>
          Effect.logWarning("T3 Code did not remove the task of a Trigger", { task: id, error }),
        ),
        Effect.uninterruptible,
      );
    }
    for (const id of takenTasks.keys()) {
      if (!wanted.has(id)) takenTasks.delete(id);
    }
  });

  const logProblems = Effect.fn("BoardTriggers.logProblems")(function* (
    change: TriggerWorkflowFileChange,
    result: WorkflowDefinitionChangeResult,
  ) {
    const { file } = change;
    const why = workflowFileProblems(file, result)
      .map((problem) => problem.message)
      .join(" ");
    if (why === "") {
      loggedProblems.delete(file);
      return;
    }
    if (loggedProblems.get(file) === why) return;
    loggedProblems.set(file, why);
    yield* Effect.logWarning(
      result.changed
        ? "T3 Code does not run the workflow file of a Trigger yet"
        : "The workflow file of a Trigger was not changed",
      { ...("trigger" in change ? { trigger: change.trigger } : {}), file, why },
    );
  });

  const changeWorkflowFile = Effect.fn("BoardTriggers.changeWorkflowFile")(function* (
    change: TriggerWorkflowFileChange,
    asked: string,
  ) {
    const result =
      change.type === "save"
        ? yield* definitions.save(change.file, change.source)
        : change.type === "remove"
          ? yield* definitions.remove(change.file)
          : LEFT_TO_ITS_WRITER;
    if (result.changed) refusedFiles.delete(change.file);
    else refusedFiles.set(change.file, asked);
    yield* logProblems(change, result);
  }, Effect.uninterruptible);

  const syncWorkflows = Effect.fn("BoardTriggers.syncWorkflows")(function* (board: Board) {
    // While Workflows is off T3 Code reads no file and takes none (../workflows/WorkflowRuntime.ts).
    const workflowsOn = yield* settings.getSettings.pipe(
      Effect.map(({ workflowsEnabled }) => workflowsEnabled),
      Effect.orElseSucceed(() => false),
    );
    if (!workflowsOn) {
      folder.compared = true;
      return;
    }
    const commandLine = yield* boards.commandLine;
    const wanted = watchedTriggers(board).flatMap(
      (trigger) => triggerWorkflowFile(trigger, commandLine) ?? [],
    );
    const stored = yield* definitions.read;
    // What a refusal below is made against: read before it, so a later fix is never taken for it.
    const state = workflowsStateKey(folder.counts, stored);
    const changes = triggerWorkflowFileChanges(wanted, stored.files);
    for (const change of changes) {
      const asked = triggerWorkflowFileChangeKey(change, state);
      if (refusedFiles.get(change.file) !== asked) yield* changeWorkflowFile(change, asked);
    }
    const changed = new Set(changes.map(({ file }) => file));
    const followed = new Set([...wanted.map(({ file }) => file), ...changed]);
    for (const file of refusedFiles.keys()) {
      if (!changed.has(file)) refusedFiles.delete(file);
    }
    for (const file of loggedProblems.keys()) {
      if (!followed.has(file)) loggedProblems.delete(file);
    }
    folder.compared = followed.size > 0;
  });

  // T3 Code shows the reason as the task's last error (../scheduledTasks/ScheduledTaskService.ts).
  const failIfNothingStarts = Effect.fn("BoardTriggers.failIfNothingStarts")(function* (
    id: BoardStepId,
    run: BoardTriggerRuns.BoardTriggerTaskRun,
  ) {
    const reason = whyTriggerStartsNothing(yield* boards.read, id, run);
    if (reason !== null) {
      return yield* new BoardTriggerRuns.BoardTriggerNotStartedError({ reason });
    }
  });

  yield* runs.serve(
    Effect.fn("BoardTriggers.start")(function* (
      id: BoardStepId,
      run: BoardTriggerRuns.BoardTriggerTaskRun,
    ) {
      yield* failIfNothingStarts(id, run);
      const { applied } = yield* boards.fireTrigger({
        id,
        runId: triggerRunId(triggerTaskRunKey(run)),
        byHand: run.byHand,
        event: run.request === null ? null : triggerEventOfRequest(run.request),
      });
      // The Trigger can change in between. A run T3 Code sends again starts nothing and is no failure.
      if (!applied.every(Boolean)) yield* failIfNothingStarts(id, run);
    }),
  );

  // A change that T3 Code could not be told of is logged, and the next change is still acted on.
  const inTurn = Effect.fn("BoardTriggers.inTurn")(
    function* <E>(sync: (board: Board) => Effect.Effect<void, E>) {
      yield* syncing.withPermits(1)(Effect.flatMap(boards.read, sync));
    },
    (effect) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("The Board could not tell T3 Code of a change to its Triggers", {
            cause,
          }),
        ),
      ),
  );

  const triggerChanges = boards
    .subscribe()
    .pipe(
      Stream.filter(
        (item) => item.type === "snapshot" || item.operations.some(changesTriggerTasks),
      ),
    );

  const boardIsUnread = Effect.catchCause((cause: Cause.Cause<unknown>) =>
    Effect.logError("The Board could not be read, so T3 Code is not told of its Triggers", {
      cause,
    }),
  );

  // Only the signal to look: a turn can wait for another, and reads what T3 Code holds by then.
  const taskChanges = Effect.fn("BoardTriggers.taskChanges")(function* () {
    return hasTaskTriggers(yield* boards.read)
      ? Stream.as(tasks.subscribeList(), undefined)
      : Stream.succeed(undefined);
  });

  // The Board is where a Trigger is changed: a task edited or deleted in T3 Code is written again.
  yield* forkParked(
    triggerChanges.pipe(
      Stream.switchMap(() =>
        Stream.unwrap(taskChanges()).pipe(
          Stream.mapEffect(() => inTurn(syncTasks)),
          Stream.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause)
              ? Stream.empty
              : Stream.fromEffectDrain(
                  Effect.logWarning(
                    "The Board does not follow T3 Code's scheduled tasks until a Trigger changes",
                    Cause.pretty(cause),
                  ),
                ),
          ),
        ),
      ),
      Stream.runDrain,
      boardIsUnread,
    ),
  );

  yield* forkParked(
    triggerChanges.pipe(
      Stream.runForEach(() => inTurn(syncWorkflows)),
      boardIsUnread,
    ),
  );

  // T3 Code counts again each time a file of its workflows folder changed, or can now be taken
  // (../workflows/WorkflowRuntime.ts). A file edited or deleted there is written again too.
  yield* forkParked(
    Stream.runForEach(workflows.counts, (counts) => {
      folder.counts = counts;
      return folder.compared ? inTurn(syncWorkflows) : Effect.void;
    }),
  );
});

/**
 * R36, R40, R46: keeps T3 Code watching for what each Trigger waits for, as long as the server
 * runs: a scheduled task for a `webhook` or a `schedule`, a workflow file for a `workflow`. What a
 * person wrote starts a `custom` one (R47). Give the scheduler the same `BoardTriggerRuns` layer.
 */
export const layer = Layer.effectDiscard(make);
