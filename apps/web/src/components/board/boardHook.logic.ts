import type { BoardHookKind } from "@t3tools/client-runtime/board/hooks";
import {
  webhookDedupeDraft,
  webhookFilterDrafts,
} from "@t3tools/client-runtime/scheduled-task-webhook";
import {
  nextLocalHour,
  scheduledRunAtDraft,
} from "@t3tools/client-runtime/scheduled-task-time-zone";
import type { BoardHook } from "@t3tools/contracts/board";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { msg } from "gt-react";

import type { MessageResolver } from "../../i18n/messages";
import { type DraftState, scheduleLabel } from "../settings/scheduledTasksSettings.logic";

// R40: a Hook's schedule is set up in T3 Code's own task form
// (../settings/ScheduledTasksSettings.tsx). These are what the form opens with for a Hook, and
// what a Hook says it waits for, in the words T3 Code uses for a task's schedule.

/**
 * R39: what a Hook waits for, as T3 Code words a task's schedule (`scheduleLabel`). A Hook people
 * write themselves waits for nothing T3 Code can name.
 */
export function hookWaitsFor(
  trigger: BoardHook["trigger"],
  timestampFormat: TimestampFormat,
  resolve: MessageResolver,
  locale: string,
): string {
  if (trigger.type === "command") return resolve(msg("Started by what you wrote"));
  return scheduleLabel(
    trigger.type === "webhook" ? { type: "webhook", signature: null } : trigger,
    timestampFormat,
    undefined,
    undefined,
    resolve,
    locale,
  );
}

// A Hook has no chat, so the form's fields for one keep T3 Code's plainest values: the project's
// own checkout, which asks for no branch.
const NO_CHAT = { prompt: "", workspaceMode: "root" } as const satisfies Partial<DraftState>;

/**
 * What T3 Code's task form opens with for a new Hook of a kind: the kind's name, its schedule,
 * and the filters or the gate script it starts with. `now` is the time a "Once" is suggested from,
 * as the form itself suggests one.
 */
export function newHookDraft(
  kind: Extract<BoardHookKind, { readonly form: unknown }>,
  title: string,
  now: number,
): Partial<DraftState> {
  const { mode, filters, gateScript } = kind.form;
  const opened = webhookFilterDrafts(filters);
  return {
    ...NO_CHAT,
    title,
    scheduleMode: mode,
    ...(mode === "once" ? scheduledRunAtDraft(nextLocalHour(now).toISOString()) : {}),
    ...(opened.length === 0 ? {} : { filters: opened }),
    ...(gateScript === undefined ? {} : { gateScript }),
  };
}

/**
 * What T3 Code's task form opens with for a Hook the Board has and T3 Code watches nothing for
 * yet, because the Hook has no project: the Hook as the Board holds it.
 */
export function hookDraft(hook: BoardHook): Partial<DraftState> {
  const { trigger } = hook;
  const filters = webhookFilterDrafts(trigger.type === "webhook" ? trigger.filters : undefined);
  return {
    ...NO_CHAT,
    title: hook.name,
    enabled: !hook.paused,
    gateScript: hook.gateScript ?? "",
    ...(trigger.type === "interval"
      ? { scheduleMode: "interval", intervalMinutes: String(trigger.everyMs / 60_000) }
      : trigger.type === "fixed_time"
        ? {
            scheduleMode: "fixed",
            timeOfDay: trigger.timeOfDay.padStart(5, "0"),
            weekdays: new Set(
              trigger.weekdays === undefined || trigger.weekdays.length === 0
                ? [0, 1, 2, 3, 4, 5, 6]
                : trigger.weekdays,
            ),
          }
        : trigger.type === "once"
          ? { scheduleMode: "once", ...scheduledRunAtDraft(trigger.runAt) }
          : trigger.type === "webhook"
            ? {
                scheduleMode: "webhook",
                filters,
                savedFilters: filters,
                maxDeliveryAgeMinutes:
                  trigger.maxDeliveryAgeMinutes == null
                    ? ""
                    : String(trigger.maxDeliveryAgeMinutes),
                ...webhookDedupeDraft(trigger.dedupe),
              }
            : {}),
  };
}
