import {
  BOARD_TRIGGER_ANY_REQUEST_TITLE,
  BOARD_TRIGGER_WORKFLOW_EVENTS,
  type BoardTriggerNotWatched,
} from "@t3tools/client-runtime/board/triggers";
import type { BoardTriggerOn, BoardTriggerType } from "@t3tools/contracts/board";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { msg } from "gt-react";

import type { MessageResolver } from "../../i18n/messages";
import { scheduleLabel } from "../settings/scheduledTasksSettings.logic";

const PART_SEPARATOR = " · ";

/** Why T3 Code does not watch for a Trigger, as its step says it. */
export interface TriggerNotice {
  /** The few words on the step. */
  readonly mark: string;
  /** What the owner does about it. */
  readonly help: string;
  /** Both, as the sentences a screen reader reads out. */
  readonly description: string;
}

const NOT_WATCHED_MARKS: Record<Exclude<BoardTriggerNotWatched, "blockedByPolicy">, string> = {
  noProject: msg("No project"),
  workflowsOff: msg("Workflows off"),
  notScheduled: msg("Not scheduled"),
};

// The Board writes over a change to the task in Settings (apps/server/src/board/BoardTriggers.ts),
// so the help for `notScheduled` never sends the owner there.
function notWatchedHelp(reason: BoardTriggerNotWatched, type: BoardTriggerType): string {
  switch (reason) {
    case "noProject":
      return msg("Edit it to pick a project.");
    case "workflowsOff":
      return msg("Turn Workflows on in Settings, Labs.");
    case "notScheduled":
      return type === "schedule"
        ? msg("Open it with Edit and change what it waits for, for example a time that has passed.")
        : msg("Open it with Edit and change what it waits for.");
    case "blockedByPolicy":
      return msg("Use a schedule Trigger instead, or pause this one.");
  }
}

/**
 * R36, R46: what the step of a Trigger says for `triggerNotWatched`'s reason. Pass the task's
 * `blockedByPolicy` as `policy`: it is the mark in the policy's own words, as T3 Code shows it on
 * the task, and a sentence with its stop.
 */
export function triggerNotice(
  reason: BoardTriggerNotWatched,
  type: BoardTriggerType,
  resolve: MessageResolver,
  policy = "",
): TriggerNotice {
  const help = resolve(notWatchedHelp(reason, type));
  if (reason === "blockedByPolicy") return { mark: policy, help, description: `${policy} ${help}` };
  const mark = resolve(NOT_WATCHED_MARKS[reason]);
  return { mark, help, description: resolve(msg`${{ mark }}. ${{ help }}`) };
}

type WebhookFilter = NonNullable<
  Extract<BoardTriggerOn, { readonly type: "webhook" }>["filters"]
>[number];

// A value with nothing to see would leave its sentence without an end.
const seen = (value: string) => (value.trim() === "" ? `"${value}"` : value);

function filterInFull(filter: WebhookFilter, resolve: MessageResolver): string {
  const { path } = filter;
  switch (filter.op) {
    case "equals":
      return resolve(msg`${{ path }} equals ${{ value: seen(filter.value) }}`);
    case "notEquals":
      return resolve(msg`${{ path }} does not equal ${{ value: seen(filter.value) }}`);
    case "in":
      return resolve(msg`${{ path }} is one of ${{ values: filter.value.join(", ") }}`);
    case "startsWith":
      return resolve(msg`${{ path }} starts with ${{ value: seen(filter.value) }}`);
    case "exists":
      return resolve(msg`${{ path }} exists`);
  }
}

// A value a request must have says enough by itself, but a true or a false does not.
function filterInShort(filter: WebhookFilter, resolve: MessageResolver): string {
  const values = filter.op === "equals" ? [filter.value] : filter.op === "in" ? filter.value : [];
  const value = values.join(", ");
  if (value.trim() === "") return filterInFull(filter, resolve);
  if (!values.some((each) => each === "true" || each === "false")) return value;
  const name = filter.path.slice(filter.path.lastIndexOf(".") + 1);
  return resolve(msg`${{ name }}: ${{ value }}`);
}

/**
 * R46: every filter of a `webhook` Trigger with its path, its test and its value, as T3 Code's
 * task form words one. Null when the Trigger has none.
 */
export function triggerFiltersInFull(on: BoardTriggerOn, resolve: MessageResolver): string | null {
  if (on.type !== "webhook" || on.filters === undefined || on.filters.length === 0) return null;
  return on.filters.map((filter) => filterInFull(filter, resolve)).join(PART_SEPARATOR);
}

/**
 * R39, R46: what a Trigger waits for, in a few words, for its step on the Board. `server` is what
 * T3 Code's task list says of a schedule: the time zone it runs in and when it runs next. Without
 * it the words name no time zone.
 */
export function triggerWaitsFor(
  on: BoardTriggerOn,
  timestampFormat: TimestampFormat,
  resolve: MessageResolver,
  locale: string,
  server: {
    readonly timeZone?: string | undefined;
    readonly nextRunAt?: string | null | undefined;
  } = {},
): string {
  switch (on.type) {
    case "webhook": {
      const filters = on.filters ?? [];
      return filters.length === 0
        ? resolve(BOARD_TRIGGER_ANY_REQUEST_TITLE)
        : filters.map((filter) => filterInShort(filter, resolve)).join(PART_SEPARATOR);
    }
    case "schedule": {
      const when = scheduleLabel(
        on.schedule,
        timestampFormat,
        server.timeZone,
        server.nextRunAt,
        resolve,
        locale,
      );
      return on.gateScript === undefined
        ? when
        : resolve(msg`${{ when }}, only if ${{ script: on.gateScript }} exits 0`);
    }
    case "workflow":
      return [
        ...BOARD_TRIGGER_WORKFLOW_EVENTS.filter((each) => each.event === on.event).map((each) =>
          resolve(each.title),
        ),
        ...(on.event === "issues" ? (on.labels ?? []) : []),
        ...(on.query === undefined ? [] : [`"${on.query}"`]),
      ].join(PART_SEPARATOR);
    case "custom":
      return resolve(msg("Your own command"));
  }
}
