import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type {
  BoardCommandLine,
  BoardEditOperation,
  BoardStepId,
  BoardTrigger,
  BoardTriggerOn,
  BoardTriggerType,
  BoardTriggerWorkflowEvent,
} from "@t3tools/contracts/board";
import type {
  ScheduledTask,
  ScheduledTaskUpsertSchedule,
  ScheduledTaskWebhookFilter,
} from "@t3tools/contracts/scheduledTask";
import {
  BOARD_TRIGGER_FIRE,
  boardTriggerOwnWorkflowSource,
  boardTriggerTaskId,
} from "@t3tools/shared/board";
import * as Equal from "effect/Equal";
import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";

import { parseWebhookFilterDrafts, type WebhookFilterDraft } from "../scheduledTaskWebhook.ts";
import type { NewStepPlace } from "./boardCanvas.logic.ts";

/**
 * R46: one thing Add offers under a type of Trigger, with what that type's own form opens with.
 * `title` is the name a new Trigger starts with.
 */
export type BoardTriggerPreset = {
  readonly title: string;
  readonly detail: string;
} & (
  | { readonly type: "webhook"; readonly filters: ReadonlyArray<ScheduledTaskWebhookFilter> }
  | {
      readonly type: "schedule";
      readonly mode: "fixed" | "once" | "interval";
      readonly gateScript?: string;
    }
  | { readonly type: "workflow"; readonly event: BoardTriggerWorkflowEvent }
  | { readonly type: "custom" }
);

/** A preset of one type of Trigger. */
export type BoardTriggerPresetOf<Type extends BoardTriggerType> = Extract<
  BoardTriggerPreset,
  { readonly type: Type }
>;

/** The presets under one heading. `title` is null for a type that has a single list. */
export interface BoardTriggerPresetGroup {
  readonly title: string | null;
  readonly presets: ReadonlyArray<BoardTriggerPreset>;
}

/** R46: one type of Trigger as Add offers it. Types are never shown as one list. */
export interface BoardTriggerTypeOffer {
  readonly type: BoardTriggerType;
  readonly detail: string;
  readonly groups: ReadonlyArray<BoardTriggerPresetGroup>;
}

const TYPE_TITLES: Record<BoardTriggerType, string> = {
  webhook: msg("Webhook"),
  schedule: msg("Schedule"),
  workflow: msg("Workflow"),
  custom: msg("Custom"),
};

/** R46: the name of a type of Trigger, as the Board writes it everywhere. */
export function boardTriggerTypeTitle(type: BoardTriggerType): string {
  return TYPE_TITLES[type];
}

const WORKFLOW_EVENT_TITLES: Record<BoardTriggerWorkflowEvent, string> = {
  pullRequests: msg("New pull request"),
  issues: msg("New issue"),
};

/** What a `workflow` Trigger can wait for, in the order its dialog shows them. */
export const BOARD_TRIGGER_WORKFLOW_EVENTS: ReadonlyArray<{
  readonly event: BoardTriggerWorkflowEvent;
  readonly title: string;
}> = [
  { event: "pullRequests", title: WORKFLOW_EVENT_TITLES.pullRequests },
  { event: "issues", title: WORKFLOW_EVENT_TITLES.issues },
];

// Where a GitHub webhook request says what happened, the names of its events and of what was done
// (https://docs.github.com/en/webhooks/webhook-events-and-payloads).
const GITHUB_EVENT_PATH = "headers.x-github-event";
const GITHUB_ACTION_PATH = "body.action";
const SENDER_PATH = "body.sender.login";
const RUN_CONCLUSION_PATH = "body.workflow_run.conclusion";
const DEPLOYMENT_STATE_PATH = "body.deployment_status.state";
const PULL_REQUEST_MERGED_PATH = "body.pull_request.merged";
const REVIEW_STATE_PATH = "body.review.state";

const WORKFLOW_RUN_EVENT = "workflow_run";
const WORKFLOW_JOB_EVENT = "workflow_job";
const CHECK_RUN_EVENT = "check_run";
const CHECK_SUITE_EVENT = "check_suite";
const STATUS_EVENT = "status";
const DEPLOYMENT_STATUS_EVENT = "deployment_status";
const PULL_REQUEST_EVENT = "pull_request";
const REVIEW_EVENT = "pull_request_review";
const REVIEW_COMMENT_EVENT = "pull_request_review_comment";
const REVIEW_THREAD_EVENT = "pull_request_review_thread";
const COMMIT_COMMENT_EVENT = "commit_comment";
const ISSUES_EVENT = "issues";
const ISSUE_COMMENT_EVENT = "issue_comment";
const DISCUSSION_EVENT = "discussion";
const DISCUSSION_COMMENT_EVENT = "discussion_comment";
const RELEASE_EVENT = "release";

const CI_EVENTS: ReadonlyArray<string> = [
  WORKFLOW_RUN_EVENT,
  WORKFLOW_JOB_EVENT,
  CHECK_RUN_EVENT,
  CHECK_SUITE_EVENT,
  STATUS_EVENT,
];
const ISSUE_AND_COMMENT_EVENTS: ReadonlyArray<string> = [
  ISSUES_EVENT,
  ISSUE_COMMENT_EVENT,
  DISCUSSION_EVENT,
  DISCUSSION_COMMENT_EVENT,
  REVIEW_EVENT,
  REVIEW_COMMENT_EVENT,
  COMMIT_COMMENT_EVENT,
];

const CREATED = "created";
const PUBLISHED = "published";
const COMPLETED = "completed";
const OPENED = "opened";
const CLOSED = "closed";
const REOPENED = "reopened";
const LABELED = "labeled";
const ASSIGNED = "assigned";
const SUBMITTED = "submitted";

const SUCCESS = "success";
const FAILURE = "failure";
const FAILED_STATES: ReadonlyArray<string> = [FAILURE, "error"];
const FAILED_CONCLUSIONS: ReadonlyArray<string> = [FAILURE, "timed_out"];
const YES = "true";
const NO = "false";

type GithubTest = readonly [path: string, value: string | ReadonlyArray<string>];

const github = (
  event: string,
  ...tests: ReadonlyArray<GithubTest>
): Pick<BoardTriggerPresetOf<"webhook">, "type" | "filters"> => ({
  type: "webhook",
  filters: [
    { path: GITHUB_EVENT_PATH, op: "equals", value: event },
    ...tests.map(([path, value]): ScheduledTaskWebhookFilter =>
      typeof value === "string" ? { path, op: "equals", value } : { path, op: "in", value },
    ),
  ],
});

const githubAction = (event: string, action: string, ...tests: ReadonlyArray<GithubTest>) =>
  github(event, [GITHUB_ACTION_PATH, action], ...tests);

/** What a `webhook` Trigger with no filters waits for, as its preset and its step both say it. */
export const BOARD_TRIGGER_ANY_REQUEST_TITLE = msg("Any request");

const WEBHOOK_GROUPS: ReadonlyArray<BoardTriggerPresetGroup> = [
  {
    title: msg("Any service"),
    presets: [
      {
        title: BOARD_TRIGGER_ANY_REQUEST_TITLE,
        detail: msg("Anything that can send a request"),
        type: "webhook",
        filters: [],
      },
    ],
  },
  {
    title: msg("GitHub: CI and deploys"),
    presets: [
      {
        title: msg("CI failed"),
        detail: msg("A GitHub Actions run fails or times out"),
        ...githubAction(WORKFLOW_RUN_EVENT, COMPLETED, [RUN_CONCLUSION_PATH, FAILED_CONCLUSIONS]),
      },
      {
        title: msg("CI passed"),
        detail: msg("A GitHub Actions run passes"),
        ...githubAction(WORKFLOW_RUN_EVENT, COMPLETED, [RUN_CONCLUSION_PATH, SUCCESS]),
      },
      {
        title: msg("Job failed"),
        detail: msg("One job of a GitHub Actions run fails or times out"),
        ...githubAction(WORKFLOW_JOB_EVENT, COMPLETED, [
          "body.workflow_job.conclusion",
          FAILED_CONCLUSIONS,
        ]),
      },
      {
        title: msg("CI check failed"),
        detail: msg("A check run of any CI fails or times out"),
        ...githubAction(CHECK_RUN_EVENT, COMPLETED, [
          "body.check_run.conclusion",
          FAILED_CONCLUSIONS,
        ]),
      },
      {
        title: msg("Check suite failed"),
        detail: msg("All checks of a CI are done, and it failed or timed out"),
        ...githubAction(CHECK_SUITE_EVENT, COMPLETED, [
          "body.check_suite.conclusion",
          FAILED_CONCLUSIONS,
        ]),
      },
      {
        title: msg("Status failed"),
        detail: msg("A commit status is set to failed"),
        ...github(STATUS_EVENT, ["body.state", FAILED_STATES]),
      },
      {
        title: msg("Deploy created"),
        detail: msg("A deployment is created"),
        ...github("deployment"),
      },
      {
        title: msg("Deploy failed"),
        detail: msg("A deployment fails"),
        ...github(DEPLOYMENT_STATUS_EVENT, [DEPLOYMENT_STATE_PATH, FAILED_STATES]),
      },
      {
        title: msg("Deploy finished"),
        detail: msg("A deployment succeeds"),
        ...github(DEPLOYMENT_STATUS_EVENT, [DEPLOYMENT_STATE_PATH, SUCCESS]),
      },
    ],
  },
  {
    title: msg("GitHub: pull requests"),
    presets: [
      {
        title: msg("PR opened"),
        detail: msg("A new pull request"),
        ...githubAction(PULL_REQUEST_EVENT, OPENED),
      },
      {
        title: msg("PR updated"),
        detail: msg("New commits on a pull request"),
        ...githubAction(PULL_REQUEST_EVENT, "synchronize"),
      },
      {
        title: msg("PR ready"),
        detail: msg("A draft is ready for review"),
        ...githubAction(PULL_REQUEST_EVENT, "ready_for_review"),
      },
      {
        title: msg("PR back to draft"),
        detail: msg("A pull request is made a draft again"),
        ...githubAction(PULL_REQUEST_EVENT, "converted_to_draft"),
      },
      {
        title: msg("PR labelled"),
        detail: msg("A label is put on a pull request"),
        ...githubAction(PULL_REQUEST_EVENT, LABELED),
      },
      {
        title: msg("PR unlabelled"),
        detail: msg("A label is taken off a pull request"),
        ...githubAction(PULL_REQUEST_EVENT, "unlabeled"),
      },
      {
        title: msg("PR assigned"),
        detail: msg("Someone is assigned to a pull request"),
        ...githubAction(PULL_REQUEST_EVENT, ASSIGNED),
      },
      {
        title: msg("Auto-merge on"),
        detail: msg("Auto-merge is turned on for a pull request"),
        ...githubAction(PULL_REQUEST_EVENT, "auto_merge_enabled"),
      },
      {
        title: msg("Merge queued"),
        detail: msg("A pull request is added to the merge queue"),
        ...githubAction(PULL_REQUEST_EVENT, "enqueued"),
      },
      {
        title: msg("Merge unqueued"),
        detail: msg("A pull request is removed from the merge queue"),
        ...githubAction(PULL_REQUEST_EVENT, "dequeued"),
      },
      {
        title: msg("PR merged"),
        detail: msg("A pull request is merged"),
        ...githubAction(PULL_REQUEST_EVENT, CLOSED, [PULL_REQUEST_MERGED_PATH, YES]),
      },
      {
        title: msg("PR closed"),
        detail: msg("A pull request is closed without a merge"),
        ...githubAction(PULL_REQUEST_EVENT, CLOSED, [PULL_REQUEST_MERGED_PATH, NO]),
      },
      {
        title: msg("PR reopened"),
        detail: msg("A closed pull request is opened again"),
        ...githubAction(PULL_REQUEST_EVENT, REOPENED),
      },
    ],
  },
  {
    title: msg("GitHub: reviews"),
    presets: [
      {
        title: msg("Review asked"),
        detail: msg("Someone is asked to review"),
        ...githubAction(PULL_REQUEST_EVENT, "review_requested"),
      },
      {
        title: msg("Review added"),
        detail: msg("Someone reviewed a pull request"),
        ...githubAction(REVIEW_EVENT, SUBMITTED),
      },
      {
        title: msg("Changes asked"),
        detail: msg("A review asks for changes"),
        ...githubAction(REVIEW_EVENT, SUBMITTED, [REVIEW_STATE_PATH, "changes_requested"]),
      },
      {
        title: msg("PR approved"),
        detail: msg("A review approves a pull request"),
        ...githubAction(REVIEW_EVENT, SUBMITTED, [REVIEW_STATE_PATH, "approved"]),
      },
      {
        title: msg("Review dismissed"),
        detail: msg("A review of a pull request is dismissed"),
        ...githubAction(REVIEW_EVENT, "dismissed"),
      },
      {
        title: msg("Code comment"),
        detail: msg("A comment on a line of a diff"),
        ...githubAction(REVIEW_COMMENT_EVENT, CREATED),
      },
      {
        title: msg("Commit comment"),
        detail: msg("A comment on a commit"),
        ...github(COMMIT_COMMENT_EVENT),
      },
      {
        title: msg("New comment"),
        detail: msg("A comment on a PR or an issue"),
        ...githubAction(ISSUE_COMMENT_EVENT, CREATED),
      },
      {
        title: msg("Thread resolved"),
        detail: msg("A review thread is resolved"),
        ...githubAction(REVIEW_THREAD_EVENT, "resolved"),
      },
      {
        title: msg("Thread unresolved"),
        detail: msg("A resolved review thread is opened again"),
        ...githubAction(REVIEW_THREAD_EVENT, "unresolved"),
      },
    ],
  },
  {
    title: msg("GitHub: repository"),
    presets: [
      {
        title: msg("Push to main"),
        detail: msg("New commits on main"),
        // GitHub sends a push for a branch that is deleted too.
        ...github("push", ["body.ref", "refs/heads/main"], ["body.deleted", NO]),
      },
      {
        title: msg("Branch or tag created"),
        detail: msg("A branch or a tag is created"),
        ...github("create"),
      },
      {
        title: msg("Branch or tag deleted"),
        detail: msg("A branch or a tag is deleted"),
        ...github("delete"),
      },
      {
        title: msg("Issue opened"),
        detail: msg("A new issue"),
        ...githubAction(ISSUES_EVENT, OPENED),
      },
      {
        title: msg("Issue labelled"),
        detail: msg("A label is put on an issue"),
        ...githubAction(ISSUES_EVENT, LABELED),
      },
      {
        title: msg("Issue assigned"),
        detail: msg("Someone is assigned to an issue"),
        ...githubAction(ISSUES_EVENT, ASSIGNED),
      },
      {
        title: msg("Issue closed"),
        detail: msg("An issue is closed"),
        ...githubAction(ISSUES_EVENT, CLOSED),
      },
      {
        title: msg("Issue reopened"),
        detail: msg("A closed issue is opened again"),
        ...githubAction(ISSUES_EVENT, REOPENED),
      },
      {
        title: msg("Milestone closed"),
        detail: msg("A milestone is closed"),
        ...githubAction("milestone", CLOSED),
      },
      {
        title: msg("Discussion opened"),
        detail: msg("A new discussion"),
        ...githubAction(DISCUSSION_EVENT, CREATED),
      },
      {
        title: msg("Discussion comment"),
        detail: msg("A new comment on a discussion"),
        ...githubAction(DISCUSSION_COMMENT_EVENT, CREATED),
      },
      {
        title: msg("Discussion answered"),
        detail: msg("A comment is marked as the answer of a discussion"),
        ...githubAction(DISCUSSION_EVENT, "answered"),
      },
      {
        title: msg("New release"),
        detail: msg("A release is published"),
        ...githubAction(RELEASE_EVENT, PUBLISHED),
      },
      {
        title: msg("New pre-release"),
        detail: msg("A release is created as a pre-release"),
        ...githubAction(RELEASE_EVENT, "prereleased"),
      },
      {
        title: msg("Package published"),
        detail: msg("A package is published to a registry"),
        ...githubAction("package", PUBLISHED),
      },
      {
        title: msg("Wiki changed"),
        detail: msg("A wiki page is created or edited"),
        ...github("gollum"),
      },
      {
        title: msg("Repository forked"),
        detail: msg("Someone forks the repository"),
        ...github("fork"),
      },
      {
        title: msg("Repository starred"),
        detail: msg("Someone gives the repository a star"),
        ...githubAction("star", CREATED),
      },
    ],
  },
  {
    title: msg("GitHub: security"),
    presets: [
      {
        title: msg("Dependabot alert"),
        detail: msg("A dependency has a known problem"),
        ...githubAction("dependabot_alert", CREATED),
      },
      {
        title: msg("Code scanning alert"),
        detail: msg("A scan finds a problem in the code"),
        ...githubAction("code_scanning_alert", CREATED),
      },
      {
        title: msg("Secret found"),
        detail: msg("A secret is in the repository"),
        ...githubAction("secret_scanning_alert", CREATED),
      },
      {
        title: msg("Advisory published"),
        detail: msg("A security advisory of the repository is published"),
        ...githubAction("repository_advisory", PUBLISHED),
      },
      {
        title: msg("Branch protection edited"),
        detail: msg("A branch protection rule is edited"),
        ...githubAction("branch_protection_rule", "edited"),
      },
    ],
  },
];

const EXAMPLE_GATE_SCRIPT = "./scripts/check.sh";
const CUSTOM_DETAIL = msg("Your own command, cron line, git hook or workflow file");

/** R36, R46: every type of Trigger, in the order Add shows them, each with its own presets. */
export const BOARD_TRIGGER_TYPES: ReadonlyArray<BoardTriggerTypeOffer> = [
  {
    type: "webhook",
    detail: msg("A request from GitHub or any other service"),
    groups: WEBHOOK_GROUPS,
  },
  {
    type: "schedule",
    detail: msg("At set times, once, or at an interval"),
    groups: [
      {
        title: null,
        presets: [
          {
            title: msg("At a time"),
            detail: msg("On the days you choose"),
            type: "schedule",
            mode: "fixed",
          },
          { title: msg("Once"), detail: msg("On one date"), type: "schedule", mode: "once" },
          {
            title: msg("Every interval"),
            detail: msg("Every so many minutes"),
            type: "schedule",
            mode: "interval",
          },
          {
            title: msg("Script"),
            detail: msg("Every interval, and only if your script exits 0"),
            type: "schedule",
            mode: "interval",
            gateScript: EXAMPLE_GATE_SCRIPT,
          },
        ],
      },
    ],
  },
  {
    type: "workflow",
    detail: msg("A new pull request or issue, no webhook needed"),
    groups: [
      {
        title: null,
        presets: [
          {
            title: WORKFLOW_EVENT_TITLES.pullRequests,
            detail: msg("T3 Code finds it in the project's repository"),
            type: "workflow",
            event: "pullRequests",
          },
          {
            title: WORKFLOW_EVENT_TITLES.issues,
            detail: msg("T3 Code finds it in the project's tracker"),
            type: "workflow",
            event: "issues",
          },
        ],
      },
    ],
  },
  {
    type: "custom",
    detail: CUSTOM_DETAIL,
    groups: [
      {
        title: null,
        presets: [{ title: TYPE_TITLES.custom, detail: CUSTOM_DETAIL, type: "custom" }],
      },
    ],
  },
];

/**
 * What a Trigger waits for, from the schedule T3 Code's task form made. A webhook loses its
 * signature, whose secret the Board does not store, and the empty values the form sends only to
 * clear a task's own.
 */
export function triggerOnOfSchedule(
  schedule: ScheduledTaskUpsertSchedule,
  gateScript: string | null,
): BoardTriggerOn {
  if (schedule.type !== "webhook") {
    return { type: "schedule", schedule, ...(gateScript === null ? {} : { gateScript }) };
  }
  const { maxDeliveryAgeMinutes, dedupe, filters } = schedule;
  return {
    type: "webhook",
    ...(maxDeliveryAgeMinutes == null ? {} : { maxDeliveryAgeMinutes }),
    ...(dedupe === undefined || Object.keys(dedupe).length === 0 ? {} : { dedupe }),
    ...(filters === undefined || filters.length === 0 ? {} : { filters }),
  };
}

/** What a `workflow` Trigger waits for. */
export type BoardTriggerWorkflowOn = Extract<BoardTriggerOn, { readonly type: "workflow" }>;

/** The labels a `workflow` Trigger asks for, as the owner writes them: separated by commas. */
export function labelsText(labels: ReadonlyArray<string> | undefined): string {
  return (labels ?? []).join(", ");
}

/** The labels written in a text separated by commas: each once, none empty. */
export function labelsOfText(text: string): ReadonlyArray<string> {
  return [
    ...new Set(
      text
        .split(",")
        .map((label) => label.trim())
        .filter((label) => label !== ""),
    ),
  ];
}

/**
 * What a `workflow` Trigger waits for, from what its dialog holds. T3 Code takes labels for an
 * issue and none for a pull request (apps/server/src/workflows/triggers.ts, `pullRequestsOpened`).
 * `opened` are the labels the text was made from: unchanged text keeps them, commas and all.
 */
export function workflowOn(
  event: BoardTriggerWorkflowEvent,
  labels: string,
  query: string,
  opened?: ReadonlyArray<string>,
): BoardTriggerWorkflowOn {
  const kept = labels === labelsText(opened) ? (opened ?? []) : labelsOfText(labels);
  const written = query.trim();
  const words = written === "" ? {} : { query: written };
  return event === "issues"
    ? { type: "workflow", event, ...(kept.length === 0 ? {} : { labels: kept }), ...words }
    : { type: "workflow", event, ...words };
}

/** What the dialog of a Trigger saves: all of a Trigger but its id and its place on the Board. */
export type BoardTriggerFields = Pick<BoardTrigger, "name" | "on" | "location" | "paused">;

/** What the dialog of a `workflow` Trigger holds. `openedLabels` are the ones it opened with. */
export interface WorkflowTriggerForm {
  readonly name: string;
  readonly event: BoardTriggerWorkflowEvent;
  readonly location: ProjectId | null;
  readonly labels: string;
  readonly openedLabels: ReadonlyArray<string>;
  readonly query: string;
  readonly paused: boolean;
}

/** What the dialog of a new `workflow` Trigger opens with. */
export function newWorkflowTriggerForm(
  preset: BoardTriggerPresetOf<"workflow">,
  name: string,
  project: ProjectId | null,
): WorkflowTriggerForm {
  return {
    name,
    event: preset.event,
    location: project,
    labels: "",
    openedLabels: [],
    query: "",
    paused: false,
  };
}

/** What the dialog of a `workflow` Trigger that is on the Board opens with. */
export function workflowTriggerForm(
  trigger: Pick<BoardTrigger, "name" | "location" | "paused"> & {
    readonly on: BoardTriggerWorkflowOn;
  },
): WorkflowTriggerForm {
  const { on, name, location, paused } = trigger;
  const openedLabels = on.event === "issues" ? (on.labels ?? []) : [];
  return {
    name,
    event: on.event,
    location,
    labels: labelsText(openedLabels),
    openedLabels,
    query: on.query ?? "",
    paused,
  };
}

/** The Trigger that the dialog of a `workflow` Trigger holds. */
export function triggerOfWorkflowForm(form: WorkflowTriggerForm): BoardTriggerFields {
  return {
    name: form.name.trim(),
    on: workflowOn(form.event, form.labels, form.query, form.openedLabels),
    location: form.location,
    paused: form.paused,
  };
}

/**
 * R25: the fields an edit changed. Only these are sent, so that what an agent or another client
 * changed while the dialog was open is kept. Make both from the same form, opened and as it is.
 */
export function changedTriggerFields(
  before: BoardTriggerFields,
  after: BoardTriggerFields,
): Partial<BoardTriggerFields> {
  return {
    ...(after.name === before.name ? {} : { name: after.name }),
    ...(Equal.equals(after.on, before.on) ? {} : { on: after.on }),
    ...(after.location === before.location ? {} : { location: after.location }),
    ...(after.paused === before.paused ? {} : { paused: after.paused }),
  };
}

/**
 * R25: whether saving `changes` would undo what an agent or another client made the Trigger wait
 * for since its dialog opened on `opened`. `on` is saved whole, so the two cannot both be kept.
 * `current` is what the server's Board holds now.
 */
export function undoesTriggerOn(
  opened: BoardTriggerOn,
  changes: Partial<BoardTriggerFields>,
  current: BoardTriggerOn,
): boolean {
  return (
    changes.on !== undefined && !Equal.equals(current, opened) && !Equal.equals(current, changes.on)
  );
}

/** Why what a dialog holds cannot be saved, as a toast says it. */
export interface BoardTriggerProblem {
  readonly title: string;
  readonly description: string;
}

/**
 * What is missing in a Trigger, said the same for every type. A project that is not one of
 * `projects` counts as none. A `custom` Trigger has no project, so it needs a name only.
 */
export function incompleteTrigger(
  trigger: {
    readonly type: BoardTriggerType;
    readonly name: string;
    readonly location: string | null;
  },
  projects: ReadonlyArray<{ readonly id: ProjectId }>,
  m: M = mSource,
): ReadonlyArray<BoardTriggerProblem> {
  const named = trigger.name.trim() !== "";
  const title = m(msg("Trigger is incomplete"));
  if (trigger.type === "custom") {
    return named ? [] : [{ title, description: m(msg("Add a name.")) }];
  }
  return named && projects.some((project) => project.id === trigger.location)
    ? []
    : [{ title, description: m(msg("Add a name and a project.")) }];
}

const presetsOf = <Type extends BoardTriggerType>(type: Type) =>
  BOARD_TRIGGER_TYPES.flatMap((offer) => offer.groups.flatMap((group) => group.presets)).filter(
    (preset): preset is BoardTriggerPresetOf<Type> => preset.type === type,
  );

const SCHEDULE_PRESETS = presetsOf("schedule");
const WORKFLOW_PRESETS = presetsOf("workflow");

const nameAfter = (
  name: string,
  presets: ReadonlyArray<{ readonly title: string }>,
  next: { readonly title: string } | undefined,
  m: M,
) =>
  next !== undefined && presets.some((preset) => m(preset.title) === name.trim())
    ? m(next.title)
    : name;

/**
 * The name of a `schedule` Trigger when its mode changes: a preset's own follows, a typed one
 * stays. `webhook` is a mode of T3 Code's task form that no schedule has, and changes nothing.
 */
export function nameForMode(
  name: string,
  mode: BoardTriggerPresetOf<"schedule">["mode"] | "webhook",
  m: M = mSource,
): string {
  const next = SCHEDULE_PRESETS.find(
    (preset) => preset.mode === mode && preset.gateScript === undefined,
  );
  return nameAfter(name, SCHEDULE_PRESETS, next, m);
}

/** The name of a `workflow` Trigger when its event changes: a preset's own follows, a typed one stays. */
export function nameForEvent(
  name: string,
  event: BoardTriggerWorkflowEvent,
  m: M = mSource,
): string {
  const next = WORKFLOW_PRESETS.find((preset) => preset.event === event);
  return nameAfter(name, WORKFLOW_PRESETS, next, m);
}

/**
 * The projects a Trigger can be given: those of its environment, pinned first. An archived one is
 * offered only when it is in `kept`. The list is the one of the Project field of T3 Code's
 * `ScheduledTaskEditorForm` (apps/web/src/components/settings/ScheduledTasksSettings.tsx).
 */
export function triggerProjects<
  Project extends {
    readonly id: ProjectId;
    readonly environmentId: EnvironmentId;
    readonly archivedAt?: string | null | undefined;
    readonly pinnedAt?: string | null | undefined;
  },
>(
  projects: ReadonlyArray<Project>,
  environmentId: EnvironmentId,
  kept: ReadonlyArray<ProjectId | null>,
): ReadonlyArray<Project> {
  return projects
    .filter(
      (project) =>
        project.environmentId === environmentId &&
        (project.archivedAt == null || kept.includes(project.id)),
    )
    .sort((left, right) => Number(right.pinnedAt != null) - Number(left.pinnedAt != null));
}

/**
 * Who can start a `webhook` Trigger unless a filter says who: a stranger with a pull request, with
 * the CI it causes, or with an issue, a comment or a review; whoever makes the `event` happen; or,
 * when it waits for no GitHub event, whoever can send a `request` to its address.
 */
export type WebhookStarter = "pullRequest" | "ci" | "issueOrComment" | "event" | "request";

/**
 * Who can start a `webhook` Trigger with the filters its form holds, or null when one of them
 * names the people. A filter that is not finished asks for nothing yet.
 */
export function webhookStarter(drafts: ReadonlyArray<WebhookFilterDraft>): WebhookStarter | null {
  const filters = drafts.flatMap((draft) => {
    const parsed = parseWebhookFilterDrafts([draft]);
    return "filters" in parsed ? parsed.filters : [];
  });
  const asked = (path: string): ReadonlyArray<string> =>
    filters.flatMap((filter) => {
      if (filter.path !== path) return [];
      return filter.op === "equals" ? [filter.value] : filter.op === "in" ? filter.value : [];
    });
  if (asked(SENDER_PATH).length > 0) return null;
  const events = asked(GITHUB_EVENT_PATH);
  if (events.length === 0) return "request";
  const merged = asked(PULL_REQUEST_MERGED_PATH);
  // Only people who can write to a repository can merge a pull request.
  const onlyMerged = merged.length > 0 && merged.every((value) => value === YES);
  if (events.includes(PULL_REQUEST_EVENT) && !onlyMerged) return "pullRequest";
  if (events.some((event) => CI_EVENTS.includes(event))) return "ci";
  return events.some((event) => ISSUE_AND_COMMENT_EVENTS.includes(event))
    ? "issueOrComment"
    : "event";
}

/** What puts a new Trigger on the Board at its place. Send all of it as one batch. */
export function addTriggerOperations(
  place: NewStepPlace,
  trigger: Pick<BoardTrigger, "id" | "name" | "on" | "location" | "paused">,
): ReadonlyArray<BoardEditOperation> {
  return [
    ...place.before,
    {
      type: "step.add",
      step: { kind: "trigger", ...place.at, subCanvasId: place.subCanvasId, ...trigger },
    },
  ];
}

/**
 * R36, R46: what can keep T3 Code from watching for a Trigger. `notScheduled`: T3 Code has no
 * scheduled task for it, or has one that is switched off or has no next run.
 */
export type BoardTriggerNotWatched =
  | "noProject"
  | "workflowsOff"
  | "notScheduled"
  | "blockedByPolicy";

// As T3 Code tells a used one-time task (apps/server/src/scheduledTasks/ScheduledTaskService.ts):
// a run by hand before its time leaves the time to come.
const ranAtItsTime = ({ schedule, lastRunAt, lastRunStatus }: ScheduledTask) =>
  schedule.type === "once" &&
  lastRunAt !== null &&
  lastRunStatus !== "failed" &&
  Date.parse(lastRunAt) >= Date.parse(schedule.runAt);

/**
 * R36, R46: what keeps T3 Code from watching for what a Trigger waits for, or null when nothing
 * does or has to: a paused Trigger has a mark of its own, `custom` is never watched for, and a Once
 * that has run is done. Pass the environment's scheduled tasks, or null while not known.
 */
export function triggerNotWatched(
  trigger: Pick<BoardTrigger, "id" | "on" | "location" | "paused">,
  workflowsEnabled: boolean,
  tasks: ReadonlyArray<ScheduledTask> | null,
): BoardTriggerNotWatched | null {
  const { on } = trigger;
  if (trigger.paused || on.type === "custom") return null;
  if (trigger.location === null) return "noProject";
  if (on.type === "workflow") return workflowsEnabled ? null : "workflowsOff";
  if (tasks === null) return null;
  const taskId = boardTriggerTaskId(trigger.id);
  const task = tasks.find((each) => each.id === taskId);
  if (task === undefined) return "notScheduled";
  if (task.blockedByPolicy !== undefined) return "blockedByPolicy";
  if (ranAtItsTime(task)) return null;
  if (!task.enabled) return "notScheduled";
  return on.type === "schedule" && task.nextRunAt === null ? "notScheduled" : null;
}

/** R47: the ways a person starts a `custom` Trigger, in the order its dialog shows them. */
export const BOARD_TRIGGER_CUSTOM_WAYS = ["command", "cron", "gitHook", "workflow"] as const;

/** R47: one way a person starts a `custom` Trigger. */
export type BoardTriggerCustomWay = (typeof BOARD_TRIGGER_CUSTOM_WAYS)[number];

/** R47: what a Box names the commit of the git hook by: `${trigger.body.<this>}`. */
export const BOARD_TRIGGER_COMMIT = "sha";

const MONDAYS_AT_NINE = "0 9 * * 1";
// The shell makes a new one each time the command runs, with nothing a small system may lack.
const NEW_RUN_ID = "$(date +%s)-$$";
const COMMIT = `$${BOARD_TRIGGER_COMMIT}`;

const shellWord = (word: string) =>
  /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", `'"'"'`)}'`;

// The cron of macOS takes one of two backslashes away, so JSON's other way to write one is used.
const jsonId = (id: BoardStepId) => JSON.stringify(id).replaceAll("\\\\", "\\u005c");

const fireCommand = (
  id: BoardStepId,
  commandLine: BoardCommandLine,
  runId: string,
  afterRunId: string,
) => {
  const upToRunId = `[{"type":"${BOARD_TRIGGER_FIRE}","id":${jsonId(id)},"runId":"`;
  return `${[...commandLine.apply, upToRunId].map(shellWord).join(" ")}"${runId}"${afterRunId}`;
};

const triggerCommand = (id: BoardStepId, commandLine: BoardCommandLine) =>
  fireCommand(id, commandLine, NEW_RUN_ID, shellWord(`"}]`));

// cron ends a command at a `%` that is not escaped.
const triggerCronLine = (id: BoardStepId, commandLine: BoardCommandLine) =>
  `${MONDAYS_AT_NINE} ${triggerCommand(id, commandLine).replaceAll("%", "\\%")}`;

// The commit is the run id, so one commit is one run. It is read before the background part, as the
// next commit can come before that part runs. git does not wait for the background part.
const triggerGitHook = (id: BoardStepId, commandLine: BoardCommandLine) => {
  const body = `","body":{"${BOARD_TRIGGER_COMMIT}":"`;
  const sendCommit = `${shellWord(body)}"${COMMIT}"${shellWord(`"}}]`)}`;
  return `#!/bin/sh
${BOARD_TRIGGER_COMMIT}=$(git rev-parse HEAD)
${fireCommand(id, commandLine, COMMIT, sendCommit)} >/dev/null 2>&1 &
`;
};

/**
 * R47: what a person copies for one way of starting a `custom` Trigger. It runs on the server's
 * machine. The git hook is a `post-commit` one, whose commit a Box names as `${trigger.body.sha}`.
 */
export function customTriggerText(
  way: BoardTriggerCustomWay,
  id: BoardStepId,
  commandLine: BoardCommandLine,
): string {
  switch (way) {
    case "command":
      return triggerCommand(id, commandLine);
    case "cron":
      return triggerCronLine(id, commandLine);
    case "gitHook":
      return triggerGitHook(id, commandLine);
    case "workflow":
      return boardTriggerOwnWorkflowSource(id, commandLine);
  }
}
