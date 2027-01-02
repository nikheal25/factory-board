import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  type Board,
  type BoardCommandLine,
  BoardStepId,
  BoardSubCanvasId,
  type BoardTrigger,
  BoardTriggerOn,
  BoardTriggerType,
  BoardTriggerWorkflowEvent,
} from "@t3tools/contracts/board";
import {
  ScheduledTask,
  type ScheduledTaskUpsertSchedule,
  ScheduledTaskUpsertWebhookFilter,
  type ScheduledTaskWebhookFilter,
} from "@t3tools/contracts/scheduledTask";
import { applyBoardOperations, boardTriggerTaskId, EMPTY_BOARD } from "@t3tools/shared/board";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { webhookFilterDrafts } from "../scheduledTaskWebhook.ts";
import {
  freePlaceInSubCanvas,
  growSubCanvasOperations,
  stepSizeOfKind,
} from "./boardCanvas.logic.ts";
import {
  addTriggerOperations,
  BOARD_TRIGGER_TYPES,
  BOARD_TRIGGER_WORKFLOW_EVENTS,
  type BoardTriggerCustomWay,
  type BoardTriggerFields,
  type BoardTriggerPresetOf,
  changedTriggerFields,
  customTriggerText,
  incompleteTrigger,
  labelsOfText,
  labelsText,
  nameForEvent,
  nameForMode,
  newWorkflowTriggerForm,
  triggerNotWatched,
  triggerOfWorkflowForm,
  triggerOnOfSchedule,
  triggerProjects,
  undoesTriggerOn,
  type WebhookStarter,
  webhookStarter,
  workflowOn,
  type WorkflowTriggerForm,
  workflowTriggerForm,
} from "./boardTriggers.logic.ts";

const decodeFilter = Schema.decodeUnknownSync(ScheduledTaskUpsertWebhookFilter);
const decodeOn = Schema.decodeUnknownSync(BoardTriggerOn);
const decodeTask = Schema.decodeSync(ScheduledTask);

const PRESETS = BOARD_TRIGGER_TYPES.flatMap((offer) =>
  offer.groups.flatMap((group) => group.presets),
);
const presetsOf = <Type extends BoardTriggerType>(type: Type) =>
  PRESETS.filter((preset): preset is BoardTriggerPresetOf<Type> => preset.type === type);

const project = ProjectId.make("project-1");
const HOSTILE_NAME = 'PR "`${x}`" \n../<b>\u{1F680}';

describe("what Add offers for a Trigger", () => {
  it("R46: every type of Trigger is offered once, and never with a preset of another type", () => {
    expect(BOARD_TRIGGER_TYPES.map((offer) => offer.type)).toEqual(BoardTriggerType.literals);
    for (const offer of BOARD_TRIGGER_TYPES) {
      const types = offer.groups.flatMap((group) => group.presets.map((preset) => preset.type));
      expect(new Set(types)).toEqual(new Set([offer.type]));
    }
  });

  it("R46: no two presets share a name, whatever their types", () => {
    const titles = PRESETS.map((preset) => preset.title);

    expect(titles.filter((title, index) => titles.indexOf(title) !== index)).toEqual([]);
  });

  it("R36, R37: a schedule is offered at a time, once and every interval, and one that a script decides", () => {
    const schedules = presetsOf("schedule");

    expect(new Set(schedules.map((preset) => preset.mode))).toEqual(
      new Set(["fixed", "once", "interval"]),
    );
    expect(schedules.filter((preset) => preset.gateScript !== undefined)).toHaveLength(1);
  });

  it("R46: every event a workflow Trigger waits for is offered, by the name its step shows", () => {
    const named = (event: BoardTriggerWorkflowEvent) =>
      BOARD_TRIGGER_WORKFLOW_EVENTS.find((each) => each.event === event)?.title;

    expect(presetsOf("workflow").map((preset) => preset.event)).toEqual(
      BoardTriggerWorkflowEvent.literals,
    );
    for (const preset of presetsOf("workflow")) expect(named(preset.event)).toBe(preset.title);
  });

  it("R1: every filter a webhook preset starts with is one T3 Code's webhook takes", () => {
    for (const filter of presetsOf("webhook").flatMap((preset) => preset.filters)) {
      expect(decodeFilter(filter)).toEqual(filter);
    }
  });
});

const serverAt = (folder: string): BoardCommandLine => ({
  apply: [`/opt/${folder}/node`, "bin.ts", "board", "apply", "--base-dir", `/home/${folder}/.t3`],
  workflowsDir: `/home/${folder}/.t3/workflows`,
});

// What the shell makes of the command, the crontab line and the git hook is proved in a real one:
// apps/server/src/board/BoardTriggerPresets.test.ts.
describe("what people copy for a custom Trigger", () => {
  it.each([
    {
      home: "an ordinary home",
      server: serverAt("me"),
      shell: "/opt/me/node bin.ts board apply --base-dir /home/me/.t3",
      program: `"/opt/me/node"`,
      words: `["bin.ts","board","apply","--base-dir","/home/me/.t3"]`,
    },
    {
      home: "a space, a quote, a $ and a backslash in the home",
      server: serverAt(String.raw`a b'c$d\e`),
      shell: String.raw`'/opt/a b'"'"'c$d\e/node' bin.ts board apply --base-dir '/home/a b'"'"'c$d\e/.t3'`,
      program: String.raw`"/opt/a b'c$d\\e/node"`,
      words: String.raw`["bin.ts","board","apply","--base-dir","/home/a b'c$d\\e/.t3"]`,
    },
  ])("R47: each text is whole and ready to use with $home", ({ server, shell, program, words }) => {
    const text = (way: BoardTriggerCustomWay) =>
      customTriggerText(way, BoardStepId.make("new-pr"), server);

    expect(text("command")).toBe(
      `${shell} '[{"type":"trigger.fire","id":"new-pr","runId":"'"$(date +%s)-$$"'"}]'`,
    );
    expect(text("cron")).toBe(
      `0 9 * * 1 ${shell} '[{"type":"trigger.fire","id":"new-pr","runId":"'"$(date +\\%s)-$$"'"}]'`,
    );
    expect(text("gitHook")).toBe(`#!/bin/sh
sha=$(git rev-parse HEAD)
${shell} '[{"type":"trigger.fire","id":"new-pr","runId":"'"$sha"'","body":{"sha":"'"$sha"'"}}]' >/dev/null 2>&1 &
`);
    expect(text("workflow")).toBe(`import { execFile } from "node:child_process";
import { promisify } from "node:util";
const { workflow, step, every, Tick } = T3;

workflow(
  "trigger-new-pr",
  // For another trigger, change the payload here too, and both of its names taken from T3 above.
  { version: 1, payload: Tick, triggers: [every("1 hour")] },
  Effect.fn(function* (event, run) {
    const fire = [{ type: "trigger.fire", id: "new-pr", runId: run.id, body: event }];
    yield* step(
      "fire",
      { returns: Schema.String },
      Effect.map(
        Effect.tryPromise(() =>
          promisify(execFile)(${program}, [
            ...${words},
            JSON.stringify(fire),
          ]),
        ),
        ({ stdout }) => stdout,
      ),
    );
  }),
);
`);
  });

  it("R47: the crontab line is one line, also for an id of two lines, and has no two backslashes for cron to take one of", () => {
    const id = BoardStepId.make("first\nsecond\\third\\\\fourth");

    const line = customTriggerText("cron", id, serverAt("me"));

    expect(line).not.toMatch(/\n|\\\\/);
    expect(line).toContain(String.raw`"id":"first\nsecond\u005cthird\u005c\u005cfourth"`);
  });

  it.each([
    ["plain letters", "new-pr"],
    ["a single quote and a space", "it's a pr"],
    ["a double quote", `the "new" pr`],
    ["a template", "${HOME} `id`"],
    ["a path that goes up", "../../new-pr"],
    ["backslashes", "one\\two\\"],
    ["a new line", "first\nsecond"],
  ])(
    "R41, R47: the workflow file starts the Trigger and sends its event with %s in the program, the home and the id",
    (_what, text) => {
      const server = serverAt(text);

      const file = customTriggerText("workflow", BoardStepId.make(text), server);
      const read = (pattern: RegExp): unknown => JSON.parse(pattern.exec(file)?.[1] ?? "null");

      expect(read(/type: "trigger\.fire", id: (".*"), runId: run\.id, body: event /)).toBe(text);
      expect([
        read(/promisify\(execFile\)\((".*"), \[/),
        ...(read(/\.\.\.(\[.*\]),/) as ReadonlyArray<string>),
      ]).toEqual(server.apply);
      // T3 Code loads a workflow by a name of these characters only (WorkflowRuntime.ts).
      expect(read(/workflow\(\s*(".*"),/)).toMatch(/^trigger-[\w.-]+$/);
    },
  );
});

describe("what a Trigger keeps of T3 Code's task form", () => {
  const TIMED: ReadonlyArray<Exclude<ScheduledTaskUpsertSchedule, { type: "webhook" }>> = [
    { type: "interval", everyMs: 900_000 },
    { type: "fixed_time", timeOfDay: "09:00", weekdays: [1, 5] },
    { type: "once", runAt: "2027-03-01T09:30:00.000Z" },
  ];

  it.each(TIMED)(
    "R1, R37: a schedule of type $type is kept as it is, with its gate script",
    (schedule) => {
      const plain = triggerOnOfSchedule(schedule, null);
      const gated = triggerOnOfSchedule(schedule, "./check.sh");

      expect(decodeOn(plain)).toEqual({ type: "schedule", schedule });
      expect(decodeOn(gated)).toEqual({ type: "schedule", schedule, gateScript: "./check.sh" });
    },
  );

  it("R1: a webhook keeps its age, its dedupe keys and its filters, and never the signature's secret", () => {
    const kept = {
      type: "webhook",
      maxDeliveryAgeMinutes: 5,
      dedupe: { replayKey: "{{headers.x-github-delivery}}", coalesceWindowSeconds: 60 },
      filters: [
        { path: "body.action", op: "in", value: ["opened", "reopened"] },
        { path: "body.pull_request", op: "exists" },
      ],
    } as const;
    const signature = {
      header: "x-hub-signature-256",
      encoding: "hex",
      prefix: "sha256=",
      secret: "s",
    } as const;

    expect(decodeOn(triggerOnOfSchedule({ ...kept, signature }, null))).toEqual(kept);
  });

  it("R1: the empty values the form sends to clear a task's own are not kept", () => {
    expect(
      triggerOnOfSchedule(
        { type: "webhook", signature: null, maxDeliveryAgeMinutes: null, dedupe: {}, filters: [] },
        null,
      ),
    ).toEqual({ type: "webhook" });
  });

  it("R46: a gate script is a schedule's, so a webhook keeps none", () => {
    expect(triggerOnOfSchedule({ type: "webhook", signature: null }, "./check.sh")).toEqual({
      type: "webhook",
    });
  });
});

describe("who can start a webhook Trigger", () => {
  const event = (...names: ReadonlyArray<string>): ScheduledTaskWebhookFilter =>
    names.length === 1
      ? { path: "headers.x-github-event", op: "equals", value: names[0]! }
      : { path: "headers.x-github-event", op: "in", value: names };
  const action = (value: string): ScheduledTaskWebhookFilter => ({
    path: "body.action",
    op: "equals",
    value,
  });
  const merged = (...value: ReadonlyArray<string>): ScheduledTaskWebhookFilter => ({
    path: "body.pull_request.merged",
    op: "in",
    value,
  });
  const sender = (
    filter: { op: "equals" | "notEquals"; value: string } | { op: "in"; value: string[] },
  ): ScheduledTaskWebhookFilter => ({ path: "body.sender.login", ...filter });
  const starterOf = (filters: ReadonlyArray<ScheduledTaskWebhookFilter>) =>
    webhookStarter(webhookFilterDrafts(filters));

  it.each([
    ["a pull request is opened", "pullRequest", [event("pull_request"), action("opened")]],
    ["a pull request does anything", "pullRequest", [event("pull_request")]],
    [
      "a review is asked for, as the file of a code owner causes",
      "pullRequest",
      [event("pull_request"), action("review_requested")],
    ],
    ["a pull request is closed unmerged", "pullRequest", [event("pull_request"), merged("false")]],
    [
      "a pull request is closed, merged or not",
      "pullRequest",
      [event("pull_request"), merged("true", "false")],
    ],
    ["a pull request is merged", "event", [event("pull_request"), merged("true")]],
    ["an Actions run ends", "ci", [event("workflow_run"), action("completed")]],
    ["an Actions job ends", "ci", [event("workflow_job")]],
    ["a check ends", "ci", [event("check_run")]],
    ["a check suite ends", "ci", [event("check_suite")]],
    ["a commit status is set", "ci", [event("status")]],
    ["a run or a push happens", "ci", [event("push", "workflow_run")]],
    ["an issue is opened", "issueOrComment", [event("issues"), action("opened")]],
    [
      "an issue is labelled, as an issue form does",
      "issueOrComment",
      [event("issues"), action("labeled")],
    ],
    ["a comment is written", "issueOrComment", [event("issue_comment")]],
    ["a commit is commented on", "issueOrComment", [event("commit_comment")]],
    ["a review is added", "issueOrComment", [event("pull_request_review")]],
    ["something is pushed", "event", [event("push")]],
    ["any request arrives", "request", []],
    ["a request of another service arrives", "request", [action("opened")]],
    [
      "a GitHub event that is not named arrives",
      "request",
      [{ path: "headers.x-github-event", op: "exists" }],
    ],
  ] satisfies ReadonlyArray<[string, WebhookStarter, ReadonlyArray<ScheduledTaskWebhookFilter>]>)(
    "R36: when %s the warning is the one for: %s",
    (_what, starter, filters) => {
      expect(starterOf(filters)).toBe(starter);
    },
  );

  it.each([
    ["one person", sender({ op: "equals", value: "me" })],
    ["some people", sender({ op: "in", value: ["me", "you"] })],
  ])("R36: nothing is warned of once a filter names %s, whatever the event", (_what, named) => {
    for (const asked of [[], [event("pull_request")], [event("workflow_run")], [event("issues")]]) {
      expect(starterOf([...asked, named])).toBeNull();
    }
  });

  it("R36: a filter that only keeps one person out still lets a stranger start it", () => {
    const notMe = sender({ op: "notEquals", value: "me" });

    expect(starterOf([event("pull_request"), notMe])).toBe("pullRequest");
  });

  it("R36: a filter that is still being typed asks for nothing yet, and the others count", () => {
    const [pullRequest, named] = webhookFilterDrafts([
      event("pull_request"),
      sender({ op: "equals", value: "me" }),
    ]);

    expect(webhookStarter([pullRequest!, { ...named!, path: "" }])).toBe("pullRequest");
    expect(webhookStarter([{ ...pullRequest!, path: "" }])).toBe("request");
  });
});

describe("the fields an edit of a Trigger sends", () => {
  const filters = [{ path: "body.action", op: "equals", value: "opened" }] as const;
  const opened: BoardTriggerFields = {
    name: "New PR",
    on: { type: "webhook", maxDeliveryAgeMinutes: 5, filters },
    location: project,
    paused: false,
  };

  it("R25: the same settings written in another order are not a change", () => {
    const reordered = { filters, maxDeliveryAgeMinutes: 5, type: "webhook" } as const;

    expect(changedTriggerFields(opened, { ...opened, on: reordered })).toEqual({});
  });

  it("R25: an edit of what it waits for would undo another client's, and an edit of the rest would not", () => {
    const edited = { on: { type: "webhook" } } as const;
    const elsewhere: BoardTriggerOn = { type: "webhook", filters };

    expect(undoesTriggerOn(opened.on, edited, elsewhere)).toBe(true);
    expect(undoesTriggerOn(opened.on, { name: "Renamed", paused: true }, elsewhere)).toBe(false);
  });

  it("R25: an edit is saved when nobody else changed it, or changed it to the same", () => {
    const edited = { on: { type: "webhook", maxDeliveryAgeMinutes: 9, filters } } as const;
    const asOpened: BoardTriggerOn = { filters, maxDeliveryAgeMinutes: 5, type: "webhook" };
    const same: BoardTriggerOn = { filters, maxDeliveryAgeMinutes: 9, type: "webhook" };

    expect(undoesTriggerOn(opened.on, edited, asOpened)).toBe(false);
    expect(undoesTriggerOn(opened.on, edited, same)).toBe(false);
  });
});

describe("what is missing in a Trigger", () => {
  it.each([
    ["an empty name", "", project],
    ["a blank name", " \n\t", project],
    ["no project", "Nightly", null],
    ["a project that was deleted", "Nightly", ProjectId.make("deleted")],
  ])("R49: every type with a project refuses %s in the same words", (_what, name, location) => {
    for (const type of ["webhook", "schedule", "workflow"] as const) {
      expect(incompleteTrigger({ type, name, location }, [{ id: project }])).toEqual([
        { title: "Trigger is incomplete", description: "Add a name and a project." },
      ]);
    }
  });

  it("R49: a name and a project of the environment are enough", () => {
    for (const type of ["webhook", "schedule", "workflow"] as const) {
      const complete = { type, name: HOSTILE_NAME, location: project };
      expect(incompleteTrigger(complete, [{ id: project }])).toEqual([]);
    }
  });

  it("R47: a custom Trigger needs a name and no project", () => {
    const custom = { type: "custom", location: null } as const;

    expect(incompleteTrigger({ ...custom, name: HOSTILE_NAME }, [])).toEqual([]);
    for (const name of ["", "  "]) {
      expect(incompleteTrigger({ ...custom, name }, [])).toEqual([
        { title: "Trigger is incomplete", description: "Add a name." },
      ]);
    }
  });
});

describe("the name of a Trigger while its dialog is open", () => {
  const SCHEDULES = presetsOf("schedule");
  const WORKFLOWS = presetsOf("workflow");
  const ofMode = (mode: "fixed" | "once" | "interval") =>
    SCHEDULES.find((each) => each.mode === mode && each.gateScript === undefined)!.title;
  const TYPED = ["Nightly", "", "  ", HOSTILE_NAME, `${ofMode("fixed")}!`];

  it("R46: a preset's name follows the schedule mode, also the name of the script preset", () => {
    for (const opened of SCHEDULES) {
      for (const mode of ["fixed", "once", "interval"] as const) {
        expect(nameForMode(opened.title, mode)).toBe(ofMode(mode));
      }
    }
  });

  it("R46: a preset's name follows the workflow event", () => {
    for (const opened of WORKFLOWS) {
      for (const picked of WORKFLOWS) {
        expect(nameForEvent(opened.title, picked.event)).toBe(picked.title);
      }
    }
  });

  it("R46: a name that was typed stays as it was typed", () => {
    for (const name of TYPED) {
      expect(nameForMode(name, "once")).toBe(name);
      expect(nameForEvent(name, "issues")).toBe(name);
    }
  });

  it("R46: a preset of another type is a typed name, and a mode no preset has changes nothing", () => {
    expect(nameForMode(WORKFLOWS[0]!.title, "once")).toBe(WORKFLOWS[0]!.title);
    expect(nameForEvent(ofMode("once"), "issues")).toBe(ofMode("once"));
    expect(nameForMode(ofMode("once"), "webhook")).toBe(ofMode("once"));
  });

  it("R46: the name is compared and given in the owner's language", () => {
    const translated = (text: string) => `~${text}~`;
    const m = ((text: string) => translated(text)) as Parameters<typeof nameForMode>[2];

    expect(nameForMode(translated(ofMode("fixed")), "once", m)).toBe(translated(ofMode("once")));
    expect(nameForMode(ofMode("fixed"), "once", m)).toBe(ofMode("fixed"));
  });
});

describe("the projects a Trigger can be given", () => {
  const HERE = EnvironmentId.make("here");
  const offered = (id: string, rest: { pinnedAt?: string; archivedAt?: string } = {}) => ({
    id: ProjectId.make(id),
    environmentId: HERE,
    ...rest,
  });
  const DAY = "2027-01-01T00:00:00.000Z";
  const ids = (projects: ReadonlyArray<{ readonly id: ProjectId }>) => projects.map(({ id }) => id);

  it("R40: pinned ones are first, and the rest keep their order", () => {
    const all = [offered("b"), offered("a"), offered("pinned", { pinnedAt: DAY }), offered("c")];

    expect(ids(triggerProjects(all, HERE, [null]))).toEqual(["pinned", "b", "a", "c"]);
  });

  it("R40: an archived one is offered only while the Trigger has it", () => {
    const all = [offered("old", { archivedAt: DAY }), offered("gone", { archivedAt: DAY })];

    expect(ids(triggerProjects(all, HERE, [null, null]))).toEqual([]);
    expect(ids(triggerProjects(all, HERE, [null, ProjectId.make("old")]))).toEqual(["old"]);
  });

  it("R40: a project of another environment is never offered, even when the Trigger names it", () => {
    const all = [{ ...offered("there"), environmentId: EnvironmentId.make("there") }];

    expect(triggerProjects(all, HERE, [ProjectId.make("there")])).toEqual([]);
  });
});

describe("why T3 Code watches for nothing for a Trigger", () => {
  const webhook: BoardTriggerOn = { type: "webhook" };
  const schedule: BoardTriggerOn = {
    type: "schedule",
    schedule: { type: "interval", everyMs: 900_000 },
  };
  const RUN_AT = "2026-12-01T09:00:00.000Z";
  const once: BoardTriggerOn = { type: "schedule", schedule: { type: "once", runAt: RUN_AT } };
  const workflow: BoardTriggerOn = { type: "workflow", event: "pullRequests" };
  const custom: BoardTriggerOn = { type: "custom" };

  const triggerOf = (on: BoardTriggerOn, changed: Partial<BoardTrigger> = {}) => ({
    id: BoardStepId.make("nightly"),
    location: project,
    paused: false,
    on,
    ...changed,
  });
  const WATCHING = decodeTask({
    id: boardTriggerTaskId(BoardStepId.make("nightly")),
    title: "Nightly",
    prompt: "Nightly",
    enabled: true,
    schedule: { type: "interval", everyMs: 900_000 },
    projectId: project,
    threadId: null,
    workspaceStrategy: { type: "root" },
    modelSelection: { instanceId: "codex", model: "gpt-5" },
    runtimeMode: "full-access",
    interactionMode: "default",
    createdBy: "user",
    creationSource: "web",
    createdAt: "2027-01-01T00:00:00.000Z",
    updatedAt: "2027-01-01T00:00:00.000Z",
    nextRunAt: "2027-01-02T00:15:00.000Z",
    lastRunAt: null,
    lastRunStatus: "never",
    lastRunError: null,
    runCount: 0,
  });
  const LISTENING: ScheduledTask = {
    ...WATCHING,
    schedule: { type: "webhook", signature: null },
    nextRunAt: null,
  };
  const SWITCHED_OFF: ScheduledTask = { ...WATCHING, enabled: false, nextRunAt: null };
  const TIME_HAS_PASSED: ScheduledTask = {
    ...WATCHING,
    schedule: { type: "once", runAt: RUN_AT },
    nextRunAt: null,
  };
  const BLOCKED: ScheduledTask = { ...WATCHING, blockedByPolicy: "Webhooks are turned off." };
  const ANOTHER: ScheduledTask = {
    ...WATCHING,
    id: boardTriggerTaskId(BoardStepId.make("nightly-2")),
  };

  it.each([
    { on: webhook, location: null, workflows: false, because: "noProject" },
    { on: webhook, location: null, workflows: true, because: "noProject" },
    { on: webhook, location: project, workflows: false, because: null },
    { on: webhook, location: project, workflows: true, because: null },
    { on: schedule, location: null, workflows: false, because: "noProject" },
    { on: schedule, location: null, workflows: true, because: "noProject" },
    { on: schedule, location: project, workflows: false, because: null },
    { on: schedule, location: project, workflows: true, because: null },
    { on: workflow, location: null, workflows: false, because: "noProject" },
    { on: workflow, location: null, workflows: true, because: "noProject" },
    { on: workflow, location: project, workflows: false, because: "workflowsOff" },
    { on: workflow, location: project, workflows: true, because: null },
    { on: custom, location: null, workflows: false, because: null },
    { on: custom, location: null, workflows: true, because: null },
    { on: custom, location: project, workflows: false, because: null },
    { on: custom, location: project, workflows: true, because: null },
  ])(
    "R36, R46: $on.type with project $location and Workflows on: $workflows gives $because while the tasks are not known",
    ({ on, location, workflows, because }) => {
      expect(triggerNotWatched(triggerOf(on, { location }), workflows, null)).toBe(because);
    },
  );

  it("R36: a schedule whose task has a next run is watched, among the tasks of other Triggers", () => {
    expect(triggerNotWatched(triggerOf(schedule), true, [ANOTHER, WATCHING])).toBeNull();
  });

  it("R36: a webhook is watched although its task has no next run", () => {
    expect(triggerNotWatched(triggerOf(webhook), true, [LISTENING])).toBeNull();
  });

  it.each([webhook, schedule])(
    "R36: a $type Trigger that T3 Code has no task for is not scheduled, whatever other tasks there are",
    (on) => {
      expect(triggerNotWatched(triggerOf(on), true, [])).toBe("notScheduled");
      expect(triggerNotWatched(triggerOf(on), true, [ANOTHER])).toBe("notScheduled");
    },
  );

  it.each([
    [webhook, LISTENING],
    [schedule, WATCHING],
  ])("R36: a $type Trigger whose task is switched off in Settings is not scheduled", (on, task) => {
    expect(triggerNotWatched(triggerOf(on), true, [{ ...task, enabled: false }])).toBe(
      "notScheduled",
    );
  });

  it.each([
    ["at its time", RUN_AT, "succeeded"],
    ["late, as after the server was off", "2026-12-02T10:00:00.000Z", "succeeded"],
    ["and is still running", RUN_AT, "running"],
  ] as const)("R36: a Once that ran %s is done, so nothing is said", (_what, lastRunAt, status) => {
    const ran = { ...TIME_HAS_PASSED, lastRunAt, lastRunStatus: status, runCount: 1 };

    expect(triggerNotWatched(triggerOf(once), true, [ran])).toBeNull();
    expect(triggerNotWatched(triggerOf(once), true, [{ ...ran, enabled: false }])).toBeNull();
  });

  it.each([
    ["never ran", null, "never"],
    ["ran only by hand, before its time", "2026-11-30T09:00:00.000Z", "succeeded"],
    ["failed at its time", RUN_AT, "failed"],
  ] as const)(
    "R36: a Once whose time has passed and that %s is not scheduled",
    (_what, lastRunAt, lastRunStatus) => {
      const passed = { ...TIME_HAS_PASSED, lastRunAt, lastRunStatus };

      expect(triggerNotWatched(triggerOf(once), true, [passed])).toBe("notScheduled");
    },
  );

  it.each([webhook, schedule])(
    "R36: a $type Trigger whose task a policy blocks says so, also when the task is off",
    (on) => {
      expect(triggerNotWatched(triggerOf(on), true, [BLOCKED])).toBe("blockedByPolicy");
      expect(
        triggerNotWatched(triggerOf(on), true, [{ ...BLOCKED, enabled: false, nextRunAt: null }]),
      ).toBe("blockedByPolicy");
    },
  );

  it.each([webhook, schedule])(
    "R36: a $type Trigger with no project says that first, not that it has no task",
    (on) => {
      expect(triggerNotWatched(triggerOf(on, { location: null }), true, [])).toBe("noProject");
    },
  );

  it("R46: a workflow and a custom Trigger have no scheduled task, so a missing one is not said", () => {
    expect(triggerNotWatched(triggerOf(workflow), true, [])).toBeNull();
    expect(triggerNotWatched(triggerOf(custom), true, [])).toBeNull();
  });

  it.each([webhook, schedule, workflow, custom])(
    "R39: a paused $type Trigger says nothing more than that it is paused",
    (on) => {
      const paused = triggerOf(on, { paused: true });

      expect(triggerNotWatched({ ...paused, location: null }, false, null)).toBeNull();
      for (const tasks of [[], [SWITCHED_OFF], [BLOCKED]]) {
        expect(triggerNotWatched(paused, false, tasks)).toBeNull();
      }
    },
  );
});

describe("what a workflow Trigger's dialog holds", () => {
  it.each([
    ["nothing", "", []],
    ["only spaces", "   ", []],
    ["only commas", ", ,,", []],
    ["spaces around each label", "  bug ,help wanted ", ["bug", "help wanted"]],
    ["one label twice", "bug, p1,bug", ["bug", "p1"]],
    ["two cases of one word", "Bug, bug", ["Bug", "bug"]],
    [
      "marks a shell or a script reads",
      `it's "urgent", \${x}, $(id)`,
      [`it's "urgent"`, "${x}", "$(id)"],
    ],
  ])("R46: a text that holds %s gives each label once and none empty", (_what, text, labels) => {
    expect(labelsOfText(text)).toEqual(labels);
  });

  it("R1: a pull request takes no labels, as T3 Code's trigger for one takes none", () => {
    expect(workflowOn("pullRequests", "bug", " crash ")).toEqual({
      type: "workflow",
      event: "pullRequests",
      query: "crash",
    });
  });

  it.each([
    ["nothing", "", "", {}],
    ["only spaces and commas", " , ", "  \n", {}],
    ["labels", "bug, p1", "", { labels: ["bug", "p1"] }],
    ["a query", "", " crash on start ", { query: "crash on start" }],
    ["both", "bug", "crash", { labels: ["bug"], query: "crash" }],
  ])(
    "R46: a new issue asked for with %s waits for that and nothing empty",
    (_what, labels, query, asked) => {
      const on = workflowOn("issues", labels, query);

      expect(on).toEqual({ type: "workflow", event: "issues", ...asked });
      expect(decodeOn(on)).toEqual(on);
    },
  );

  it.each([
    {},
    { labels: ["bug", "help wanted"] },
    { query: "crash" },
    { labels: ["a, b", " spaced "] },
  ])(
    "R46: an issue Trigger that asks for %j is not changed by opening its dialog and saving it",
    (asked: { readonly labels?: ReadonlyArray<string>; readonly query?: string }) => {
      const opened = labelsText(asked.labels);

      expect(workflowOn("issues", opened, asked.query ?? "", asked.labels)).toEqual({
        type: "workflow",
        event: "issues",
        ...asked,
      });
    },
  );

  it("R46: labels that were edited are read from the text, not kept from before", () => {
    expect(workflowOn("issues", "a, b, c", "", ["a, b"])).toEqual({
      type: "workflow",
      event: "issues",
      labels: ["a", "b", "c"],
    });
  });

  it("R46: labels that were all taken out leave none, whatever was there before", () => {
    expect(workflowOn("issues", "", "", ["bug"])).toEqual({ type: "workflow", event: "issues" });
  });
});

describe("the dialog of a workflow Trigger", () => {
  type WorkflowTrigger = Parameters<typeof workflowTriggerForm>[0];
  const onBoard = (on: WorkflowTrigger["on"], location: BoardTrigger["location"] = project) => ({
    name: "New issues",
    location,
    paused: false,
    on,
  });
  const BUGS = onBoard({ type: "workflow", event: "issues", labels: ["bug", "help wanted"] });

  it.each([
    ["an issue with any label", onBoard({ type: "workflow", event: "issues" })],
    ["an issue with labels", BUGS],
    [
      "a label with a comma and hostile text",
      onBoard({ type: "workflow", event: "issues", labels: ["a, b", '"`${x}`'] }),
    ],
    [
      "a pull request with a query",
      onBoard({ type: "workflow", event: "pullRequests", query: 'fix "the" thing' }),
    ],
    ["no project", onBoard({ type: "workflow", event: "pullRequests" }, null)],
  ])("R38: %s is not changed by opening the dialog and saving it", (_what, trigger) => {
    expect(triggerOfWorkflowForm(workflowTriggerForm(trigger))).toEqual(trigger);
  });

  it("R46: a new one holds what its preset asks, in the project it is given, and is not paused", () => {
    for (const each of presetsOf("workflow")) {
      for (const location of [project, null]) {
        expect(triggerOfWorkflowForm(newWorkflowTriggerForm(each, each.title, location))).toEqual({
          name: each.title,
          on: { type: "workflow", event: each.event },
          location,
          paused: false,
        });
      }
    }
  });

  it("R46: a pull request takes no labels, and they are back when the event is an issue again", () => {
    const switched: WorkflowTriggerForm = { ...workflowTriggerForm(BUGS), event: "pullRequests" };

    expect(triggerOfWorkflowForm(switched).on).toEqual({ type: "workflow", event: "pullRequests" });
    expect(triggerOfWorkflowForm({ ...switched, event: "issues" }).on).toEqual(BUGS.on);
  });

  it("R25: an edit sends only the field that was changed, and nothing when none was", () => {
    const form = workflowTriggerForm(BUGS);
    const sent = (changed: Partial<typeof form>) =>
      changedTriggerFields(
        triggerOfWorkflowForm(form),
        triggerOfWorkflowForm({ ...form, ...changed }),
      );

    expect(sent({})).toEqual({});
    expect(sent({ name: " New issues " })).toEqual({});
    expect(sent({ paused: true })).toEqual({ paused: true });
    expect(sent({ query: "crash" })).toEqual({ on: { ...BUGS.on, query: "crash" } });
  });
});

describe("putting a new Trigger on the Board", () => {
  const ci = {
    id: BoardSubCanvasId.make("ci"),
    name: "CI",
    x: 100,
    y: 100,
    width: 620,
    height: 100,
    colour: null,
  };
  const held = (
    on: BoardTriggerOn,
  ): Pick<BoardTrigger, "id" | "name" | "on" | "location" | "paused"> => ({
    id: BoardStepId.make("nightly"),
    name: `it's "nightly"`,
    on,
    location: project,
    paused: false,
  });
  const custom = held({ type: "custom" });
  const outside = { at: { x: -40.5, y: 1e6 }, subCanvasId: null, before: [] };
  const board: Board = { ...EMPTY_BOARD, subCanvases: [ci] };

  it.each<readonly [BoardTriggerOn["type"], BoardTriggerOn]>([
    ["webhook", { type: "webhook", filters: [{ path: "body.action", op: "exists" }] }],
    [
      "schedule",
      {
        type: "schedule",
        schedule: { type: "interval", everyMs: 900_000 },
        gateScript: "./check.sh",
      },
    ],
    ["workflow", { type: "workflow", event: "issues", labels: ["bug"] }],
    ["custom", { type: "custom" }],
  ])("R36, R46: a %s Trigger is on the Board as it was set up, at its place", (_type, on) => {
    const result = applyBoardOperations(board, addTriggerOperations(outside, held(on)));

    expect(result.applied).toEqual([true]);
    expect(result.board.steps).toEqual([
      { kind: "trigger", x: -40.5, y: 1e6, subCanvasId: null, ...held(on) },
    ]);
  });

  it("R37, R38: a Trigger set up paused and with no project is added that way", () => {
    const waiting = { ...custom, paused: true, location: null };

    const result = applyBoardOperations(board, addTriggerOperations(outside, waiting));

    expect(result.board.steps).toMatchObject([{ id: "nightly", paused: true, location: null }]);
  });

  it("R24: a Sub-canvas with no room grows before the Trigger is put in it", () => {
    const size = stepSizeOfKind("trigger");
    const { height, ...at } = freePlaceInSubCanvas(ci, size, []);
    const before = growSubCanvasOperations(board, ci.id, height);

    const operations = addTriggerOperations({ at, subCanvasId: ci.id, before }, custom);
    const result = applyBoardOperations(board, operations);

    expect(operations.map((operation) => operation.type)).toEqual(["subCanvas.update", "step.add"]);
    expect(result.applied).toEqual([true, true]);
    expect(result.board.subCanvases[0]?.height).toBeGreaterThanOrEqual(at.y + size.height - ci.y);
    expect(result.board.steps).toMatchObject([{ ...at, subCanvasId: "ci" }]);
  });

  it("R39: a Trigger for a Sub-canvas that is gone is refused, and the Board is unchanged", () => {
    const operations = addTriggerOperations(
      { ...outside, subCanvasId: BoardSubCanvasId.make("gone") },
      custom,
    );

    const result = applyBoardOperations(board, operations);

    expect(result.applied).toEqual([false]);
    expect(result.board).toBe(board);
  });

  it("R39: the same Trigger sent twice is on the Board once, as it was first", () => {
    const first = applyBoardOperations(board, addTriggerOperations(outside, custom)).board;

    const again = applyBoardOperations(
      first,
      addTriggerOperations({ ...outside, at: { x: 0, y: 0 } }, { ...custom, name: "Other" }),
    );

    expect(again.applied).toEqual([false]);
    expect(again.board).toBe(first);
  });
});
