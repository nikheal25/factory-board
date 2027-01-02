import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { type BoardCommandLine, BoardEditOperation, BoardStepId } from "@t3tools/contracts/board";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";

// By path, as the server does not depend on client-runtime. Only here can its presets meet the
// server's own webhook filter, and the texts it writes a real shell.
import {
  BOARD_TRIGGER_ANY_REQUEST_TITLE,
  BOARD_TRIGGER_TYPES,
  customTriggerText,
} from "../../../../packages/client-runtime/src/board/boardTriggers.logic.ts";
import { findFailedWebhookFilter } from "../scheduledTasks/webhookFilter.ts";

const WEBHOOK_PRESETS = BOARD_TRIGGER_TYPES.flatMap((offer) =>
  offer.groups.flatMap((group) => group.presets),
).filter((preset) => preset.type === "webhook");

type Body = Schema.JsonObject;

const startedBy = (headers: Readonly<Record<string, string>>, body: Body) => {
  const request = {
    method: "POST",
    path: "/",
    query: "",
    headers: { "content-type": "application/json", ...headers },
    bodyText: JSON.stringify(body),
  };
  return WEBHOOK_PRESETS.filter(
    (preset) => findFailedWebhookFilter(preset.filters, request) === null,
  ).map((preset) => preset.title);
};

// The names and values GitHub documents
// (https://docs.github.com/en/webhooks/webhook-events-and-payloads).
const GITHUB_DELIVERIES: ReadonlyArray<
  readonly [what: string, event: string, body: Body, starts: ReadonlyArray<string>]
> = [
  [
    "an Actions run that failed",
    "workflow_run",
    { action: "completed", workflow_run: { conclusion: "failure" } },
    ["CI failed"],
  ],
  [
    "an Actions run that timed out",
    "workflow_run",
    { action: "completed", workflow_run: { conclusion: "timed_out" } },
    ["CI failed"],
  ],
  [
    "an Actions run that passed",
    "workflow_run",
    { action: "completed", workflow_run: { conclusion: "success" } },
    ["CI passed"],
  ],
  [
    "an Actions run that was cancelled",
    "workflow_run",
    { action: "completed", workflow_run: { conclusion: "cancelled" } },
    [],
  ],
  [
    "an Actions run that only started",
    "workflow_run",
    { action: "requested", workflow_run: { conclusion: null } },
    [],
  ],
  [
    "an Actions job that failed",
    "workflow_job",
    { action: "completed", workflow_job: { conclusion: "failure" } },
    ["Job failed"],
  ],
  [
    "an Actions job that timed out",
    "workflow_job",
    { action: "completed", workflow_job: { conclusion: "timed_out" } },
    ["Job failed"],
  ],
  [
    "an Actions job that passed",
    "workflow_job",
    { action: "completed", workflow_job: { conclusion: "success" } },
    [],
  ],
  [
    "a check that failed",
    "check_run",
    { action: "completed", check_run: { conclusion: "failure" } },
    ["CI check failed"],
  ],
  [
    "a check that timed out",
    "check_run",
    { action: "completed", check_run: { conclusion: "timed_out" } },
    ["CI check failed"],
  ],
  [
    "a check that passed",
    "check_run",
    { action: "completed", check_run: { conclusion: "success" } },
    [],
  ],
  [
    "a check suite that failed",
    "check_suite",
    { action: "completed", check_suite: { conclusion: "failure" } },
    ["Check suite failed"],
  ],
  [
    "a check suite that timed out",
    "check_suite",
    { action: "completed", check_suite: { conclusion: "timed_out" } },
    ["Check suite failed"],
  ],
  [
    "a check suite that passed",
    "check_suite",
    { action: "completed", check_suite: { conclusion: "success" } },
    [],
  ],
  ["a commit status that failed", "status", { state: "failure" }, ["Status failed"]],
  ["a commit status in error", "status", { state: "error" }, ["Status failed"]],
  ["a commit status still pending", "status", { state: "pending" }, []],
  ["a commit status that passed", "status", { state: "success" }, []],
  ["a deployment", "deployment", { action: "created" }, ["Deploy created"]],
  [
    "a deployment that failed",
    "deployment_status",
    { action: "created", deployment_status: { state: "failure" } },
    ["Deploy failed"],
  ],
  [
    "a deployment in error",
    "deployment_status",
    { action: "created", deployment_status: { state: "error" } },
    ["Deploy failed"],
  ],
  [
    "a deployment that succeeded",
    "deployment_status",
    { action: "created", deployment_status: { state: "success" } },
    ["Deploy finished"],
  ],
  [
    "a deployment still in progress",
    "deployment_status",
    { action: "created", deployment_status: { state: "in_progress" } },
    [],
  ],
  ["a new pull request", "pull_request", { action: "opened" }, ["PR opened"]],
  ["new commits on a pull request", "pull_request", { action: "synchronize" }, ["PR updated"]],
  [
    "a draft that is ready for review",
    "pull_request",
    { action: "ready_for_review" },
    ["PR ready"],
  ],
  [
    "a pull request made a draft again",
    "pull_request",
    { action: "converted_to_draft" },
    ["PR back to draft"],
  ],
  ["a labelled pull request", "pull_request", { action: "labeled" }, ["PR labelled"]],
  ["a pull request that loses a label", "pull_request", { action: "unlabeled" }, ["PR unlabelled"]],
  ["an assigned pull request", "pull_request", { action: "assigned" }, ["PR assigned"]],
  ["a pull request taken from someone", "pull_request", { action: "unassigned" }, []],
  ["auto-merge turned on", "pull_request", { action: "auto_merge_enabled" }, ["Auto-merge on"]],
  ["auto-merge turned off", "pull_request", { action: "auto_merge_disabled" }, []],
  [
    "a pull request put in the merge queue",
    "pull_request",
    { action: "enqueued" },
    ["Merge queued"],
  ],
  [
    "a pull request taken out of the merge queue",
    "pull_request",
    { action: "dequeued" },
    ["Merge unqueued"],
  ],
  [
    "a merged pull request",
    "pull_request",
    { action: "closed", pull_request: { merged: true } },
    ["PR merged"],
  ],
  [
    "a pull request closed without a merge",
    "pull_request",
    { action: "closed", pull_request: { merged: false } },
    ["PR closed"],
  ],
  ["a reopened pull request", "pull_request", { action: "reopened" }, ["PR reopened"]],
  ["an edited pull request", "pull_request", { action: "edited" }, []],
  ["a review that is asked for", "pull_request", { action: "review_requested" }, ["Review asked"]],
  [
    "a review that only comments",
    "pull_request_review",
    { action: "submitted", review: { state: "commented" } },
    ["Review added"],
  ],
  [
    "a review that asks for changes",
    "pull_request_review",
    { action: "submitted", review: { state: "changes_requested" } },
    ["Review added", "Changes asked"],
  ],
  [
    "a review that approves",
    "pull_request_review",
    { action: "submitted", review: { state: "approved" } },
    ["Review added", "PR approved"],
  ],
  [
    "a review that is dismissed",
    "pull_request_review",
    { action: "dismissed", review: { state: "dismissed" } },
    ["Review dismissed"],
  ],
  [
    "a comment on a line of a diff",
    "pull_request_review_comment",
    { action: "created" },
    ["Code comment"],
  ],
  ["a deleted comment on a line", "pull_request_review_comment", { action: "deleted" }, []],
  ["a comment on a commit", "commit_comment", { action: "created" }, ["Commit comment"]],
  ["a new comment", "issue_comment", { action: "created" }, ["New comment"]],
  ["an edited comment", "issue_comment", { action: "edited" }, []],
  [
    "a resolved review thread",
    "pull_request_review_thread",
    { action: "resolved" },
    ["Thread resolved"],
  ],
  [
    "a review thread opened again",
    "pull_request_review_thread",
    { action: "unresolved" },
    ["Thread unresolved"],
  ],
  ["a push to main", "push", { ref: "refs/heads/main", deleted: false }, ["Push to main"]],
  ["main being deleted", "push", { ref: "refs/heads/main", deleted: true }, []],
  [
    "a push to a branch whose name ends in main",
    "push",
    { ref: "refs/heads/fix/main", deleted: false },
    [],
  ],
  ["a pushed tag named main", "push", { ref: "refs/tags/main", deleted: false }, []],
  ["a new tag", "create", { ref: "v1", ref_type: "tag" }, ["Branch or tag created"]],
  ["a deleted branch", "delete", { ref: "fix", ref_type: "branch" }, ["Branch or tag deleted"]],
  ["a new issue", "issues", { action: "opened" }, ["Issue opened"]],
  ["a labelled issue", "issues", { action: "labeled" }, ["Issue labelled"]],
  ["an assigned issue", "issues", { action: "assigned" }, ["Issue assigned"]],
  ["an issue taken from someone", "issues", { action: "unassigned" }, []],
  ["a closed issue", "issues", { action: "closed" }, ["Issue closed"]],
  ["a reopened issue", "issues", { action: "reopened" }, ["Issue reopened"]],
  ["a closed milestone", "milestone", { action: "closed" }, ["Milestone closed"]],
  ["a new milestone", "milestone", { action: "created" }, []],
  ["a new discussion", "discussion", { action: "created" }, ["Discussion opened"]],
  ["an answered discussion", "discussion", { action: "answered" }, ["Discussion answered"]],
  ["a locked discussion", "discussion", { action: "locked" }, []],
  [
    "a comment on a discussion",
    "discussion_comment",
    { action: "created" },
    ["Discussion comment"],
  ],
  ["an edited comment on a discussion", "discussion_comment", { action: "edited" }, []],
  ["a published release", "release", { action: "published" }, ["New release"]],
  ["a pre-release", "release", { action: "prereleased" }, ["New pre-release"]],
  ["a draft of a release", "release", { action: "created" }, []],
  ["a published package", "package", { action: "published" }, ["Package published"]],
  ["an updated package", "package", { action: "updated" }, []],
  ["a changed wiki page", "gollum", { pages: [{ action: "edited" }] }, ["Wiki changed"]],
  ["a fork", "fork", { forkee: { fork: true } }, ["Repository forked"]],
  ["a star", "star", { action: "created" }, ["Repository starred"]],
  ["a star taken back", "star", { action: "deleted" }, []],
  ["a Dependabot alert", "dependabot_alert", { action: "created" }, ["Dependabot alert"]],
  ["a fixed Dependabot alert", "dependabot_alert", { action: "fixed" }, []],
  ["a code scanning alert", "code_scanning_alert", { action: "created" }, ["Code scanning alert"]],
  ["a fixed code scanning alert", "code_scanning_alert", { action: "fixed" }, []],
  ["a secret that is found", "secret_scanning_alert", { action: "created" }, ["Secret found"]],
  ["a resolved secret", "secret_scanning_alert", { action: "resolved" }, []],
  ["a published advisory", "repository_advisory", { action: "published" }, ["Advisory published"]],
  ["a reported advisory", "repository_advisory", { action: "reported" }, []],
  [
    "an edited branch protection rule",
    "branch_protection_rule",
    { action: "edited" },
    ["Branch protection edited"],
  ],
  ["a new branch protection rule", "branch_protection_rule", { action: "created" }, []],
  ["the ping GitHub sends first", "ping", { zen: "Keep it logically awesome." }, []],
];

describe("what T3 Code's webhook lets a GitHub preset start on", () => {
  it.each(GITHUB_DELIVERIES)(
    "R36: %s starts only the presets that ask for it",
    (_what, event, body, starts) => {
      expect(startedBy({ "x-github-event": event }, body)).toEqual([
        BOARD_TRIGGER_ANY_REQUEST_TITLE,
        ...starts,
      ]);
    },
  );

  it("R36: every preset but Any request starts on something GitHub sends to a repository's webhook", () => {
    const started = GITHUB_DELIVERIES.flatMap(([, , , starts]) => starts);

    expect(new Set([BOARD_TRIGGER_ANY_REQUEST_TITLE, ...started])).toEqual(
      new Set(WEBHOOK_PRESETS.map((preset) => preset.title)),
    );
  });

  it("R36: a request of another service starts Any request and no GitHub preset, whatever it says", () => {
    for (const [, , body] of GITHUB_DELIVERIES) {
      expect(startedBy({}, body)).toEqual([BOARD_TRIGGER_ANY_REQUEST_TITLE]);
    }
  });
});

const decodeSent = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Array(BoardEditOperation)),
);

// It hands its arguments back on a descriptor of its own, which stays open in the background, and
// its answer and its exit code are ones the git hook must not pass on.
const ANSWER = "1 run started\n";
const EXIT_CODE = 7;
const PRINTS_ITS_ARGUMENTS = `#!/bin/sh
printf '%s\\0' "$@" >&3
printf '${ANSWER.trimEnd()}\\n'
exit ${EXIT_CODE}
`;
const HOSTILE_NAME = String.raw`it's "my" $HOME\50%`;
const OWN_GIT = {
  extendEnv: true,
  env: {
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_DIR: undefined,
    GIT_INDEX_FILE: undefined,
    GIT_WORK_TREE: undefined,
  },
};

const run = Effect.fnUntraced(function* (
  program: string,
  args: ReadonlyArray<string>,
  cwd: string,
) {
  const handle = yield* ChildProcess.make(program, args, {
    ...OWN_GIT,
    cwd,
    stdin: "ignore",
    additionalFds: { fd3: { type: "output" } },
  });
  const text = <E>(bytes: Stream.Stream<Uint8Array, E>) =>
    Stream.mkString(Stream.decodeText(bytes));
  const [exitCode, printed, received] = yield* Effect.all(
    [handle.exitCode, text(handle.all), text(handle.getOutputFd(3))],
    { concurrency: "unbounded" },
  );
  return { exitCode, printed, received: received.split("\0").slice(0, -1) };
}, Effect.scoped);

// What each cron hands to `sh`. It ends the command at a `%` with no backslash before it and takes
// that backslash away. The cron of macOS also takes one of two backslashes away (`do_command.c`).
const CRONS = [/\\(%)/g, /\\([\\%])/g];
const cronCommands = (line: string) => {
  const command = line.split(" ").slice(5).join(" ");
  expect(command).not.toMatch(/(?<!\\)%/);
  return CRONS.map((escaped) => command.replaceAll(escaped, "$1"));
};

const IDS: ReadonlyArray<readonly [what: string, id: string]> = [
  ["plain letters", "new-pr"],
  ["spaces", "my  new pr"],
  ["a single quote", "it's"],
  ["a double quote", `the "new" pr`],
  ["a variable and commands", "$HOME ${HOME} $(id) `id`"],
  ["percent signs", "100% of 5%"],
  ["backslashes", 'one\\two\\\\three\\"four\\%\\'],
  ["what a shell reads as more than text", "~ * [a] {b,c} # ; & | > < !"],
  ["two lines", "first\nsecond"],
];

describe.skipIf(HostProcess.Platform.defaultValue() === "win32")(
  "what a person copies for a custom Trigger, in a real shell",
  () => {
    it.live.each(IDS)("R47: each text starts the Trigger whose id has %s", ([, text]) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const folder = yield* fs.makeTempDirectoryScoped();
        const program = `${folder}/${HOSTILE_NAME}`;
        yield* fs.writeFileString(program, PRINTS_ITS_ARGUMENTS, { mode: 0o755 });
        const words = ["board", "apply", "--base-dir", program];
        const server: BoardCommandLine = { apply: [program, ...words], workflowsDir: folder };
        const id = BoardStepId.make(text);
        const fired = { type: "trigger.fire", id: text };

        const commands = [
          customTriggerText("command", id, server),
          ...cronCommands(customTriggerText("cron", id, server)),
        ];
        for (const command of commands) {
          const { received, ...answered } = yield* run("sh", ["-c", command], folder);
          expect(answered).toEqual({ exitCode: EXIT_CODE, printed: ANSWER });
          expect(received.slice(0, -1)).toEqual(words);
          expect(decodeSent(received.at(-1))).toEqual([
            { ...fired, runId: expect.stringMatching(/^\d+-\d+$/) },
          ]);
        }

        yield* run("git", ["init", "--quiet"], folder);
        const hooks = `${folder}/.git/hooks`;
        yield* fs.makeDirectory(hooks, { recursive: true });
        yield* fs.writeFileString(
          `${hooks}/post-commit`,
          customTriggerText("gitHook", id, server),
          { mode: 0o755 },
        );
        const author = ["-c", "user.name=Board", "-c", "user.email=board@example.com"];
        const committed = yield* run(
          "git",
          [...author, "commit", "--quiet", "--allow-empty", "--message", "Any"],
          folder,
        );
        const sha = (yield* run("git", ["rev-parse", "HEAD"], folder)).printed.trim();

        expect(committed).toMatchObject({ exitCode: 0, printed: "" });
        expect(committed.received.slice(0, -1)).toEqual(words);
        expect(decodeSent(committed.received.at(-1))).toEqual([
          { ...fired, runId: sha, body: { sha } },
        ]);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    );
  },
);
