import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { BoardHook, BoardOperation } from "@t3tools/contracts/board";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ScheduledTaskUpsertInput } from "@t3tools/contracts/scheduledTask";
import { boardHookTaskId } from "@t3tools/shared/board";

// How a Hook is one of T3 Code's scheduled tasks (R1, R40). Kept apart from the service that
// asks T3 Code, so each rule is tested by itself.

/**
 * What the task of a Hook says where T3 Code shows a task's prompt. No chat is ever sent it: the
 * scheduler hands a run of this task to the Board (./BoardHookRuns.ts).
 */
export const HOOK_TASK_PROMPT =
  "This task belongs to a Hook on the Factory Board. When it runs, the Hook starts the steps its Lines lead to, and no chat is started for the task itself. Change it on the Board.";

/**
 * R1, R40: the scheduled task T3 Code watches for a Hook with: its schedule, gate script, project
 * and whether it is paused are the Hook's. A task must also say how its chat would start. That is
 * never used, so it is T3 Code's model for text generation and the access that allows least.
 */
export function hookTaskInput(
  hook: BoardHook & { readonly location: ProjectId },
  modelSelection: ModelSelection,
): ScheduledTaskUpsertInput | null {
  const { trigger } = hook;
  if (trigger.type === "command") return null;
  return {
    id: boardHookTaskId(hook.id),
    title: hook.name,
    prompt: HOOK_TASK_PROMPT,
    enabled: !hook.paused,
    schedule:
      trigger.type === "webhook"
        ? {
            type: "webhook",
            // No signature: T3 Code checks the token in the webhook's URL (BoardHookTrigger).
            signature: null,
            // Said outright: T3 Code keeps a task's own keys and filters when it is told none
            // (../scheduledTasks/ScheduledTaskService.ts, `upsert`), and the Hook is what holds.
            maxDeliveryAgeMinutes: trigger.maxDeliveryAgeMinutes ?? null,
            dedupe: trigger.dedupe ?? {},
            filters: trigger.filters ?? [],
          }
        : trigger,
    projectId: hook.location,
    threadMode: "new_thread",
    workspaceStrategy: { type: "root" },
    modelSelection,
    runtimeMode: "approval-required",
    interactionMode: "default",
    gateScript: hook.gateScript ?? null,
    createdBy: "user",
    creationSource: "server",
  };
}

/**
 * A task as one value to compare, so a Hook that is written again as it was asks T3 Code nothing.
 */
export function hookTaskWritten(input: ScheduledTaskUpsertInput): string {
  return JSON.stringify(input);
}

/**
 * Whether an operation can change what T3 Code must watch for: it adds, changes or removes a
 * Hook, or changes the project a Sub-canvas's Hooks follow. Moving a step is not one, so a drag
 * asks T3 Code nothing.
 */
export function changesHookTasks(operation: BoardOperation): boolean {
  switch (operation.type) {
    case "step.add":
      return operation.step.kind === "hook";
    case "step.update":
      return (
        operation.name !== undefined ||
        operation.trigger !== undefined ||
        operation.gateScript !== undefined ||
        operation.location !== undefined ||
        operation.paused !== undefined
      );
    case "step.remove":
    case "subCanvas.remove":
      return true;
    case "subCanvas.update":
      return operation.location !== undefined;
    default:
      return false;
  }
}
