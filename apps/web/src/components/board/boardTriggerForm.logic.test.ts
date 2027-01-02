import {
  BOARD_TRIGGER_TYPES,
  type BoardTriggerFields,
  type BoardTriggerPresetOf,
  changedTriggerFields,
} from "@t3tools/client-runtime/board/triggers";
import {
  webhookDedupeDraftChanged,
  webhookFilterDrafts,
  webhookFilterDraftsChanged,
} from "@t3tools/client-runtime/scheduled-task-webhook";
import { ProjectId, ScheduledTaskId } from "@t3tools/contracts/baseSchemas";
import { BoardTriggerOn } from "@t3tools/contracts/board";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ScheduledTask, ScheduledTaskWebhookFilter } from "@t3tools/contracts/scheduledTask";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  type DraftState,
  taskToDraft,
  WEBHOOK_SIGNATURE_DEFAULTS,
} from "../settings/scheduledTasksSettings.logic";
import {
  type BoardTriggerFormOn,
  newTriggerDraft,
  triggerDraft,
  triggerDraftProblems,
  triggerOfDraft,
} from "./boardTriggerForm.logic";

const decodeOn = Schema.decodeUnknownSync(BoardTriggerOn);

type FormPreset = BoardTriggerPresetOf<"webhook"> | BoardTriggerPresetOf<"schedule">;
const FORM_PRESETS = BOARD_TRIGGER_TYPES.flatMap((offer) =>
  offer.groups.flatMap((group) => group.presets),
).filter((preset): preset is FormPreset => preset.type === "webhook" || preset.type === "schedule");
const preset = (title: string): FormPreset => {
  const found = FORM_PRESETS.find((candidate) => candidate.title === title);
  if (found === undefined) throw new Error(`No preset "${title}"`);
  return found;
};

// What T3 Code's task form fills in where a draft says nothing (ScheduledTasksSettings.tsx).
const EMPTY_FORM: DraftState = {
  editingId: null,
  title: "",
  prompt: "",
  enabled: true,
  scheduleMode: "fixed",
  intervalMinutes: "15",
  timeOfDay: "09:00",
  runAt: "",
  savedRunAt: null,
  weekdays: new Set([1, 2, 3, 4, 5]),
  projectId: "",
  threadId: "",
  threadMode: "new_thread",
  sendMode: "queue",
  workspaceMode: "worktree",
  baseRef: "",
  startFromOrigin: true,
  existingWorktreePath: "",
  modelSelection: null,
  runtimeMode: "full-access",
  interactionMode: "default",
  gateScript: "",
  signatureEnabled: false,
  ...WEBHOOK_SIGNATURE_DEFAULTS,
  signatureSecret: "",
  maxDeliveryAgeMinutes: "",
  replayKey: "",
  coalesceKey: "",
  coalesceWindowSeconds: "",
  filters: [],
  savedFilters: [],
};

/** What the Trigger waits for when the form that opened with `draft` is saved as it is. */
const savedFrom = (draft: Partial<DraftState>) => triggerOfDraft({ ...EMPTY_FORM, ...draft })?.on;

describe("what T3 Code's task form opens with for a new Trigger", () => {
  const NOW = new Date(2027, 0, 2, 23, 30).getTime();

  it.each(FORM_PRESETS.filter((each) => each.type === "webhook").map((each) => [each.title, each]))(
    "R36: saved as it opens, the webhook preset %s waits for what the preset asks",
    (_title, each) => {
      const on = savedFrom(newTriggerDraft(each, each.title, NOW));

      expect(on).toEqual({
        type: "webhook",
        ...(each.filters.length === 0 ? {} : { filters: each.filters }),
      });
    },
  );

  it.each([
    ["At a time", "fixed_time"],
    ["Once", "once"],
    ["Every interval", "interval"],
    ["Script", "interval"],
  ])("R36: saved as it opens, the schedule preset %s is a schedule of type %s", (title, type) => {
    expect(savedFrom(newTriggerDraft(preset(title), title, NOW))).toMatchObject({
      type: "schedule",
      schedule: { type },
    });
  });

  it("R37: only the script preset opens with a gate script", () => {
    const gated = FORM_PRESETS.filter((each) => {
      const on = savedFrom(newTriggerDraft(each, each.title, NOW));
      return on?.type === "schedule" && on.gateScript !== undefined;
    });

    expect(gated.map((each) => each.title)).toEqual(["Script"]);
  });

  it("R36: a one-time Trigger opens on a time still to come, also just before midnight", () => {
    const on = savedFrom(newTriggerDraft(preset("Once"), "Once", NOW));

    expect(on).toEqual({
      type: "schedule",
      schedule: { type: "once", runAt: new Date(2027, 0, 3, 0, 0).toISOString() },
    });
  });

  it("R40: the form opens with the name it is given and without the fields of a chat", () => {
    for (const each of FORM_PRESETS) {
      expect(newTriggerDraft(each, `it's "mine"`, NOW)).toMatchObject({
        title: `it's "mine"`,
        prompt: "",
        workspaceMode: "root",
      });
    }
  });
});

const stored = (on: BoardTriggerFormOn, paused = false) => ({ name: "Nightly", paused, on });
const interval = (everyMs: number) => ({ type: "interval", everyMs }) as const;

const KEPT: ReadonlyArray<readonly [what: string, on: BoardTriggerFormOn]> = [
  ["every 2 minutes", { type: "schedule", schedule: interval(120_000) }],
  ["every 90 seconds", { type: "schedule", schedule: interval(90_000) }],
  ["an interval of no whole minutes", { type: "schedule", schedule: interval(100_000) }],
  [
    "an interval its script decides",
    {
      type: "schedule",
      schedule: interval(600_000),
      gateScript: `test "$(date +%u)" = '5'\n./check.sh`,
    },
  ],
  ["every day", { type: "schedule", schedule: { type: "fixed_time", timeOfDay: "02:00" } }],
  [
    "Sunday and Monday",
    {
      type: "schedule",
      schedule: { type: "fixed_time", timeOfDay: "23:59", weekdays: [0, 1] },
      gateScript: "./check.sh",
    },
  ],
  [
    "one date, to the second",
    { type: "schedule", schedule: { type: "once", runAt: "2027-03-01T09:30:42.000Z" } },
  ],
  ["any request", { type: "webhook" }],
  [
    "a webhook with everything it can hold",
    {
      type: "webhook",
      maxDeliveryAgeMinutes: 5,
      dedupe: {
        replayKey: "{{headers.x-github-delivery}}",
        coalesceKey: "{{body.pull_request.number}}",
        coalesceWindowSeconds: 60,
      },
      filters: [
        { path: "headers.x-github-event", op: "equals", value: "pull_request" },
        { path: "body.action", op: "in", value: ["opened", "reopened"] },
        { path: "body.sender.login", op: "notEquals", value: "dependabot[bot]" },
        { path: "body.ref", op: "startsWith", value: "refs/heads/" },
        { path: "body.pull_request", op: "exists" },
      ],
    },
  ],
  ["only a replay key", { type: "webhook", dedupe: { replayKey: "{{body.id}}" } }],
];

describe("what T3 Code's task form opens with for a Trigger that is on the Board", () => {
  // A new row of filters gets a new id each time, which the form uses as its React key.
  const withoutRowIds = (draft: Partial<DraftState>) => ({
    ...draft,
    filters: draft.filters?.map(({ path, op, value }) => ({ path, op, value })),
    savedFilters: draft.savedFilters?.map(({ path, op, value }) => ({ path, op, value })),
  });
  const MODEL = { instanceId: ProviderInstanceId.make("codex"), model: "a-model" };
  const taskOf = (on: BoardTriggerFormOn, enabled: boolean): ScheduledTask => ({
    id: ScheduledTaskId.make("task"),
    title: "Nightly",
    prompt: "",
    enabled,
    schedule:
      on.type === "schedule"
        ? on.schedule
        : {
            type: "webhook",
            signature: null,
            maxDeliveryAgeMinutes: on.maxDeliveryAgeMinutes,
            dedupe: on.dedupe,
            filters: on.filters,
          },
    projectId: ProjectId.make("project"),
    threadId: null,
    sendMode: "queue",
    workspaceStrategy: { type: "root" },
    modelSelection: MODEL,
    runtimeMode: "full-access",
    interactionMode: "default",
    createdBy: "user",
    creationSource: "web",
    createdAt: "2027-01-01T00:00:00.000Z",
    updatedAt: "2027-01-01T00:00:00.000Z",
    nextRunAt: null,
    lastRunAt: null,
    lastRunStatus: "never",
    lastRunError: null,
    runCount: 0,
    ...(on.type === "schedule" && on.gateScript !== undefined ? { gateScript: on.gateScript } : {}),
  });
  const AS_AGENTS_WRITE: typeof KEPT = [
    ["an interval below one minute", { type: "schedule", schedule: interval(1_000) }],
    [
      "an hour of one digit",
      { type: "schedule", schedule: { type: "fixed_time", timeOfDay: "9:05" } },
    ],
    [
      "no days",
      { type: "schedule", schedule: { type: "fixed_time", timeOfDay: "09:00", weekdays: [] } },
    ],
    ["empty webhook settings", { type: "webhook", dedupe: {}, filters: [] }],
  ];

  it.each([...KEPT, ...AS_AGENTS_WRITE])(
    "R38: %s fills in the fields as T3 Code's own form does for a task with that schedule",
    (_what, on) => {
      for (const paused of [false, true]) {
        const task = taskToDraft(taskOf(on, !paused));

        expect(
          withoutRowIds({
            ...EMPTY_FORM,
            ...triggerDraft(stored(on, paused)),
            editingId: task.editingId,
            projectId: task.projectId,
            modelSelection: task.modelSelection,
          }),
        ).toEqual(withoutRowIds(task));
      }
    },
  );

  it.each(KEPT)("R38: %s is not changed by opening the form and saving it", (_what, on) => {
    expect(decodeOn(savedFrom(triggerDraft(stored(on))))).toEqual(on);
  });

  it.each([
    ["an hour of one digit", { timeOfDay: "9:05" }, { timeOfDay: "09:05" }],
    ["no days", { timeOfDay: "09:00", weekdays: [] }, { timeOfDay: "09:00" }],
    [
      "all seven days",
      { timeOfDay: "09:00", weekdays: [0, 1, 2, 3, 4, 5, 6] },
      { timeOfDay: "09:00" },
    ],
    [
      "days out of order and twice",
      { timeOfDay: "09:00", weekdays: [5, 1, 5] },
      { timeOfDay: "09:00", weekdays: [1, 5] },
    ],
  ])("R38: a schedule an agent wrote with %s still means the same", (_what, written, saved) => {
    const schedule = { type: "fixed_time", ...written } as const;

    expect(savedFrom(triggerDraft(stored({ type: "schedule", schedule })))).toEqual({
      type: "schedule",
      schedule: { type: "fixed_time", ...saved },
    });
  });

  it("R37: a paused Trigger opens paused, and one that is not paused does not", () => {
    for (const [, on] of KEPT) {
      expect(triggerDraft(stored(on, true)).enabled).toBe(false);
      expect(triggerDraft(stored(on, false)).enabled).toBe(true);
    }
  });

  it("R40: the form opens with the Trigger's name and without the fields of a chat", () => {
    for (const [, on] of KEPT) {
      expect(triggerDraft(stored(on))).toMatchObject({
        title: "Nightly",
        prompt: "",
        workspaceMode: "root",
      });
    }
  });

  it("R38: a webhook's settings are not marked as edited when the form opens", () => {
    for (const [, on] of KEPT) {
      const form = { ...EMPTY_FORM, ...triggerDraft(stored(on)) };

      expect(webhookFilterDraftsChanged(form.savedFilters, form.filters)).toBe(false);
      expect(webhookDedupeDraftChanged(form)).toBe(false);
    }
  });
});

const PROJECT = ProjectId.make("project");
const OTHER_PROJECT = ProjectId.make("other-project");
const PROJECTS = [{ id: PROJECT }, { id: OTHER_PROJECT }];
const HOSTILE_NAME = 'PR "`${x}`" \n../<b>\u{1F680}';

/** The form of a Trigger that is on the Board in `PROJECT`, with what was changed in it. */
const formOf = (on: BoardTriggerFormOn, changed: Partial<DraftState> = {}): DraftState => ({
  ...EMPTY_FORM,
  ...triggerDraft(stored(on)),
  projectId: PROJECT,
  ...changed,
});

const fieldsOf = (draft: DraftState): BoardTriggerFields => {
  const fields = triggerOfDraft(draft);
  if (fields === null) throw new Error("The form holds no Trigger.");
  return fields;
};

describe("the Trigger that T3 Code's task form holds", () => {
  const TIMED: BoardTriggerFormOn = { type: "schedule", schedule: interval(120_000) };

  it("R39: it has the name without the spaces around it, the project, and Enabled off as paused", () => {
    expect(triggerOfDraft(formOf(TIMED, { title: `  ${HOSTILE_NAME}  `, enabled: false }))).toEqual(
      { name: HOSTILE_NAME, on: TIMED, location: PROJECT, paused: true },
    );
  });

  it("R39: a form with no project gives a Trigger with no project, not an empty project id", () => {
    expect(triggerOfDraft(formOf(TIMED, { projectId: "" }))?.location).toBeNull();
  });

  it("R37: a script of only spaces is no script", () => {
    expect(triggerOfDraft(formOf(TIMED, { gateScript: "  " }))?.on).toEqual(TIMED);
  });

  it("R40: a webhook's signature and its secret never reach the Board", () => {
    const signed = formOf(
      { type: "webhook" },
      { signatureEnabled: true, signatureHeader: "x-sign", signatureSecret: "s3cret" },
    );

    expect(triggerOfDraft(signed)?.on).toEqual({ type: "webhook" });
  });

  it.each([
    ["no time", { scheduleMode: "fixed", timeOfDay: "" }],
    ["no date", { scheduleMode: "once", runAt: "", savedRunAt: null }],
    ["an age limit that is not a number", { scheduleMode: "webhook", maxDeliveryAgeMinutes: "x" }],
    ["a duplicate key that names nothing", { scheduleMode: "webhook", replayKey: "always" }],
  ] satisfies ReadonlyArray<[string, Partial<DraftState>]>)(
    "R36: a form with %s holds no Trigger",
    (_what, changed) => {
      expect(triggerOfDraft(formOf(TIMED, changed))).toBeNull();
    },
  );
});

describe("the fields an edit of a Trigger sends", () => {
  it.each(KEPT)("R25: nothing is sent when nothing was changed: %s", (_what, on) => {
    expect(changedTriggerFields(fieldsOf(formOf(on)), fieldsOf(formOf(on)))).toEqual({});
  });

  it.each([
    ["the name", { title: HOSTILE_NAME }, { name: HOSTILE_NAME }],
    ["the project", { projectId: OTHER_PROJECT }, { location: OTHER_PROJECT }],
    ["Enabled", { enabled: false }, { paused: true }],
  ])("R25: only %s is sent when only it was changed", (_what, changed, sent) => {
    for (const [, on] of KEPT) {
      expect(changedTriggerFields(fieldsOf(formOf(on)), fieldsOf(formOf(on, changed)))).toEqual(
        sent,
      );
    }
  });

  it("R25: a name that differs only in the spaces around it is not a change", () => {
    const [, on] = KEPT[0]!;

    expect(
      changedTriggerFields(fieldsOf(formOf(on)), fieldsOf(formOf(on, { title: " Nightly " }))),
    ).toEqual({});
  });

  it("R38: a changed setting sends all of what the Trigger waits for, as the Board replaces it whole", () => {
    const on: BoardTriggerFormOn = {
      type: "webhook",
      maxDeliveryAgeMinutes: 5,
      filters: [{ path: "body.action", op: "equals", value: "opened" }],
    };

    expect(
      changedTriggerFields(
        fieldsOf(formOf(on)),
        fieldsOf(formOf(on, { maxDeliveryAgeMinutes: "" })),
      ),
    ).toEqual({ on: { type: "webhook", filters: on.filters } });
  });

  it("R38: removing the last filter is a change", () => {
    const filters: ReadonlyArray<ScheduledTaskWebhookFilter> = [{ path: "body.id", op: "exists" }];
    const on: BoardTriggerFormOn = { type: "webhook", filters };

    expect(
      changedTriggerFields(fieldsOf(formOf(on)), fieldsOf(formOf(on, { filters: [] }))),
    ).toEqual({ on: { type: "webhook" } });
  });

  it("R39: a Trigger that loses its project sends that it has none", () => {
    const [, on] = KEPT[0]!;

    expect(
      changedTriggerFields(fieldsOf(formOf(on)), fieldsOf(formOf(on, { projectId: "" }))),
    ).toEqual({ location: null });
  });
});

describe("why a Trigger cannot be saved", () => {
  const INCOMPLETE = {
    title: "Trigger is incomplete",
    description: "Add a name and a project.",
  };

  it.each(KEPT)("R46: nothing is wrong with %s, new or unchanged", (_what, on) => {
    const draft = formOf(on);
    const now = Date.parse("2027-01-02T00:00:00.000Z");

    expect(triggerDraftProblems(null, draft, PROJECTS, now)).toEqual([]);
    expect(triggerDraftProblems(fieldsOf(draft), draft, PROJECTS, now)).toEqual([]);
  });

  it("R49: a Trigger with no name or no project is refused before anything else is looked at", () => {
    for (const [, on] of KEPT) {
      const broken = { timeOfDay: "", intervalMinutes: "", maxDeliveryAgeMinutes: "x" };

      for (const missing of [{ title: " " }, { projectId: "" }, { projectId: "deleted" }]) {
        const draft = formOf(on, { ...broken, ...missing });
        expect(triggerDraftProblems(null, draft, PROJECTS, 0)).toEqual([INCOMPLETE]);
      }
    }
  });

  it.each([
    ["an interval below one minute", { intervalMinutes: "0.5" }, "Invalid interval"],
    ["an empty interval", { intervalMinutes: "" }, "Invalid interval"],
    ["no time", { scheduleMode: "fixed", timeOfDay: "" }, "Invalid run time"],
    ["no date", { scheduleMode: "once", runAt: "" }, "Invalid run time"],
    [
      "a filter on nothing a request has",
      {
        scheduleMode: "webhook",
        filters: webhookFilterDrafts([{ path: "cookies.id", op: "exists" }]),
      },
      "Invalid filter",
    ],
    [
      "a coalesce window that is too short",
      { scheduleMode: "webhook", coalesceWindowSeconds: "9" },
      "Invalid webhook settings",
    ],
  ] satisfies ReadonlyArray<[string, Partial<DraftState>, string]>)(
    "R40: %s is refused as T3 Code's own form refuses it",
    (_what, changed, title) => {
      const draft = formOf({ type: "schedule", schedule: interval(120_000) }, changed);

      expect(triggerDraftProblems(null, draft, PROJECTS, 0).map((each) => each.title)).toEqual([
        title,
      ]);
    },
  );

  describe("when a Once is at a time that has passed", () => {
    const RUN_AT = "2027-01-01T12:00:00.000Z";
    const NOW = Date.parse("2027-01-02T12:00:00.000Z");
    const ONCE: BoardTriggerFormOn = {
      type: "schedule",
      schedule: { type: "once", runAt: RUN_AT },
    };
    const PASSED = [
      {
        title: "Could not save the Trigger",
        description: "The run time has passed. Pick a time in the future.",
      },
    ];
    const edited = (changed: Partial<DraftState>, opened: Partial<DraftState> = {}) =>
      triggerDraftProblems(
        fieldsOf(formOf(ONCE, opened)),
        formOf(ONCE, { ...opened, ...changed }),
        PROJECTS,
        NOW,
      );

    it("R36: a new Trigger is refused, as it would never start", () => {
      expect(triggerDraftProblems(null, formOf(ONCE), PROJECTS, NOW)).toEqual(PASSED);
      expect(triggerDraftProblems(null, formOf(ONCE), PROJECTS, Date.parse(RUN_AT))).toEqual(
        PASSED,
      );
      expect(triggerDraftProblems(null, formOf(ONCE), PROJECTS, Date.parse(RUN_AT) - 1)).toEqual(
        [],
      );
    });

    it("R39: a new Trigger with Enabled off is accepted", () => {
      expect(triggerDraftProblems(null, formOf(ONCE, { enabled: false }), PROJECTS, NOW)).toEqual(
        [],
      );
    });

    it("R40: an edit of only the name, project or script is accepted, as T3 Code accepts it", () => {
      expect(edited({ title: "Renamed" })).toEqual([]);
      expect(edited({ projectId: OTHER_PROJECT })).toEqual([]);
      expect(edited({ gateScript: "./check.sh" })).toEqual([]);
    });

    it("R40: an edit to another time that has passed is refused", () => {
      expect(edited({ runAt: "2026-12-31T09:00" })).toEqual(PASSED);
    });

    it("R46: a schedule of another mode that is switched to a passed Once is refused", () => {
      const daily: BoardTriggerFormOn = {
        type: "schedule",
        schedule: { type: "fixed_time", timeOfDay: "02:00" },
      };

      expect(triggerDraftProblems(fieldsOf(formOf(daily)), formOf(ONCE), PROJECTS, NOW)).toEqual(
        PASSED,
      );
    });

    it("R39: turning Enabled on is refused, and turning it off is accepted", () => {
      expect(edited({ enabled: true }, { enabled: false })).toEqual(PASSED);
      expect(edited({ enabled: false })).toEqual([]);
    });

    it("R39: giving a project to a Trigger that had none is refused, as T3 Code has no task for it", () => {
      expect(edited({ projectId: PROJECT }, { projectId: "" })).toEqual(PASSED);
    });

    it("R46: a webhook that was a Once in the same form is not held to the time", () => {
      expect(edited({ scheduleMode: "webhook" })).toEqual([]);
    });
  });
});
