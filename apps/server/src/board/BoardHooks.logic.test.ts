import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { type BoardHook, BoardStepId } from "@t3tools/contracts/board";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { describe, expect, it } from "vite-plus/test";

import {
  changesHookTasks,
  HOOK_TASK_PROMPT,
  hookTaskInput,
  hookTaskWritten,
} from "./BoardHooks.logic.ts";

const project = ProjectId.make("project-1");
const model = { instanceId: ProviderInstanceId.make("claude"), model: "haiku" };
const hook = (overrides: Partial<BoardHook> = {}) => ({
  kind: "hook" as const,
  id: BoardStepId.make("nightly"),
  x: 0,
  y: 0,
  subCanvasId: null,
  name: "Every night",
  trigger: { type: "fixed_time", timeOfDay: "02:00" } as BoardHook["trigger"],
  paused: false,
  ...overrides,
  location: project,
});

describe("How a Hook is one of T3 Code's scheduled tasks", () => {
  it("R1, R40: T3 Code's own task watches for the Hook: its schedule, project and name are the Hook's", () => {
    expect(hookTaskInput(hook(), model)).toEqual({
      id: "board-hook:nightly",
      title: "Every night",
      prompt: HOOK_TASK_PROMPT,
      enabled: true,
      schedule: { type: "fixed_time", timeOfDay: "02:00" },
      projectId: project,
      threadMode: "new_thread",
      workspaceStrategy: { type: "root" },
      modelSelection: model,
      runtimeMode: "approval-required",
      interactionMode: "default",
      gateScript: null,
      createdBy: "user",
      creationSource: "server",
    });
  });

  it("R36: a paused Hook is a task T3 Code has turned off", () => {
    expect(hookTaskInput(hook({ paused: true }), model)?.enabled).toBe(false);
  });

  it("R37: a script that decides is T3 Code's gate script, and taking it away clears it", () => {
    const every = { type: "interval", everyMs: 600_000 } as const;

    expect(
      hookTaskInput(hook({ trigger: every, gateScript: "test -f ready" }), model),
    ).toMatchObject({ schedule: every, gateScript: "test -f ready" });
    expect(hookTaskInput(hook({ trigger: every }), model)?.gateScript).toBeNull();
  });

  it("R36: a webhook's filters are T3 Code's, and the token in its URL is what is checked", () => {
    const trigger = {
      type: "webhook",
      filters: [{ path: "headers.x-github-event", op: "equals", value: "pull_request" }],
    } as const;

    expect(hookTaskInput(hook({ trigger }), model)?.schedule).toEqual({
      ...trigger,
      signature: null,
      maxDeliveryAgeMinutes: null,
      dedupe: {},
    });
  });

  it("R38: a Hook's webhook settings are the task's: what the Hook has none of is cleared", () => {
    expect(hookTaskInput(hook({ trigger: { type: "webhook" } }), model)?.schedule).toEqual({
      type: "webhook",
      signature: null,
      maxDeliveryAgeMinutes: null,
      dedupe: {},
      filters: [],
    });
  });

  it("R37: what people write themselves is watched for by nothing of T3 Code's", () => {
    expect(hookTaskInput(hook({ trigger: { type: "command" } }), model)).toBeNull();
  });

  it("a Hook written again as it was is the same task, and a changed one is not", () => {
    const written = (value: BoardHook & { readonly location: ProjectId }) => {
      const input = hookTaskInput(value, model);
      return input === null ? null : hookTaskWritten(input);
    };

    expect(written(hook({ x: 400, y: 20 }))).toBe(written(hook()));
    expect(written(hook({ paused: true }))).not.toBe(written(hook()));
  });

  it("only a change of a Hook, or of the project its Sub-canvas gives it, asks T3 Code anything", () => {
    const id = BoardStepId.make("nightly");

    expect(changesHookTasks({ type: "step.add", step: hook() })).toBe(true);
    expect(changesHookTasks({ type: "step.update", id, paused: true })).toBe(true);
    expect(changesHookTasks({ type: "step.update", id, gateScript: null })).toBe(true);
    expect(changesHookTasks({ type: "step.remove", id })).toBe(true);
    // Performance: dragging a step, or running it, asks T3 Code nothing.
    expect(changesHookTasks({ type: "step.update", id, x: 10, y: 20 })).toBe(false);
    expect(changesHookTasks({ type: "hook.fire", id, runId: "a" })).toBe(false);
    expect(
      changesHookTasks({
        type: "step.add",
        step: { kind: "start", id, x: 0, y: 0, subCanvasId: null },
      }),
    ).toBe(false);
  });
});
