import { BOARD_HOOK_KINDS, type BoardHookKind } from "@t3tools/client-runtime/board/hooks";
import { type BoardHook, BoardStepId } from "@t3tools/contracts/board";
import { mSource } from "gt-react";
import { describe, expect, it } from "vite-plus/test";

import { hookDraft, hookWaitsFor, newHookDraft } from "./boardHook.logic";

const hook = (trigger: BoardHook["trigger"], more: Partial<BoardHook> = {}): BoardHook => ({
  kind: "hook",
  id: BoardStepId.make("hook-1"),
  x: 0,
  y: 0,
  subCanvasId: null,
  name: "Nightly",
  trigger,
  location: null,
  paused: false,
  ...more,
});
const formKind = (title: string) => {
  const kind = BOARD_HOOK_KINDS.flatMap((group) => group.kinds).find(
    (candidate): candidate is Extract<BoardHookKind, { readonly form: unknown }> =>
      candidate.title === title && "form" in candidate,
  );
  if (kind === undefined) throw new Error(`No kind "${title}" with a form`);
  return kind;
};

describe("what a Hook says it waits for", () => {
  const waitsFor = (trigger: BoardHook["trigger"]) =>
    hookWaitsFor(trigger, "24-hour", mSource, "en");

  it("R39: a schedule is worded as T3 Code words a task's schedule", () => {
    expect(waitsFor({ type: "interval", everyMs: 900_000 })).toBe("Every 15 min");
    expect(waitsFor({ type: "webhook" })).toBe("On webhook");
    expect(waitsFor({ type: "fixed_time", timeOfDay: "09:00", weekdays: [1, 2, 3, 4, 5] })).toBe(
      "Weekdays at 09:00",
    );
  });

  it("R37: a Hook people write says so", () => {
    expect(waitsFor({ type: "command", code: "cron" })).toBe("Started by what you wrote");
  });
});

describe("what T3 Code's task form opens with for a Hook", () => {
  it("R36: a new Hook of a GitHub kind opens on a webhook with the kind's filters", () => {
    const draft = newHookDraft(formKind("PR opened"), "PR opened", 0);

    expect(draft).toMatchObject({ title: "PR opened", scheduleMode: "webhook", prompt: "" });
    expect(draft.filters?.map(({ path, op, value }) => [path, op, value])).toEqual([
      ["headers.x-github-event", "equals", "pull_request"],
      ["body.action", "equals", "opened"],
    ]);
  });

  it("R37: the script kind opens on an interval with a gate script to change", () => {
    expect(newHookDraft(formKind("Script"), "Script", 0)).toMatchObject({
      scheduleMode: "interval",
      gateScript: "./scripts/check.sh",
    });
  });

  it("R36: a one-time Hook opens on a time that is still to come", () => {
    const now = Date.parse("2027-01-02T10:20:00");
    const draft = newHookDraft(formKind("Once"), "Once", now);

    expect(draft.scheduleMode).toBe("once");
    expect(Date.parse(draft.runAt ?? "")).toBeGreaterThan(now);
  });

  it("R40: the form opens without the fields of a chat, which a Hook has none of", () => {
    expect(newHookDraft(formKind("At a time"), "At a time", 0)).toMatchObject({
      workspaceMode: "root",
      prompt: "",
    });
  });

  it("R38: a Hook T3 Code watches nothing for yet opens as the Board holds it", () => {
    const paused = hook(
      { type: "fixed_time", timeOfDay: "9:05", weekdays: [1, 3] },
      { paused: true, gateScript: "./check.sh" },
    );

    expect(hookDraft(paused)).toMatchObject({
      title: "Nightly",
      enabled: false,
      gateScript: "./check.sh",
      scheduleMode: "fixed",
      timeOfDay: "09:05",
      weekdays: new Set([1, 3]),
    });
    expect(hookDraft(hook({ type: "interval", everyMs: 120_000 }))).toMatchObject({
      scheduleMode: "interval",
      intervalMinutes: "2",
    });
    const webhook = hookDraft(
      hook({
        type: "webhook",
        maxDeliveryAgeMinutes: 5,
        dedupe: { replayKey: "{{headers.x-github-delivery}}" },
        filters: [{ path: "body.action", op: "in", value: ["opened", "reopened"] }],
      }),
    );
    expect(webhook).toMatchObject({
      scheduleMode: "webhook",
      maxDeliveryAgeMinutes: "5",
      replayKey: "{{headers.x-github-delivery}}",
    });
    expect(webhook.filters?.map(({ path, op, value }) => [path, op, value])).toEqual([
      ["body.action", "in", "opened, reopened"],
    ]);
  });
});
