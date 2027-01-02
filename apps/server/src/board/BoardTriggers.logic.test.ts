import { ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  type Board,
  type BoardBox,
  BoardBoxId,
  type BoardCommandLine,
  BoardLineId,
  type BoardOperation,
  BoardStepId,
  type BoardSubCanvas,
  BoardSubCanvasId,
  type BoardTriggerOn,
} from "@t3tools/contracts/board";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { type ScheduledTask, ScheduledTaskError } from "@t3tools/contracts/scheduledTask";
import {
  applyBoardOperation,
  boardTriggerTaskId,
  boardTriggerWorkflowFile,
  boardWroteWorkflowFile,
  EMPTY_BOARD,
} from "@t3tools/shared/board";
import * as DateTime from "effect/DateTime";
import { assert, describe, expect, it } from "vite-plus/test";

import { triggerRunId } from "./BoardFlow.logic.ts";
import {
  changesTriggerTasks,
  hasTaskTriggers,
  refusesTriggerTask,
  takenTriggerTask,
  TRIGGER_TASK_PROMPT,
  triggerTaskInput,
  triggerTaskIsStale,
  triggerTaskKey,
  triggerTaskRunKey,
  triggerTaskRuntimeMode,
  triggerWorkflowFile,
  triggerWorkflowFileChangeKey,
  triggerWorkflowFileChanges,
  type WatchedBoardTrigger,
  watchedTriggers,
  whyTriggerStartsNothing,
  workflowFileProblems,
  workflowsStateKey,
} from "./BoardTriggers.logic.ts";

const project = ProjectId.make("project-1");
const otherProject = ProjectId.make("project-2");
const model = { instanceId: ProviderInstanceId.make("claude"), model: "haiku" };
const commandLine: BoardCommandLine = {
  apply: ["t3", "board", "apply"],
  workflowsDir: "/home/.t3/workflows",
};
const id = BoardStepId.make("nightly");
const nightly = { type: "fixed_time", timeOfDay: "02:00" } as const;
const signature = { header: "x-hub-signature-256", encoding: "hex", prefix: "sha256=" } as const;

const on = {
  webhook: { type: "webhook" },
  schedule: { type: "schedule", schedule: nightly },
  workflow: { type: "workflow", event: "pullRequests" },
  custom: { type: "custom" },
} as const satisfies Record<BoardTriggerOn["type"], BoardTriggerOn>;

const trigger = (overrides: Partial<WatchedBoardTrigger> = {}): WatchedBoardTrigger => ({
  kind: "trigger",
  id,
  x: 0,
  y: 0,
  subCanvasId: null,
  name: "Every night",
  on: on.schedule,
  location: project,
  paused: false,
  ...overrides,
});

const inputOf = (
  overrides: Partial<WatchedBoardTrigger>,
  stored?: Pick<ScheduledTask, "schedule">,
) => triggerTaskInput(trigger(overrides), model, stored, "full-access");
const taskOf = (...of: Parameters<typeof inputOf>) =>
  inputOf(...of) ?? assert.fail("T3 Code watches this Trigger with no task");
const fileOf = (overrides: Partial<WatchedBoardTrigger>) =>
  triggerWorkflowFile(trigger(overrides), commandLine);

describe("Which Triggers T3 Code watches for", () => {
  it("R46: a Trigger with a project is watched for, and one with none, a custom one or another step is not", () => {
    const watched = trigger();

    expect(
      watchedTriggers({
        steps: [
          { kind: "start", id: BoardStepId.make("start"), x: 0, y: 0, subCanvasId: null },
          { ...trigger({ id: BoardStepId.make("nowhere") }), location: null },
          trigger({ id: BoardStepId.make("by-script"), on: on.custom }),
          watched,
        ],
      }),
    ).toEqual([watched]);
    expect(watchedTriggers({ steps: [] })).toEqual([]);
  });

  it("R46: each type is watched for by one thing of T3 Code's: a task, a workflow file, or nothing", () => {
    const watchedBy = Object.values(on).map((waitsFor) => ({
      type: waitsFor.type,
      task: inputOf({ on: waitsFor }) !== null,
      followed: hasTaskTriggers({ steps: [trigger({ on: waitsFor })] }),
      file: fileOf({ on: waitsFor }) !== null,
    }));

    expect(watchedBy).toEqual([
      { type: "webhook", task: true, followed: true, file: false },
      { type: "schedule", task: true, followed: true, file: false },
      { type: "workflow", task: false, followed: false, file: true },
      { type: "custom", task: false, followed: false, file: false },
    ]);
  });

  it("R1: T3 Code's tasks are followed for a paused Trigger, and not for one with no project or an empty Board", () => {
    expect(hasTaskTriggers({ steps: [trigger({ paused: true })] })).toBe(true);
    expect(hasTaskTriggers({ steps: [{ ...trigger(), location: null }] })).toBe(false);
    expect(hasTaskTriggers({ steps: [] })).toBe(false);
  });
});

describe("The scheduled task of a webhook or a schedule Trigger", () => {
  it("R1: the task is the Trigger's own: its id, name, project and schedule", () => {
    expect(taskOf({})).toMatchObject({
      id: boardTriggerTaskId(id),
      title: trigger().name,
      prompt: TRIGGER_TASK_PROMPT,
      projectId: project,
      schedule: nightly,
      modelSelection: model,
      enabled: true,
    });
  });

  it("R1: the task has the most access the machine allows, so no agent with less can change it", () => {
    expect(triggerTaskRuntimeMode(undefined)).toBe("full-access");
    expect(triggerTaskRuntimeMode({})).toBe("full-access");
    expect(triggerTaskRuntimeMode({ limits: {} })).toBe("full-access");
    expect(triggerTaskRuntimeMode({ limits: { maxRuntimeMode: "auto" } })).toBe("auto");
    expect(triggerTaskInput(trigger(), model, undefined, "approval-required")?.runtimeMode).toBe(
      "approval-required",
    );
  });

  it("R37: a schedule's script goes with its task, and one without clears what T3 Code held", () => {
    const script = "test \"$(git log -1 --format=%an)\" = 'me' && echo `date`\nexit 0";

    expect(taskOf({ on: { ...on.schedule, gateScript: script } }).gateScript).toBe(script);
    expect(taskOf({}).gateScript).toBeNull();
    expect(taskOf({ on: on.webhook }).gateScript).toBeNull();
  });

  it("R36: what a webhook is set to reaches T3 Code as it was set, its filters in order", () => {
    const settings = {
      filters: [
        { path: "headers.x-github-event", op: "equals", value: "pull_request" },
        { path: "body.action", op: "in", value: ["opened", "reopened"] },
        { path: "query.ref", op: "exists" },
      ],
      maxDeliveryAgeMinutes: 30,
      dedupe: {
        replayKey: "{{headers.x-github-delivery}}",
        coalesceKey: "{{body.pull_request.number}}",
        coalesceWindowSeconds: 10,
      },
    } as const;

    expect(taskOf({ on: { type: "webhook", ...settings } }).schedule).toStrictEqual({
      type: "webhook",
      signature: null,
      ...settings,
    });
  });

  it("R36: what a webhook Trigger has none of is cleared, as T3 Code keeps what it is not told of", () => {
    expect(taskOf({ on: on.webhook }).schedule).toStrictEqual({
      type: "webhook",
      signature: null,
      maxDeliveryAgeMinutes: null,
      dedupe: {},
      filters: [],
    });
  });

  it("R36: the signature set in T3 Code stays with a webhook, and with nothing else", () => {
    const signed = { schedule: { type: "webhook", signature } } as const;

    expect(taskOf({ on: on.webhook }, signed).schedule).toMatchObject({ signature });
    expect(taskOf({ on: on.webhook }, { schedule: nightly }).schedule).toMatchObject({
      signature: null,
    });
    expect(taskOf({ on: on.schedule }, signed).schedule).toStrictEqual(nightly);
  });

  it("R36: a paused Trigger differs from the same one not paused only in that its task is off", () => {
    for (const waitsFor of [on.webhook, on.schedule]) {
      expect(taskOf({ on: waitsFor, paused: true })).toStrictEqual({
        ...taskOf({ on: waitsFor }),
        enabled: false,
      });
    }
  });
});

describe("When a Trigger's task is written to T3 Code", () => {
  const webhook = taskOf({ on: on.webhook });
  const signed = { ...webhook, schedule: { ...webhook.schedule, signature } };
  const scheduled = taskOf({ on: { ...on.schedule, gateScript: "test -f ready" } });
  const key = triggerTaskKey(webhook);

  it("R36: a webhook's signature is T3 Code's, so it makes no other task of it", () => {
    expect(triggerTaskKey(signed)).toBe(key);
  });

  it("R36: the model is not the Board's to decide, so another one makes no other task", () => {
    const withAnother = { ...webhook, modelSelection: { ...model, model: "opus" } };

    expect(triggerTaskKey(withAnother)).toBe(key);
  });

  it.each([
    ["name", webhook, { title: "Another name" }],
    ["prompt", webhook, { prompt: "Say hello" }],
    ["chat", webhook, { threadMode: "continue" }],
    ["workspace", webhook, { workspaceStrategy: { type: "worktree", baseRef: "main" } }],
    ["access", webhook, { runtimeMode: "approval-required" }],
    ["interaction mode", webhook, { interactionMode: "plan" }],
    ["pause", webhook, { enabled: false }],
    ["project", webhook, { projectId: otherProject }],
    ["type", webhook, { schedule: nightly }],
    [
      "filter",
      webhook,
      { schedule: { ...webhook.schedule, filters: [{ path: "body.action", op: "exists" }] } },
    ],
    ["time", scheduled, { schedule: { ...nightly, timeOfDay: "03:00" } }],
    ["script", scheduled, { gateScript: "test -f other" }],
  ])("R36: another %s makes another task", (_what, task, change) => {
    expect(triggerTaskKey({ ...task, ...change } as typeof task)).not.toBe(triggerTaskKey(task));
  });

  it("R37: T3 Code leaves out the script of a task with none, which is the same task", () => {
    const { gateScript: _none, ...stored } = webhook;

    expect(triggerTaskKey(stored)).toBe(key);
  });

  const written = { wanted: key, stored: key };
  const refused = { wanted: key, stored: null };
  it.each([
    ["not written since the server started", undefined, webhook, true],
    ["written for what the Trigger no longer asks for", { ...written, wanted: "" }, webhook, true],
    ["changed in T3 Code", written, { ...webhook, title: "Renamed there" }, true],
    ["deleted in T3 Code", written, undefined, true],
    ["refused, and in T3 Code now", refused, webhook, true],
    ["as it was written", written, webhook, false],
    ["signed in T3 Code", written, signed, false],
    ["refused, and still not in T3 Code", refused, undefined, false],
  ])("R36: whether a task is written that is %s", (_which, taken, stored, stale) => {
    expect(triggerTaskIsStale(taken, key, stored)).toBe(stale);
  });

  it("R40: a task T3 Code took as it was asked for is not written again, in whatever form T3 Code stored it", () => {
    const stored = { ...signed, title: webhook.title.toUpperCase() };
    const taken = takenTriggerTask(webhook, stored) ?? undefined;

    expect(taken).toBeDefined();
    expect(triggerTaskIsStale(taken, key, stored)).toBe(false);
  });

  it.each([true, false])(
    "R36: a task T3 Code took but left switched %s, as someone had just set it, is asked for again",
    (enabled) => {
      const asked = { ...webhook, enabled: !enabled };

      expect(takenTriggerTask(asked, { ...asked, enabled })).toBeNull();
    },
  );

  it("R36: T3 Code refuses a task when its error has no cause, and one it could not store is asked for again", () => {
    const message = "Pick a time in the future.";

    expect(refusesTriggerTask(new ScheduledTaskError({ message }))).toBe(true);
    expect(refusesTriggerTask(new ScheduledTaskError({ message, cause: "disk full" }))).toBe(false);
  });
});

describe("Why a run of a Trigger's task can start nothing", () => {
  const request = { method: "POST", path: "", query: "", headers: {}, bodyText: "{}" };
  const line = { id: BoardLineId.make("nightly>review"), from: id, to: BoardBoxId.make("review") };
  const why = (
    overrides: Partial<WatchedBoardTrigger>,
    run: Partial<Parameters<typeof whyTriggerStartsNothing>[2]> = {},
    lines: Board["lines"] = [line],
  ) =>
    whyTriggerStartsNothing({ boxes: [], steps: [trigger(overrides)], lines }, id, {
      request: null,
      byHand: false,
      ...run,
    });
  const paused = "The Trigger is paused.";
  const anotherType = "The Trigger now waits for something else, so this started nothing.";

  it("R36: a schedule whose time came and a webhook that got its request start their steps", () => {
    expect(why({})).toBeNull();
    expect(why({ on: on.webhook }, { request })).toBeNull();
  });

  it.each([
    ["a time that came", on.webhook, null],
    ["a time that came", on.workflow, null],
    ["a time that came", on.custom, null],
    ["a request", on.schedule, request],
    ["a request", on.workflow, request],
    ["a request", on.custom, request],
  ])("R46: %s starts nothing for a Trigger that is now %j, also by hand", (_what, now, sent) => {
    for (const byHand of [false, true]) {
      expect(why({ on: now }, { request: sent, byHand })).toBe(anotherType);
    }
  });

  it("R36: a paused Trigger starts only by hand", () => {
    expect(why({ paused: true })).toBe(paused);
    expect(why({ paused: true, on: on.webhook }, { request })).toBe(paused);
    expect(why({ paused: true }, { byHand: true })).toBeNull();
  });

  it("R36: a Trigger with no Line of its own starts nothing, also by hand", () => {
    const ofAnother = { ...line, from: BoardStepId.make("another") };
    const reason = "The Trigger has no Line, so it started nothing.";

    expect(why({}, {}, [])).toBe(reason);
    expect(why({}, { byHand: true }, [ofAnother])).toBe(reason);
  });

  it("R39: a run for a Trigger that is gone, or for a step that is none, starts nothing", () => {
    const start = { kind: "start", id, x: 0, y: 0, subCanvasId: null } as const;
    const run = { request: null, byHand: true };
    const reason = "The Trigger is no longer on the Board.";

    expect(whyTriggerStartsNothing(EMPTY_BOARD, id, run)).toBe(reason);
    expect(whyTriggerStartsNothing({ ...EMPTY_BOARD, steps: [start] }, id, run)).toBe(reason);
  });
});

describe("The workflow file of a workflow Trigger", () => {
  const issues = { type: "workflow", event: "issues" } as const;
  const sourceOf = (overrides: Partial<WatchedBoardTrigger>) => fileOf(overrides)?.source;

  it("R46: the file has the Trigger's own name and begins with the Board's mark", () => {
    const { file, source } = fileOf({ on: on.workflow }) ?? assert.fail("the Trigger has no file");

    expect(file).toBe(boardTriggerWorkflowFile(id));
    expect(boardWroteWorkflowFile(file, source)).toBe(true);
  });

  it("R36: a paused workflow Trigger has no file, so T3 Code asks the host nothing for it", () => {
    expect(fileOf({ on: on.workflow, paused: true })).toBeNull();
  });

  it("R46: the words, the labels, the event and the project each make another file", () => {
    const sources = [
      sourceOf({ on: issues }),
      sourceOf({ on: { ...issues, query: "crash" } }),
      sourceOf({ on: { ...issues, labels: ["crash"] } }),
      sourceOf({ on: on.workflow }),
      sourceOf({ on: issues, location: otherProject }),
    ];

    expect(new Set(sources).size).toBe(sources.length);
  });
});

describe("When a workflow file is written to T3 Code", () => {
  const file = boardTriggerWorkflowFile(id);
  const another = "release.ts";
  const ofFile = { message: "It does not load.", file };
  const ofAnother = { message: "It is not loaded.", file: another };
  const ofNone = { message: "The workflow engine did not start." };

  const own = fileOf({ on: on.workflow }) ?? assert.fail("the Trigger has no file");
  const older = fileOf({ on: { type: "workflow", event: "issues" } })?.source ?? "";
  const byPerson = "// My own workflow.\n";
  const changesOf = (wanted: ReadonlyArray<typeof own>, held: Record<string, string>) =>
    triggerWorkflowFileChanges(
      wanted,
      Object.entries(held).map(([name, source]) => ({ name, source })),
    );
  const save = { type: "save", ...own };
  const leave = { type: "leave", trigger: id, file };
  const remove = { type: "remove", file };

  it.each([
    ["not there", {}, [save]],
    ["as the Trigger wants it", { [file]: own.source }, []],
    ["what the Trigger wanted before", { [file]: older }, [save]],
    ["changed by a person", { [file]: `${own.source}${byPerson}` }, [save]],
    ["a file a person wrote", { [file]: byPerson }, [leave]],
    ["the Trigger's, without the mark", { [file]: own.source.slice(1) }, [leave]],
    ["one T3 Code could not read", { [file]: "" }, [leave]],
  ])("R46: what is done for a workflow Trigger whose file is %s", (_which, held, changes) => {
    expect(changesOf([own], held)).toEqual(changes);
  });

  it.each([
    ["the Board's own", { [file]: own.source }, [remove]],
    ["the Board's own, changed by a person", { [file]: `${own.source}${byPerson}` }, [remove]],
    ["one a person wrote", { [file]: byPerson }, []],
    ["a copy of it under another name", { [another]: own.source }, []],
    ["not there", {}, []],
  ])("R46: what is done when no Trigger wants a file that is %s", (_which, held, changes) => {
    expect(changesOf([], held)).toEqual(changes);
  });

  it.each([
    ["was taken has only its own problems", true, [ofAnother, ofFile, ofNone], [ofFile]],
    ["was taken has none when they are all of others", true, [ofAnother, ofNone], []],
    ["was refused has every one", false, [ofAnother, ofFile, ofNone], [ofAnother, ofFile, ofNone]],
  ])("R46: a file that %s", (_which, changed, problems, its) => {
    expect(workflowFileProblems(file, { changed, problems })).toEqual(its);
  });

  it("R46: a refused file is tried again when T3 Code's runs, workflows or problems change, and not for what else a file says", () => {
    const counts = { needsYou: 0, active: 1, total: 3 };
    const held = { name: another, source: "a", workflows: ["release@1"], problems: [] };
    const stored = { files: [held], problems: [] };
    const state = workflowsStateKey(counts, stored);

    expect(workflowsStateKey({ ...counts }, structuredClone(stored))).toBe(state);
    expect(workflowsStateKey(counts, { ...stored, files: [{ ...held, source: "b" }] })).toBe(state);
    for (const other of [
      workflowsStateKey(counts, { ...stored, files: [{ ...held, workflows: ["deploy@1"] }] }),
      workflowsStateKey(counts, { ...stored, files: [{ ...held, workflows: [] }] }),
      workflowsStateKey(null, stored),
      workflowsStateKey({ ...counts, needsYou: 1 }, stored),
      workflowsStateKey({ ...counts, active: 0 }, stored),
      workflowsStateKey({ ...counts, total: 4 }, stored),
      workflowsStateKey(counts, { ...stored, problems: [ofNone] }),
      workflowsStateKey(counts, { ...stored, files: [{ ...held, problems: [ofFile] }] }),
    ]) {
      expect(other).not.toBe(state);
    }
  });

  it("R46: a refused file is tried again when the Trigger wants something else in it, or no file", () => {
    const keyOf = (wanted: ReadonlyArray<typeof own>, held: string) =>
      changesOf(wanted, { [file]: held }).map((change) => triggerWorkflowFileChangeKey(change, ""));
    const edited = `${own.source}${byPerson}`;
    const [refused] = keyOf([own], edited);

    expect(keyOf([own], older)).toEqual([refused]);
    expect(keyOf([{ ...own, source: older }], edited)).not.toEqual([refused]);
    expect(keyOf([], edited)).not.toEqual([refused]);
  });
});

describe("What names one firing of a Trigger's task", () => {
  const due = DateTime.makeUnsafe("2027-01-02T12:00:00.000Z");
  const nextDue = DateTime.makeUnsafe("2027-01-02T12:01:00.000Z");
  const runOf = (key: string, slot: DateTime.DateTime | null) =>
    triggerRunId(triggerTaskRunKey({ key, slot }));

  it("R36: a firing that was due at no time is named by T3 Code's key, so each is a run of its own", () => {
    expect(triggerTaskRunKey({ key: "a", slot: null })).toBe("a");
    expect(runOf("a", null)).not.toBe(runOf("b", null));
  });

  it("R36: a scheduled run T3 Code begins again under another key is the same run, and the next is not", () => {
    expect(runOf("a", due)).toBe(runOf("b", due));
    expect(runOf("a", due)).not.toBe(runOf("a", nextDue));
    expect(runOf("a", due)).not.toBe(runOf("a", null));
  });
});

describe("What asks T3 Code to look at the Triggers again", () => {
  const ci = BoardSubCanvasId.make("ci");
  const canvas: BoardSubCanvas = {
    id: ci,
    name: "CI/CD",
    x: 0,
    y: 0,
    width: 400,
    height: 300,
    colour: null,
  };
  const review: BoardBox = {
    id: BoardBoxId.make("review"),
    x: 0,
    y: 0,
    prompt: "Review",
    location: project,
    model,
    threadId: null,
    subCanvasId: ci,
  };
  const line = { id: BoardLineId.make("nightly>review"), from: id, to: review.id };
  const start = {
    kind: "start",
    id: BoardStepId.make("start"),
    x: 0,
    y: 0,
    subCanvasId: null,
  } as const;
  const board: Board = {
    ...EMPTY_BOARD,
    subCanvases: [canvas],
    boxes: [review],
    steps: [
      trigger(),
      trigger({ id: BoardStepId.make("inside"), subCanvasId: ci }),
      { ...trigger({ id: BoardStepId.make("nowhere"), subCanvasId: ci }), location: null },
    ],
    lines: [line],
  };
  const watchedOn = (current: Board) =>
    watchedTriggers(current).map((watched) => [
      triggerTaskInput(watched, model, undefined, "full-access"),
      triggerWorkflowFile(watched, commandLine),
    ]);
  const update = { type: "step.update", id } as const;

  it.each<BoardOperation>([
    { type: "step.add", step: trigger({ id: BoardStepId.make("second") }) },
    { ...update, name: "Nightly" },
    { ...update, on: on.custom },
    { ...update, location: null },
    { ...update, x: 10, paused: true },
    { type: "step.remove", id },
    { type: "subCanvas.remove", id: ci },
    { type: "subCanvas.update", id: ci, location: otherProject },
  ])("R36: T3 Code is asked again after what changes what it watches for: %j", (operation) => {
    expect(watchedOn(applyBoardOperation(board, operation))).not.toEqual(watchedOn(board));
    expect(changesTriggerTasks(operation)).toBe(true);
  });

  it.each<BoardOperation>([
    { ...update, x: 10, y: 20 },
    { ...update, subCanvasId: ci },
    { ...update, question: "Ready?", text: "Approve?", model },
    { type: "step.add", step: start },
    { type: "step.run", id, runId: "a" },
    { type: "trigger.fire", id, runId: "a" },
    { type: "subCanvas.add", subCanvas: { ...canvas, id: BoardSubCanvasId.make("release") } },
    { type: "subCanvas.update", id: ci, name: "Release", x: 10 },
    { type: "subCanvas.run", id: ci, runId: "a" },
    { type: "box.add", box: { ...review, id: BoardBoxId.make("post") } },
    { type: "box.update", id: review.id, location: otherProject },
    { type: "box.remove", id: review.id },
    { type: "line.add", line: { ...line, id: BoardLineId.make("again") } },
    { type: "line.remove", id: line.id },
  ])("R36: dragging, drawing or running asks T3 Code nothing: %j", (operation) => {
    expect(watchedOn(applyBoardOperation(board, operation))).toEqual(watchedOn(board));
    expect(changesTriggerTasks(operation)).toBe(false);
  });
});
