import type { BoardStepId } from "@t3tools/contracts/board";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { boardHookOfTask } from "@t3tools/shared/board";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { WebhookRequest } from "../scheduledTasks/webhookTemplate.ts";

/** One run of a Hook's task, as T3 Code's scheduler starts it. */
export interface BoardHookTaskRun {
  /** T3 Code's key for this one firing: the same run asked twice has the same key. */
  readonly key: string;
  /** The webhook request that started it, or null for a run no request started. */
  readonly request: WebhookRequest | null;
  /** The owner asked for the run in T3 Code ("Run now"), which a paused Hook does too. */
  readonly byHand: boolean;
}

type StartHook = (hookId: BoardStepId, run: BoardHookTaskRun) => Effect.Effect<void, Error>;

/**
 * R40: where T3 Code's scheduler hands a run of a Hook's task to the Board, so the Hook starts
 * its steps and no chat runs in between (../scheduledTasks/ScheduledTaskService.ts, `runTask`).
 * The scheduler is built before the Board, so the Board's flows say here what a start does.
 * Without the Board, as in the scheduler's own tests, no task is a Hook's.
 */
export class BoardHookRuns extends Context.Reference<{
  /** Null when the task is not a Hook's: T3 Code then starts its chat as it always does. */
  readonly start: (
    task: Pick<ScheduledTask, "id">,
    run: BoardHookTaskRun,
  ) => Effect.Effect<void, Error> | null;
  /** The Board's flows give what starting a Hook does. Runs that came before wait for it. */
  readonly serve: (start: StartHook) => Effect.Effect<void>;
}>("t3/board/BoardHookRuns", {
  defaultValue: () => ({ start: () => null, serve: () => Effect.void }),
}) {}

/** The hand-over for a server that has the Board. Give the same layer to the scheduler and the Board. */
export const layer = Layer.effect(
  BoardHookRuns,
  Effect.gen(function* () {
    const served = yield* Deferred.make<StartHook>();
    return {
      start: (task, run) => {
        const hookId = boardHookOfTask(task.id);
        return hookId === null
          ? null
          : Effect.flatMap(Deferred.await(served), (start) => start(hookId, run));
      },
      serve: Effect.fn("BoardHookRuns.serve")(function* (start) {
        yield* Deferred.succeed(served, start);
      }),
    };
  }),
);
