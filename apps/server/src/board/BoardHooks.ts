import type { Board, BoardStepId } from "@t3tools/contracts/board";
import { boardHookIsWatched, boardHookOfTask, boardHookTaskId } from "@t3tools/shared/board";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import { hookEventOfRequest, hookRunId } from "./BoardFlow.logic.ts";
import { changesHookTasks, hookTaskInput, hookTaskWritten } from "./BoardHooks.logic.ts";
import * as BoardHookRuns from "./BoardHookRuns.ts";
import * as BoardService from "./BoardService.ts";

/**
 * R36, R40: makes T3 Code watch for what each Hook waits for. The Board says what the Hooks are,
 * and this keeps one scheduled task of T3 Code's in step with each (../scheduledTasks/
 * ScheduledTaskService.ts): its timer, gate script, webhook address and pause are T3 Code's own.
 * When T3 Code runs such a task, the Hook starts its steps (./BoardHookRuns.ts).
 */
const make = Effect.gen(function* () {
  const boards = yield* BoardService.BoardService;
  const tasks = yield* ScheduledTaskService.ScheduledTaskService;
  const settings = yield* ServerSettings.ServerSettingsService;
  const runs = yield* BoardHookRuns.BoardHookRuns;

  // What this process last asked T3 Code to watch for each Hook, so a change that leaves a Hook
  // as it is asks T3 Code nothing.
  const watched = new Map<BoardStepId, string>();
  // One look at the Board at a time, so two changes cannot write a Hook's task out of order.
  const syncing = yield* Semaphore.make(1);

  const sync = Effect.fn("BoardHooks.sync")(function* (board: Board, first: boolean) {
    const { textGenerationModelSelection } = yield* settings.getSettings;
    const wanted = new Map<BoardStepId, string>();
    for (const hook of board.steps) {
      if (hook.kind !== "hook" || !boardHookIsWatched(hook)) continue;
      const input = hookTaskInput(hook, textGenerationModelSelection);
      if (input === null) continue;
      const written = hookTaskWritten(input);
      wanted.set(hook.id, written);
      if (watched.get(hook.id) === written) continue;
      // T3 Code can refuse a task, such as one that runs once at a time that has passed. The
      // Hook stays on the Board as it was written, and the next change of it asks again.
      yield* tasks.upsert(input).pipe(
        Effect.andThen(Effect.sync(() => watched.set(hook.id, written))),
        Effect.catchCause((cause) =>
          Effect.logWarning("T3 Code did not take the task of a Hook", { hook: hook.id, cause }),
        ),
      );
    }
    // A Hook that is gone, or is no longer watched for, has no task. The first look also finds
    // the tasks of Hooks that went while this server was not running.
    const stored = first
      ? (yield* tasks.list()).tasks.flatMap((task) => boardHookOfTask(task.id) ?? [])
      : [...watched.keys()];
    for (const id of stored) {
      if (wanted.has(id)) continue;
      yield* tasks.delete({ id: boardHookTaskId(id) }).pipe(
        Effect.andThen(Effect.sync(() => watched.delete(id))),
        Effect.catchCause((cause) =>
          Effect.logWarning("T3 Code did not remove the task of a Hook", { hook: id, cause }),
        ),
      );
    }
  });

  yield* runs.serve((id, run) =>
    boards.fireHook({
      id,
      runId: hookRunId(run.key),
      byHand: run.byHand,
      event: run.request === null ? null : hookEventOfRequest(run.request),
    }),
  );

  yield* forkParked(
    Stream.runForEach(boards.subscribe(), (item) => {
      if (item.type !== "snapshot" && !item.operations.some(changesHookTasks)) return Effect.void;
      return syncing.withPermits(1)(
        item.type === "snapshot"
          ? sync(item.board, true)
          : Effect.flatMap(boards.read, (board) => sync(board, false)),
      );
    }).pipe(
      Effect.tapError((error) =>
        Effect.logError("The Board could not be read, so T3 Code watches for no Hook", error),
      ),
      Effect.ignoreCause,
    ),
  );
});

/**
 * Keeps T3 Code's scheduler in step with the Board's Hooks for as long as the server runs. Needs
 * the Board, `ScheduledTaskService`, settings and the same `BoardHookRuns` the scheduler has.
 */
export const layer = Layer.effectDiscard(make);
