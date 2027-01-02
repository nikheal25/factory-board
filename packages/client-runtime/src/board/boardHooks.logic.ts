import type {
  BoardCommandLine,
  BoardHook,
  BoardHookCode,
  BoardHookTrigger,
  BoardStepId,
} from "@t3tools/contracts/board";
import type {
  ScheduledTaskUpsertSchedule,
  ScheduledTaskWebhookFilter,
} from "@t3tools/contracts/scheduledTask";
import { msg } from "gt-i18n";

// R36, R37, R39: what Add, Hook offers, and what a person is shown to copy for a Hook of their own.
// A kind is either one of T3 Code's schedules, set up in T3 Code's own task form, or something the
// person writes. Every GitHub kind is T3 Code's webhook with filters on what GitHub sends
// (https://docs.github.com/en/webhooks/webhook-events-and-payloads).

/**
 * One entry of the list. `form` opens T3 Code's task form on that schedule, with the filters and
 * the gate script it starts with; `code` puts the Hook on the Board and shows what to copy.
 */
export type BoardHookKind = {
  readonly title: string;
  readonly detail: string;
} & (
  | {
      readonly form: {
        readonly mode: "fixed" | "once" | "interval" | "webhook";
        readonly filters?: ReadonlyArray<ScheduledTaskWebhookFilter>;
        readonly gateScript?: string;
      };
    }
  | { readonly code: BoardHookCode }
);

/** The kinds under one heading of the list. */
export interface BoardHookKindGroup {
  readonly title: string;
  readonly kinds: ReadonlyArray<BoardHookKind>;
}

// GitHub names the event in a header and says the rest in the body. A list of values is any of them.
const github = (
  event: string,
  ...tests: ReadonlyArray<readonly [path: string, value: string | ReadonlyArray<string>]>
): { readonly form: Extract<BoardHookKind, { readonly form: unknown }>["form"] } => ({
  form: {
    mode: "webhook",
    filters: [
      { path: "headers.x-github-event", op: "equals", value: event },
      ...tests.map(([path, value]) =>
        typeof value === "string"
          ? { path, op: "equals" as const, value }
          : { path, op: "in" as const, value },
      ),
    ],
  },
});

/** R36: every kind of Hook, in the order the list shows them. */
export const BOARD_HOOK_KINDS: ReadonlyArray<BoardHookKindGroup> = [
  {
    title: msg("CI and deploys"),
    kinds: [
      {
        title: msg("CI failed"),
        detail: msg("A GitHub Actions run fails"),
        ...github(
          "workflow_run",
          ["body.action", "completed"],
          ["body.workflow_run.conclusion", "failure"],
        ),
      },
      {
        title: msg("CI passed"),
        detail: msg("A GitHub Actions run passes"),
        ...github(
          "workflow_run",
          ["body.action", "completed"],
          ["body.workflow_run.conclusion", "success"],
        ),
      },
      {
        title: msg("Job failed"),
        detail: msg("One job of a GitHub Actions run fails"),
        ...github(
          "workflow_job",
          ["body.action", "completed"],
          ["body.workflow_job.conclusion", "failure"],
        ),
      },
      {
        title: msg("Check failed"),
        detail: msg("Any other CI that reports to GitHub"),
        ...github(
          "check_run",
          ["body.action", "completed"],
          ["body.check_run.conclusion", "failure"],
        ),
      },
      {
        title: msg("Status failed"),
        detail: msg("A CI that sets a commit status"),
        ...github("status", ["body.state", ["failure", "error"]]),
      },
      {
        title: msg("Deploy started"),
        detail: msg("A deployment is created"),
        ...github("deployment"),
      },
      {
        title: msg("Deploy failed"),
        detail: msg("A deployment fails"),
        ...github("deployment_status", ["body.deployment_status.state", ["failure", "error"]]),
      },
      {
        title: msg("Deploy finished"),
        detail: msg("A deployment succeeds"),
        ...github("deployment_status", ["body.deployment_status.state", "success"]),
      },
    ],
  },
  {
    title: msg("Pull requests"),
    kinds: [
      {
        title: msg("PR opened"),
        detail: msg("A new pull request"),
        ...github("pull_request", ["body.action", "opened"]),
      },
      {
        title: msg("PR updated"),
        detail: msg("New commits on a pull request"),
        ...github("pull_request", ["body.action", "synchronize"]),
      },
      {
        title: msg("PR ready"),
        detail: msg("A draft is ready for review"),
        ...github("pull_request", ["body.action", "ready_for_review"]),
      },
      {
        title: msg("PR labelled"),
        detail: msg("A label is put on a pull request"),
        ...github("pull_request", ["body.action", "labeled"]),
      },
      {
        title: msg("PR merged"),
        detail: msg("A pull request is merged"),
        ...github("pull_request", ["body.action", "closed"], ["body.pull_request.merged", "true"]),
      },
      {
        title: msg("PR closed"),
        detail: msg("A pull request is closed without a merge"),
        ...github("pull_request", ["body.action", "closed"], ["body.pull_request.merged", "false"]),
      },
      {
        title: msg("PR reopened"),
        detail: msg("A closed pull request is opened again"),
        ...github("pull_request", ["body.action", "reopened"]),
      },
    ],
  },
  {
    title: msg("Reviews"),
    kinds: [
      {
        title: msg("Review asked"),
        detail: msg("Someone is asked to review"),
        ...github("pull_request", ["body.action", "review_requested"]),
      },
      {
        title: msg("Review added"),
        detail: msg("Someone reviewed a pull request"),
        ...github("pull_request_review", ["body.action", "submitted"]),
      },
      {
        title: msg("Changes asked"),
        detail: msg("A review asks for changes"),
        ...github(
          "pull_request_review",
          ["body.action", "submitted"],
          ["body.review.state", "changes_requested"],
        ),
      },
      {
        title: msg("Approved"),
        detail: msg("A review approves a pull request"),
        ...github(
          "pull_request_review",
          ["body.action", "submitted"],
          ["body.review.state", "approved"],
        ),
      },
      {
        title: msg("Code comment"),
        detail: msg("A comment on a line of a diff"),
        ...github("pull_request_review_comment", ["body.action", "created"]),
      },
      {
        title: msg("New comment"),
        detail: msg("A comment on a PR or an issue"),
        ...github("issue_comment", ["body.action", "created"]),
      },
      {
        title: msg("Thread resolved"),
        detail: msg("A review thread is resolved"),
        ...github("pull_request_review_thread", ["body.action", "resolved"]),
      },
    ],
  },
  {
    title: msg("Repository"),
    kinds: [
      {
        title: msg("Push to main"),
        detail: msg("New commits on main"),
        ...github("push", ["body.ref", "refs/heads/main"]),
      },
      {
        title: msg("Branch or tag made"),
        detail: msg("A branch or a tag is created"),
        ...github("create"),
      },
      {
        title: msg("Issue opened"),
        detail: msg("A new issue"),
        ...github("issues", ["body.action", "opened"]),
      },
      {
        title: msg("Issue labelled"),
        detail: msg("A label is put on an issue"),
        ...github("issues", ["body.action", "labeled"]),
      },
      {
        title: msg("Issue closed"),
        detail: msg("An issue is closed"),
        ...github("issues", ["body.action", "closed"]),
      },
      {
        title: msg("Discussion opened"),
        detail: msg("A new discussion"),
        ...github("discussion", ["body.action", "created"]),
      },
      {
        title: msg("New release"),
        detail: msg("A release is published"),
        ...github("release", ["body.action", "published"]),
      },
    ],
  },
  {
    title: msg("Security"),
    kinds: [
      {
        title: msg("Dependabot"),
        detail: msg("A dependency has a known problem"),
        ...github("dependabot_alert", ["body.action", "created"]),
      },
      {
        title: msg("Code scanning"),
        detail: msg("A scan finds a problem in the code"),
        ...github("code_scanning_alert", ["body.action", "created"]),
      },
      {
        title: msg("Secret found"),
        detail: msg("A secret is in the repository"),
        ...github("secret_scanning_alert", ["body.action", "created"]),
      },
    ],
  },
  {
    title: msg("Any other service"),
    kinds: [
      {
        title: msg("Webhook"),
        detail: msg("Anything that can send a request"),
        form: { mode: "webhook" },
      },
    ],
  },
  {
    title: msg("Time"),
    kinds: [
      {
        title: msg("At a time"),
        detail: msg("On the days you choose"),
        form: { mode: "fixed" },
      },
      { title: msg("Once"), detail: msg("On one date"), form: { mode: "once" } },
      {
        title: msg("Every interval"),
        detail: msg("Every so many minutes"),
        form: { mode: "interval" },
      },
    ],
  },
  {
    title: msg("Written by you"),
    kinds: [
      {
        title: msg("Script"),
        detail: msg("Starts only if your script exits 0"),
        form: { mode: "interval", gateScript: "./scripts/check.sh" },
      },
      {
        title: msg("Bash"),
        detail: msg("One command, in any script or git hook"),
        code: "bash",
      },
      { title: msg("Cron"), detail: msg("One line for your crontab"), code: "cron" },
      {
        title: msg("New PR"),
        detail: msg("A workflow file. No webhook needed"),
        code: "pullRequests",
      },
      {
        title: msg("New issue"),
        detail: msg("A workflow file. No webhook needed"),
        code: "issues",
      },
      { title: msg("Workflow file"), detail: msg("Your own TypeScript"), code: "workflow" },
    ],
  },
];

/**
 * The trigger a Hook keeps for a schedule T3 Code's task form made. It is the schedule without a
 * webhook's signature, whose secret the Board does not store, and without the empty values the
 * form sends only to clear a task's own: the Hook says what it has.
 */
export function hookTriggerOfSchedule(schedule: ScheduledTaskUpsertSchedule): BoardHookTrigger {
  if (schedule.type !== "webhook") return schedule;
  const { maxDeliveryAgeMinutes, dedupe, filters } = schedule;
  return {
    type: "webhook",
    ...(maxDeliveryAgeMinutes == null ? {} : { maxDeliveryAgeMinutes }),
    ...(dedupe === undefined || Object.keys(dedupe).length === 0 ? {} : { dedupe }),
    ...(filters === undefined || filters.length === 0 ? {} : { filters }),
  };
}

/** Whether a tracker decides when the code runs, so the Hook's project says which repository. */
export function hookCodeWatchesProject(code: BoardHookCode): boolean {
  return code === "pullRequests" || code === "issues";
}

/** What a Hook people write was set up with. One with none is shown the bash command. */
export function hookCodeOf(hook: Pick<BoardHook, "trigger">): BoardHookCode | null {
  return hook.trigger.type === "command" ? (hook.trigger.code ?? "bash") : null;
}

// One word of a POSIX shell command: as it is when it needs no quotes, else in single quotes.
const shellWord = (word: string) =>
  /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", `'"'"'`)}'`;

/**
 * R37: the shell command that starts a Hook, for a script, a git hook or a CI step on the server's
 * machine. Each time it runs is a run of its own, so it makes the run's id where it runs.
 */
export function hookBashCommand(id: BoardStepId, commandLine: BoardCommandLine): string {
  const operations = `[{"type":"hook.fire","id":${JSON.stringify(id)},"runId":"`;
  return `${commandLine.apply.map(shellWord).join(" ")} ${shellWord(operations)}"$(uuidgen)"'"}]'`;
}

/**
 * R37: a line for a crontab that starts a Hook, on Mondays at 09:00 as written. cron reads `%` as
 * the end of the command, so one in a path is escaped.
 */
export function hookCronLine(id: BoardStepId, commandLine: BoardCommandLine): string {
  return `0 9 * * 1 ${hookBashCommand(id, commandLine).replaceAll("%", "\\%")}`;
}

// What a workflow file takes from T3 Code for each kind, the payload its run gets, and what
// starts it (skills/t3-workflows/SKILL.md, "Triggers").
const WORKFLOW_TRIGGERS = {
  pullRequests: {
    names: "pullRequests, PullRequest",
    payload: "PullRequest",
    trigger: (project: string) => `pullRequests.opened({ project: ${JSON.stringify(project)} })`,
  },
  issues: {
    names: "issues, Issue",
    payload: "Issue",
    trigger: (project: string) => `issues.opened({ project: ${JSON.stringify(project)} })`,
  },
  workflow: { names: "every, Tick", payload: "Tick", trigger: () => `every("1 hour")` },
} as const;

/** The name a Hook's workflow and its file have. T3 Code loads files named with these characters. */
export function hookWorkflowName(id: BoardStepId): string {
  return `hook-${id.replaceAll(/[^\w.-]/g, "-")}`;
}

/**
 * R37, R41: a T3 Code workflow file that starts a Hook and sends what started it as the event, so a
 * Box names `${hook.body.url}`. `project` is the T3 Code project whose tracker is watched.
 */
export function hookWorkflowFile(
  code: keyof typeof WORKFLOW_TRIGGERS,
  id: BoardStepId,
  project: string,
  commandLine: BoardCommandLine,
): string {
  const { names, payload, trigger } = WORKFLOW_TRIGGERS[code];
  const [program, ...words] = commandLine.apply;
  // oxlint-disable-next-line t3code/no-untranslated-copy -- a workflow file is code, kept as written
  return `import { execFile } from "node:child_process";
import { promisify } from "node:util";
const { workflow, step, ${names} } = T3;

workflow(
  ${JSON.stringify(hookWorkflowName(id))},
  { version: 1, payload: ${payload}, triggers: [${trigger(project)}] },
  Effect.fn(function* (event, run) {
    const fire = [{ type: "hook.fire", id: ${JSON.stringify(id)}, runId: run.id, body: event }];
    yield* step(
      "fire",
      { returns: Schema.Void },
      Effect.asVoid(
        Effect.tryPromise(() =>
          promisify(execFile)(${JSON.stringify(program ?? "")}, [
            ...${JSON.stringify(words)},
            JSON.stringify(fire),
          ]),
        ),
      ),
    );
  }),
);
`;
}

/**
 * R37: what the owner copies for a Hook people write, as it is written for this server. `project`
 * is the Hook's T3 Code project, which only the tracker kinds use.
 */
export function hookCodeText(
  code: BoardHookCode,
  hook: Pick<BoardHook, "id" | "location">,
  commandLine: BoardCommandLine,
): string {
  if (code === "bash") return hookBashCommand(hook.id, commandLine);
  if (code === "cron") return hookCronLine(hook.id, commandLine);
  return hookWorkflowFile(code, hook.id, hook.location ?? "", commandLine);
}
