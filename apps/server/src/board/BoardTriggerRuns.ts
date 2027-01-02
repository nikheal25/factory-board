import type { BoardStepId, BoardStorageError } from "@t3tools/contracts/board";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { boardTriggerOfTask } from "@t3tools/shared/board";
import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import type { WebhookRequest } from "../scheduledTasks/webhookTemplate.ts";

/** One firing of a Trigger's task by T3 Code's scheduler. */
export interface BoardTriggerTaskRun {
  /** T3 Code's key for the firing. A firing that T3 Code sends again has the same key. */
  readonly key: string;
  /** The time a scheduled run was due, or null for a run that was not due at a time. */
  readonly slot: DateTime.DateTime | null;
  /** The webhook request that started it, or null when none did. */
  readonly request: WebhookRequest | null;
  /** The owner asked for it in T3 Code ("Run now"), which starts a paused Trigger too. */
  readonly byHand: boolean;
}

/**
 * A firing of a Trigger's task that could start nothing. `reason` is what T3 Code shows as the
 * task's last error, where the owner looks when a task did not do its work.
 */
export class BoardTriggerNotStartedError extends Schema.TaggedError<BoardTriggerNotStartedError>()(
  "BoardTriggerNotStartedError",
  { reason: Schema.String },
) {
  override get message(): string {
    return this.reason;
  }
}

type StartTrigger = (
  triggerId: BoardStepId,
  run: BoardTriggerTaskRun,
) => Effect.Effect<void, BoardStorageError | BoardTriggerNotStartedError>;

/**
 * R40: where T3 Code's scheduler (../scheduledTasks/ScheduledTaskService.ts) hands a run of a
 * Trigger's task to the Board, so no chat runs in between. The scheduler is built before the
 * Board, so the Board gives what a start does later. Without `layer`, no task is a Trigger's.
 */
export class BoardTriggerRuns extends Context.Reference<{
  /** Null when the task is not a Trigger's, so T3 Code starts a chat as it always does. */
  readonly start: (
    task: Pick<ScheduledTask, "id">,
    run: BoardTriggerTaskRun,
  ) => ReturnType<StartTrigger> | null;
  /** Gives what a start of a Trigger does. Runs that came before wait for it. */
  readonly serve: (start: StartTrigger) => Effect.Effect<void>;
}>("t3/board/BoardTriggerRuns", {
  defaultValue: () => ({ start: () => null, serve: () => Effect.void }),
}) {}

const make = Effect.gen(function* () {
  const served = yield* Deferred.make<StartTrigger>();

  const start: (typeof BoardTriggerRuns)["Service"]["start"] = (task, run) => {
    const triggerId = boardTriggerOfTask(task.id);
    return triggerId === null
      ? null
      : Effect.flatMap(Deferred.await(served), (startTrigger) => startTrigger(triggerId, run));
  };

  const serve = Effect.fn("BoardTriggerRuns.serve")(function* (startTrigger: StartTrigger) {
    yield* Deferred.succeed(served, startTrigger);
  });

  return { start, serve };
});

/** The hand-over for a server that has the Board. Give the same layer to the scheduler and the Board. */
export const layer = Layer.effect(BoardTriggerRuns, make);
