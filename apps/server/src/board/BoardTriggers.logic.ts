import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type {
  Board,
  BoardCommandLine,
  BoardOperation,
  BoardStepId,
  BoardTrigger,
  BoardTriggerOn,
} from "@t3tools/contracts/board";
import type { ManagedPolicySummary } from "@t3tools/contracts/managedPolicy";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type {
  ScheduledTask,
  ScheduledTaskError,
  ScheduledTaskUpsertInput,
} from "@t3tools/contracts/scheduledTask";
import type {
  WorkflowCounts,
  WorkflowDefinitionChangeResult,
  WorkflowDefinitionFile,
  WorkflowDefinitionFiles,
  WorkflowDefinitionProblem,
} from "@t3tools/contracts/workflow";
import {
  boardStep,
  boardTriggerHasTask,
  boardTriggerIsWatched,
  boardTriggerTaskId,
  boardTriggerWorkflowFile,
  boardTriggerWorkflowSource,
  boardWroteWorkflowFile,
  isBoardTrigger,
} from "@t3tools/shared/board";
import * as DateTime from "effect/DateTime";

import type { BoardTriggerTaskRun } from "./BoardTriggerRuns.ts";

/** A Trigger that T3 Code watches for (`boardTriggerIsWatched`): it has the project T3 Code needs. */
export type WatchedBoardTrigger = BoardTrigger & { readonly location: ProjectId };

/** R46: the Triggers of the Board that T3 Code watches for. A `custom` Trigger is never one (R47). */
export function watchedTriggers(board: Pick<Board, "steps">): ReadonlyArray<WatchedBoardTrigger> {
  return board.steps.filter(isBoardTrigger).filter(boardTriggerIsWatched);
}

/**
 * R1: whether T3 Code holds a scheduled task for a Trigger of the Board. Its list of tasks is
 * followed only while it does, because T3 Code reads every task for each change of one.
 */
export function hasTaskTriggers(board: Pick<Board, "steps">): boolean {
  return watchedTriggers(board).some(({ on }) => boardTriggerHasTask(on));
}

/**
 * The access a Trigger's task is stored with: the most this machine allows. No chat ever runs with
 * it, and T3 Code lets an agent change any task with no more access than the agent has itself
 * (`requireScheduledTaskWithinLimits` in ../mcp/OrchestratorMcpService.ts).
 */
export function triggerTaskRuntimeMode(
  policy: Pick<ManagedPolicySummary, "limits"> | undefined,
): RuntimeMode {
  return policy?.limits?.maxRuntimeMode ?? "full-access";
}

/**
 * What a Trigger's task says where T3 Code shows a task's prompt. No chat is ever sent it, because
 * the scheduler hands a run of the task to the Board (./BoardTriggerRuns.ts).
 */
export const TRIGGER_TASK_PROMPT =
  "This task belongs to a Trigger on the Factory Board. When it runs, the Trigger starts the steps its Lines lead to, and no chat is started for the task itself. Change it on the Board.";

/**
 * R1, R40: the scheduled task T3 Code watches a `webhook` or `schedule` Trigger with, or null for
 * the other types. `stored` is the task T3 Code holds now: its signature is kept, because it is set
 * in T3 Code's settings and the Board stores no secret. No chat starts, so any `modelSelection`
 * will do. `runtimeMode` is `triggerTaskRuntimeMode`.
 */
export function triggerTaskInput(
  trigger: WatchedBoardTrigger,
  modelSelection: ModelSelection,
  stored: Pick<ScheduledTask, "schedule"> | undefined,
  runtimeMode: RuntimeMode,
): ScheduledTaskUpsertInput | null {
  const { on } = trigger;
  if (!boardTriggerHasTask(on)) return null;
  return {
    id: boardTriggerTaskId(trigger.id),
    title: trigger.name,
    prompt: TRIGGER_TASK_PROMPT,
    enabled: !trigger.paused,
    // `upsert` keeps an old `dedupe`, `filters` or `gateScript` it is not given (ScheduledTaskService.ts).
    schedule:
      on.type === "webhook"
        ? {
            type: "webhook",
            signature: stored?.schedule.type === "webhook" ? stored.schedule.signature : null,
            maxDeliveryAgeMinutes: on.maxDeliveryAgeMinutes ?? null,
            dedupe: on.dedupe ?? {},
            filters: on.filters ?? [],
          }
        : on.schedule,
    projectId: trigger.location,
    threadMode: "new_thread",
    workspaceStrategy: { type: "root" },
    modelSelection,
    runtimeMode,
    interactionMode: "default",
    gateScript: on.type === "schedule" ? (on.gateScript ?? null) : null,
    createdBy: "user",
    creationSource: "server",
  };
}

type TaskOfTrigger = Pick<
  ScheduledTask | ScheduledTaskUpsertInput,
  | "title"
  | "prompt"
  | "enabled"
  | "schedule"
  | "projectId"
  | "threadMode"
  | "workspaceStrategy"
  | "runtimeMode"
  | "interactionMode"
> & { readonly gateScript?: string | null | undefined };

function waitedFor(schedule: TaskOfTrigger["schedule"]) {
  if (schedule.type !== "webhook") return schedule;
  const { signature: _signature, ...rest } = schedule;
  return rest;
}

/**
 * What of a scheduled task the Board decides, as one value to compare. Not part of it are a
 * webhook's signature, which is T3 Code's, and the model, which no Trigger uses. Compare an ask only
 * with an ask, and a held task only with a held one: T3 Code stores a task in its own form.
 */
export function triggerTaskKey(task: TaskOfTrigger): string {
  return JSON.stringify([
    task.title,
    task.prompt,
    task.enabled,
    waitedFor(task.schedule),
    task.projectId,
    task.threadMode,
    task.workspaceStrategy,
    task.runtimeMode,
    task.interactionMode,
    task.gateScript ?? null,
  ]);
}

/** What the Board last asked of T3 Code for a Trigger's task, and what T3 Code then held. */
export interface TakenTriggerTask {
  /** The `triggerTaskKey` of what the Board asked for. */
  readonly wanted: string;
  /** The `triggerTaskKey` of the task T3 Code held after it, or null when it held none. */
  readonly stored: string | null;
}

/**
 * Whether a Trigger's task must be written to T3 Code: the Board has not written it since the
 * server started, the Trigger asks for something else now, or the task T3 Code holds is not the
 * one it held then, so it was changed or deleted in T3 Code's settings.
 */
export function triggerTaskIsStale(
  taken: TakenTriggerTask | undefined,
  wanted: string,
  stored: TaskOfTrigger | undefined,
): boolean {
  return (
    taken === undefined ||
    taken.wanted !== wanted ||
    taken.stored !== (stored === undefined ? null : triggerTaskKey(stored))
  );
}

/**
 * What to remember of a task T3 Code took, or null when it must be asked for again: T3 Code keeps a
 * task on or off when that was changed during the save (`saveTaskInTx` in ScheduledTaskService.ts).
 */
export function takenTriggerTask(
  asked: TaskOfTrigger,
  stored: TaskOfTrigger,
): TakenTriggerTask | null {
  return stored.enabled === asked.enabled
    ? { wanted: triggerTaskKey(asked), stored: triggerTaskKey(stored) }
    : null;
}

/**
 * Whether T3 Code refused what was asked, such as a time that has passed, and would again. Every
 * other error has a `cause`, such as a database that could not be written (ScheduledTaskService.ts).
 */
export function refusesTriggerTask(error: Pick<ScheduledTaskError, "cause">): boolean {
  return error.cause === undefined;
}

const TRIGGER_IS_GONE = "The Trigger is no longer on the Board.";
const TRIGGER_HAS_ANOTHER_TYPE =
  "The Trigger now waits for something else, so this started nothing.";
const TRIGGER_IS_PAUSED = "The Trigger is paused.";
const TRIGGER_HAS_NO_LINE = "The Trigger has no Line, so it started nothing.";

/**
 * R36: why a run of a Trigger's task can start nothing, or null when it can. T3 Code can still hold
 * the task of the type the Trigger had before (R46). "Run now" starts a paused Trigger too.
 */
export function whyTriggerStartsNothing(
  board: Pick<Board, "boxes" | "steps" | "lines">,
  id: BoardStepId,
  run: Pick<BoardTriggerTaskRun, "request" | "byHand">,
): string | null {
  const trigger = boardStep(board, id);
  if (!isBoardTrigger(trigger)) return TRIGGER_IS_GONE;
  const startedBy: BoardTriggerOn["type"] = run.request === null ? "schedule" : "webhook";
  if (trigger.on.type !== startedBy) return TRIGGER_HAS_ANOTHER_TYPE;
  if (trigger.paused && !run.byHand) return TRIGGER_IS_PAUSED;
  return board.lines.some((line) => line.from === id) ? null : TRIGGER_HAS_NO_LINE;
}

/** The workflow file a Trigger wants: its name in T3 Code's workflows folder, and what it holds. */
export interface TriggerWorkflowFile {
  readonly trigger: BoardStepId;
  readonly file: string;
  readonly source: string;
}

/**
 * R1, R46: the workflow file T3 Code watches a `workflow` Trigger with. Null for the other types,
 * and for a paused Trigger (R36): with no file, T3 Code asks the host nothing for it.
 */
export function triggerWorkflowFile(
  trigger: WatchedBoardTrigger,
  commandLine: BoardCommandLine,
): TriggerWorkflowFile | null {
  const { on } = trigger;
  if (on.type !== "workflow" || trigger.paused) return null;
  return {
    trigger: trigger.id,
    file: boardTriggerWorkflowFile(trigger.id),
    source: boardTriggerWorkflowSource(
      { id: trigger.id, on, project: trigger.location },
      commandLine,
    ),
  };
}

/**
 * What a file of T3 Code's workflows folder needs so that it is what the Triggers want. `leave` is
 * for a file with a Trigger's name that a person saved: the Trigger goes without its own.
 */
export type TriggerWorkflowFileChange =
  | ({ readonly type: "save" } & TriggerWorkflowFile)
  | ({ readonly type: "leave" } & Pick<TriggerWorkflowFile, "trigger" | "file">)
  | ({ readonly type: "remove" } & Pick<TriggerWorkflowFile, "file">);

/**
 * R46: what differs between the files the Triggers want and those T3 Code holds now. Only a file
 * the Board wrote is the Board's to write over or to remove (`boardWroteWorkflowFile`).
 */
export function triggerWorkflowFileChanges(
  wanted: ReadonlyArray<TriggerWorkflowFile>,
  stored: ReadonlyArray<Pick<WorkflowDefinitionFile, "name" | "source">>,
): ReadonlyArray<TriggerWorkflowFileChange> {
  const held = new Map(stored.map(({ name, source }) => [name, source]));
  const names = new Set(wanted.map(({ file }) => file));
  return [
    ...wanted.flatMap((own): ReadonlyArray<TriggerWorkflowFileChange> => {
      const source = held.get(own.file);
      if (source === own.source) return [];
      return source === undefined || boardWroteWorkflowFile(own.file, source)
        ? [{ type: "save", ...own }]
        : [{ type: "leave", trigger: own.trigger, file: own.file }];
    }),
    ...stored
      .filter(({ name, source }) => !names.has(name) && boardWroteWorkflowFile(name, source))
      .map(({ name }) => ({ type: "remove", file: name }) as const),
  ];
}

/**
 * Why T3 Code did not take a change to a workflow file, or does not run it yet. T3 Code also
 * reports the standing problems of other files with a change it made
 * (apps/server/src/workflows/WorkflowRuntime.ts, `taken`), and those are not this file's.
 */
export function workflowFileProblems(
  file: string,
  result: WorkflowDefinitionChangeResult,
): ReadonlyArray<WorkflowDefinitionProblem> {
  return result.changed
    ? result.problems.filter((problem) => problem.file === file)
    : result.problems;
}

/**
 * What T3 Code can refuse a workflow file for, as one value to compare: its runs, and the workflows
 * and problems of its files. A change it refused is asked for again only once this differs: a save
 * writes a draft into the folder, and T3 Code counts again for each while it holds a file back.
 */
export function workflowsStateKey(
  counts: WorkflowCounts | null,
  stored: Pick<WorkflowDefinitionFiles, "files" | "problems">,
): string {
  return JSON.stringify([
    counts,
    stored.problems,
    stored.files.map((file) => [file.workflows, file.problems]),
  ]);
}

/**
 * What T3 Code is asked for with a change to a workflow file, and the `workflowsStateKey` it is
 * asked in, as one value to compare: a refused change is asked for again only once this differs.
 */
export function triggerWorkflowFileChangeKey(
  change: TriggerWorkflowFileChange,
  state: string,
): string {
  return JSON.stringify([change, state]);
}

const SLOT_RUN_KEY = "slot";

/**
 * What names one firing of a Trigger's task. T3 Code's key holds the time the run began, and after
 * a restart it begins an interrupted scheduled run again (ScheduledTaskService.ts, "Recover
 * crash-left running rows"). So such a run is named by the time it was due, and starts once.
 */
export function triggerTaskRunKey(run: Pick<BoardTriggerTaskRun, "key" | "slot">): string {
  return run.slot === null ? run.key : `${SLOT_RUN_KEY}:${DateTime.toEpochMillis(run.slot)}`;
}

/**
 * Whether an operation can change what T3 Code must watch for. Moving a step cannot, so a drag asks
 * T3 Code nothing. The project of a Sub-canvas can, because a Trigger with none takes it (R32).
 */
export function changesTriggerTasks(operation: BoardOperation): boolean {
  switch (operation.type) {
    case "step.add":
      return operation.step.kind === "trigger";
    case "step.update":
      return (
        operation.name !== undefined ||
        operation.on !== undefined ||
        operation.location !== undefined ||
        operation.paused !== undefined
      );
    case "step.remove":
    case "subCanvas.remove":
      return true;
    case "subCanvas.update":
      return operation.location !== undefined;
    default:
      return false;
  }
}
