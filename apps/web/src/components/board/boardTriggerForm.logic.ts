import {
  type BoardTriggerFields,
  type BoardTriggerPresetOf,
  type BoardTriggerProblem,
  incompleteTrigger,
  triggerOnOfSchedule,
} from "@t3tools/client-runtime/board/triggers";
import {
  parseWebhookFilterDrafts,
  webhookDedupeDraft,
  webhookFilterDrafts,
} from "@t3tools/client-runtime/scheduled-task-webhook";
import {
  nextLocalHour,
  scheduledRunAtDraft,
} from "@t3tools/client-runtime/scheduled-task-time-zone";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { BoardTrigger, BoardTriggerOn } from "@t3tools/contracts/board";
import {
  MIN_SCHEDULED_TASK_INTERVAL_MS,
  scheduledTaskEffectiveIntervalMs,
} from "@t3tools/contracts/scheduledTask";
import { type M, msg, mSource } from "gt-react";

import {
  type DraftState,
  scheduleDraftErrors,
  scheduleFromDraft,
} from "../settings/scheduledTasksSettings.logic";

const MS_PER_MINUTE = 60_000;
const EVERY_WEEKDAY: ReadonlyArray<number> = [0, 1, 2, 3, 4, 5, 6];
const TIME_OF_DAY_LENGTH = "HH:MM".length;

/** What a `webhook` or `schedule` Trigger waits for: the two types T3 Code's task form sets up. */
export type BoardTriggerFormOn = Extract<BoardTriggerOn, { readonly type: "webhook" | "schedule" }>;

// R40: a Trigger has no chat, and "root" is the one workspace the form asks no branch or path for.
const NO_CHAT = { prompt: "", workspaceMode: "root" } as const satisfies Partial<DraftState>;

/**
 * What T3 Code's task form opens with for a new Trigger from a preset. `now` is the time a "Once"
 * is suggested from, as the form itself suggests one.
 */
export function newTriggerDraft(
  preset: BoardTriggerPresetOf<"webhook" | "schedule">,
  title: string,
  now: number,
): Partial<DraftState> {
  if (preset.type === "webhook") {
    return {
      ...NO_CHAT,
      title,
      scheduleMode: "webhook",
      filters: webhookFilterDrafts(preset.filters),
    };
  }
  return {
    ...NO_CHAT,
    title,
    scheduleMode: preset.mode,
    gateScript: preset.gateScript ?? "",
    ...(preset.mode === "once" ? scheduledRunAtDraft(nextLocalHour(now).toISOString()) : {}),
  };
}

/**
 * What T3 Code's task form opens with for a Trigger that is on the Board, read from the Trigger as
 * T3 Code's `taskToDraft` reads a task (../settings/scheduledTasksSettings.logic.ts).
 */
export function triggerDraft(
  trigger: Pick<BoardTrigger, "name" | "paused"> & { readonly on: BoardTriggerFormOn },
): Partial<DraftState> {
  const { on } = trigger;
  const webhook = on.type === "webhook" ? on : undefined;
  const schedule = on.type === "schedule" ? on.schedule : undefined;
  const filters = webhookFilterDrafts(webhook?.filters);
  const weekdays = schedule?.type === "fixed_time" ? (schedule.weekdays ?? []) : [];
  return {
    ...NO_CHAT,
    title: trigger.name,
    enabled: !trigger.paused,
    scheduleMode:
      schedule === undefined ? "webhook" : schedule.type === "fixed_time" ? "fixed" : schedule.type,
    ...(schedule?.type === "interval"
      ? {
          intervalMinutes: String(
            scheduledTaskEffectiveIntervalMs(schedule.everyMs) / MS_PER_MINUTE,
          ),
        }
      : {}),
    ...(schedule?.type === "fixed_time"
      ? { timeOfDay: schedule.timeOfDay.padStart(TIME_OF_DAY_LENGTH, "0") }
      : {}),
    ...scheduledRunAtDraft(schedule?.type === "once" ? schedule.runAt : undefined),
    weekdays: new Set(weekdays.length === 0 ? EVERY_WEEKDAY : weekdays),
    gateScript: on.type === "schedule" ? (on.gateScript ?? "") : "",
    ...webhookDedupeDraft(webhook?.dedupe),
    maxDeliveryAgeMinutes: String(webhook?.maxDeliveryAgeMinutes ?? ""),
    filters,
    savedFilters: filters,
  };
}

/** The Trigger that T3 Code's task form holds, or null while the form holds no valid schedule. */
export function triggerOfDraft(draft: DraftState): BoardTriggerFields | null {
  // The Board keeps all of what a Trigger waits for, so none of it is left for a task to inherit.
  const schedule = scheduleFromDraft(draft, undefined, true);
  return (
    schedule && {
      name: draft.title.trim(),
      on: triggerOnOfSchedule(schedule, draft.gateScript.trim() || null),
      location: draft.projectId === "" ? null : ProjectId.make(draft.projectId),
      paused: !draft.enabled,
    }
  );
}

const scheduleOf = (on: BoardTriggerOn) => (on.type === "schedule" ? on.schedule : null);

// When `saveTaskInTx` in apps/server/src/scheduledTasks/ScheduledTaskService.ts calls
// `requireFutureOnce`: for a task it does not have yet, as of a Trigger that had no project, and
// for a new time or a switch to on. A new name, project or script alone is taken.
function startsClock(before: BoardTriggerFields | null, after: BoardTriggerFields): boolean {
  return (
    before === null ||
    before.location === null ||
    before.paused !== after.paused ||
    JSON.stringify(scheduleOf(before.on)) !== JSON.stringify(scheduleOf(after.on))
  );
}

/**
 * Why T3 Code would not take what its task form holds for a Trigger: the checks and the words of
 * that form's own `submit`, and of its server for a "Once" whose time has passed. `before` is the
 * Trigger the form opened with, null for a new one.
 */
export function triggerDraftProblems(
  before: BoardTriggerFields | null,
  draft: DraftState,
  projects: ReadonlyArray<{ readonly id: ProjectId }>,
  now: number,
  m: M = mSource,
): ReadonlyArray<BoardTriggerProblem> {
  const type = draft.scheduleMode === "webhook" ? "webhook" : "schedule";
  const incomplete = incompleteTrigger(
    { type, name: draft.title, location: draft.projectId },
    projects,
    m,
  );
  if (incomplete.length > 0) return incomplete;
  if (type === "webhook") {
    const filters = parseWebhookFilterDrafts(draft.filters, m);
    if ("error" in filters) {
      return [{ title: m(msg("Invalid filter")), description: filters.error }];
    }
  }
  const after = triggerOfDraft(draft);
  const schedule = scheduleFromDraft(draft, m, true);
  if (after === null || schedule === null) return scheduleDraftErrors(draft, m);
  if (
    schedule.type === "interval" &&
    (!Number.isSafeInteger(schedule.everyMs) || schedule.everyMs < MIN_SCHEDULED_TASK_INTERVAL_MS)
  ) {
    return [
      {
        title: m(msg("Invalid interval")),
        description: m(msg("Enter an interval of at least one minute.")),
      },
    ];
  }
  if (
    schedule.type === "once" &&
    draft.enabled &&
    Date.parse(schedule.runAt) <= now &&
    startsClock(before, after)
  ) {
    return [
      {
        title: m(msg("Could not save the Trigger")),
        description: m(msg("The run time has passed. Pick a time in the future.")),
      },
    ];
  }
  return [];
}
