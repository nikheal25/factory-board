import { BoardStepId } from "@t3tools/contracts/board";
import { ScheduledTaskUpsertWebhookFilter } from "@t3tools/contracts/scheduledTask";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  BOARD_HOOK_KINDS,
  hookBashCommand,
  hookCodeOf,
  hookCodeText,
  hookCronLine,
  hookTriggerOfSchedule,
  hookWorkflowFile,
  hookWorkflowName,
} from "./boardHooks.logic.ts";

const commandLine = {
  apply: [
    "/usr/local/bin/node",
    "/home/user/my app/bin.ts",
    "board",
    "apply",
    "--base-dir",
    "/home/user/.t3",
  ],
  workflowsDir: "/home/user/.t3/workflows",
};
const id = BoardStepId.make("new-pr");
const kinds = BOARD_HOOK_KINDS.flatMap((group) => group.kinds);

describe("R36: the kinds of Hook", () => {
  it("R36: every kind the owner named is in the list, each title once", () => {
    const titles = kinds.map((kind) => kind.title);
    expect(new Set(titles).size).toBe(titles.length);
    expect(titles).toEqual(
      expect.arrayContaining([
        "CI failed",
        "CI passed",
        "Check failed",
        "Deploy failed",
        "Deploy finished",
        "PR opened",
        "PR updated",
        "PR ready",
        "PR labelled",
        "PR merged",
        "Review asked",
        "Review added",
        "Changes asked",
        "Code comment",
        "New comment",
        "Push to main",
        "Issue opened",
        "Issue labelled",
        "New release",
        "Dependabot",
        "Code scanning",
        "Secret found",
        "Webhook",
        "At a time",
        "Once",
        "Every interval",
        "Script",
        "Bash",
        "Cron",
        "New PR",
        "New issue",
        "Workflow file",
      ]),
    );
  });

  it("R1: every filter a kind starts with is one T3 Code's webhook takes", () => {
    const decode = Schema.decodeUnknownSync(ScheduledTaskUpsertWebhookFilter);
    for (const kind of kinds) {
      if (!("form" in kind)) continue;
      for (const filter of kind.form.filters ?? []) expect(decode(filter)).toEqual(filter);
    }
  });

  it("R36: a GitHub kind waits for its event and for what the body says", () => {
    const merged = kinds.find((kind) => kind.title === "PR merged");
    expect(merged !== undefined && "form" in merged ? merged.form : null).toEqual({
      mode: "webhook",
      filters: [
        { path: "headers.x-github-event", op: "equals", value: "pull_request" },
        { path: "body.action", op: "equals", value: "closed" },
        { path: "body.pull_request.merged", op: "equals", value: "true" },
      ],
    });
  });
});

describe("R37: what people copy for a Hook of their own", () => {
  it("R37: the bash command names this server's own program and home, and a new run each time", () => {
    expect(hookBashCommand(id, commandLine)).toBe(
      `/usr/local/bin/node '/home/user/my app/bin.ts' board apply --base-dir /home/user/.t3 '[{"type":"hook.fire","id":"new-pr","runId":"'"$(uuidgen)"'"}]'`,
    );
  });

  it("R37: a quote in an id stays inside the command's quotes", () => {
    expect(hookBashCommand(BoardStepId.make("it's"), { ...commandLine, apply: ["t3"] })).toBe(
      `t3 '[{"type":"hook.fire","id":"it'"'"'s","runId":"'"$(uuidgen)"'"}]'`,
    );
  });

  it("R37: the crontab line is the command on a schedule, with cron's % escaped", () => {
    expect(hookCronLine(id, { ...commandLine, apply: ["/opt/100%/t3", "board", "apply"] })).toBe(
      `0 9 * * 1 /opt/100\\%/t3 board apply '[{"type":"hook.fire","id":"new-pr","runId":"'"$(uuidgen)"'"}]'`,
    );
  });

  it("R37, R41: a workflow file starts the Hook with the run's id and sends what started it", () => {
    const file = hookWorkflowFile("pullRequests", id, "project-1", commandLine);
    expect(file).toContain("const { workflow, step, pullRequests, PullRequest } = T3;");
    expect(file).toContain(
      `{ version: 1, payload: PullRequest, triggers: [pullRequests.opened({ project: "project-1" })] }`,
    );
    expect(file).toContain(
      `const fire = [{ type: "hook.fire", id: "new-pr", runId: run.id, body: event }];`,
    );
    expect(file).toContain(`promisify(execFile)("/usr/local/bin/node", [`);
    expect(file).toContain(
      `...["/home/user/my app/bin.ts","board","apply","--base-dir","/home/user/.t3"],`,
    );
    expect(hookWorkflowFile("issues", id, "project-1", commandLine)).toContain(
      `issues.opened({ project: "project-1" })`,
    );
    expect(hookWorkflowFile("workflow", id, "", commandLine)).toContain(
      `{ version: 1, payload: Tick, triggers: [every("1 hour")] }`,
    );
  });

  it("R37: a workflow is named after its Hook with characters T3 Code loads a file by", () => {
    expect(hookWorkflowName(BoardStepId.make("new pr/1"))).toBe("hook-new-pr-1");
  });

  it("R37: the text to copy follows what the Hook was set up with", () => {
    const hook = { id, location: null };
    expect(hookCodeText("bash", hook, commandLine)).toBe(hookBashCommand(id, commandLine));
    expect(hookCodeText("cron", hook, commandLine)).toBe(hookCronLine(id, commandLine));
    expect(hookCodeOf({ trigger: { type: "command", code: "issues" } })).toBe("issues");
    expect(hookCodeOf({ trigger: { type: "command" } })).toBe("bash");
    expect(hookCodeOf({ trigger: { type: "interval", everyMs: 60_000 } })).toBeNull();
  });
});

describe("R1: a Hook keeps T3 Code's schedule", () => {
  it("R1: a timed schedule is kept as it is", () => {
    expect(hookTriggerOfSchedule({ type: "interval", everyMs: 900_000 })).toEqual({
      type: "interval",
      everyMs: 900_000,
    });
  });

  it("R1: a webhook is kept without its signature, whose secret the Board does not store", () => {
    expect(
      hookTriggerOfSchedule({
        type: "webhook",
        signature: {
          header: "x-hub-signature-256",
          encoding: "hex",
          prefix: "sha256=",
          secret: "s",
        },
        maxDeliveryAgeMinutes: 5,
        dedupe: { replayKey: "{{headers.x-github-delivery}}" },
        filters: [{ path: "body.action", op: "equals", value: "opened" }],
      }),
    ).toEqual({
      type: "webhook",
      maxDeliveryAgeMinutes: 5,
      dedupe: { replayKey: "{{headers.x-github-delivery}}" },
      filters: [{ path: "body.action", op: "equals", value: "opened" }],
    });
  });

  it("R1: the empty values the form sends to clear a task's own are not kept", () => {
    expect(
      hookTriggerOfSchedule({
        type: "webhook",
        signature: null,
        maxDeliveryAgeMinutes: null,
        dedupe: {},
        filters: [],
      }),
    ).toEqual({ type: "webhook" });
  });
});
