import type { ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { BoardChatReadError, type BoardChatUsageStreamItem } from "@t3tools/contracts/board";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type { OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";
import {
  SUBAGENT_RESULT_TURN_ITEM_TYPES,
  subagentResultForRun,
} from "@t3tools/provider-core/server/subagentProjection";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import {
  type ChatUsageEvent,
  chatUsageItems,
  type ChatUsageState,
  NO_CHAT_USAGE,
  withProviderThread,
  withProviderTurn,
} from "./BoardChatUsage.logic.ts";

/** What the Board takes from an existing chat when the chat becomes a Box (R15). */
export interface BoardChat {
  /** The chat's starting message, exactly as it was sent. Empty when the chat has no message yet. */
  readonly prompt: string;
  readonly location: ProjectId;
  readonly model: ModelSelection;
  /** The access the chat has, as T3 Code holds it for the thread. */
  readonly runtimeMode: RuntimeMode;
  /** Whether a turn of the chat is running or queued right now. */
  readonly working: boolean;
}

/** R9: the final response of one finished turn of a chat. */
export interface BoardChatOutput {
  readonly runId: RunId;
  /** Where the turn stands among the chat's turns: a later turn has a higher number. */
  readonly ordinal: number;
  readonly text: string;
}

/**
 * Reads the parts of a T3 thread that the Board uses. It is its own service so the Board's rules
 * can be tested without a running orchestrator.
 */
export class BoardChatReader extends Context.Service<
  BoardChatReader,
  {
    /** Null when no thread has this id. */
    readonly read: (threadId: ThreadId) => Effect.Effect<BoardChat | null, BoardChatReadError>;
    /**
     * R9: the final response of a turn. Null unless the turn completed: a turn that failed or was
     * stopped has no final response, which is also how T3 Code's workflows read a turn
     * (../workflows/WorkflowAgentThreads.ts).
     */
    readonly outputOf: (
      threadId: ThreadId,
      run: OrchestrationV2Run,
    ) => Effect.Effect<BoardChatOutput | null, BoardChatReadError>;
    /** R9: the final response of the chat's latest turn, under the same rule as `outputOf`. */
    readonly latestOutput: (
      threadId: ThreadId,
    ) => Effect.Effect<BoardChatOutput | null, BoardChatReadError>;
    /**
     * R9: the final responses of the turns that finished after the turn `after`, oldest first.
     * Only the latest turn's when `after` is null or is no turn of this chat.
     */
    readonly outputsAfter: (
      threadId: ThreadId,
      after: RunId | null,
    ) => Effect.Effect<ReadonlyArray<BoardChatOutput>, BoardChatReadError>;
    /** Where a turn stands among the chat's turns. Null when the chat has no such turn. */
    readonly ordinalOf: (
      threadId: ThreadId,
      runId: RunId,
    ) => Effect.Effect<number | null, BoardChatReadError>;
    /**
     * R35: the usage T3 Code holds for a chat, once, then each change of it as T3 Code reports
     * it, for as long as it is read. Nothing is read a second time and nothing polls.
     */
    readonly usage: (
      threadId: ThreadId,
    ) => Stream.Stream<BoardChatUsageStreamItem, BoardChatReadError>;
  }
>()("t3/board/BoardChatReader") {}

const make = Effect.gen(function* () {
  const threads = yield* ThreadManagementService.ThreadManagementService;

  const failedFor =
    (threadId: ThreadId) =>
    <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.mapError(effect, (cause) => new BoardChatReadError({ threadId, cause }));

  const read = Effect.fn("BoardChatReader.read")(
    function* (threadId: ThreadId) {
      const shell = yield* threads.getThreadShell(threadId);
      if (shell === null) return null;
      // T3 Code returns a thread's messages oldest first (ProjectionStore.getThreadRecords in
      // ../orchestration-v2/ProjectionStore.ts), so the first user message is the starting message.
      const { messages } = yield* threads.getThreadRecords(threadId, ["messages"], {
        messageRoles: ["user"],
      });
      return {
        prompt: messages[0]?.text ?? "",
        location: shell.projectId,
        model: shell.modelSelection,
        runtimeMode: shell.runtimeMode,
        working: shell.activeRunId !== null,
      };
    },
    (effect, threadId) => failedFor(threadId)(effect),
  );

  const outputOf = Effect.fn("BoardChatReader.outputOf")(
    function* (threadId: ThreadId, run: OrchestrationV2Run) {
      if (run.status !== "completed") return null;
      // The same read T3 Code's workflows make for a turn's reply.
      const records = yield* threads.getThreadRecords(
        threadId,
        ["messages", "turnItems", "providerTurns"],
        {
          messageRoles: ["assistant"],
          messageRunIds: [run.id],
          turnItemRunId: run.id,
          turnItemTypes: SUBAGENT_RESULT_TURN_ITEM_TYPES,
          providerTurnAttemptIds: run.activeAttemptId === null ? [] : [run.activeAttemptId],
        },
      );
      return {
        runId: run.id,
        ordinal: run.ordinal,
        text: subagentResultForRun(records, run).text,
      };
    },
    (effect, threadId) => failedFor(threadId)(effect),
  );

  const latestOutput = Effect.fn("BoardChatReader.latestOutput")(function* (threadId: ThreadId) {
    const shell = yield* failedFor(threadId)(threads.getThreadShell(threadId));
    if (shell === null || shell.latestRunId === null) return null;
    const { runs } = yield* failedFor(threadId)(
      threads.getThreadRecords(threadId, ["runs"], { runIds: [shell.latestRunId] }),
    );
    const run = runs[0];
    return run === undefined ? null : yield* outputOf(threadId, run);
  });

  const outputsAfter = Effect.fn("BoardChatReader.outputsAfter")(function* (
    threadId: ThreadId,
    after: RunId | null,
  ) {
    const shell = yield* failedFor(threadId)(threads.getThreadShell(threadId));
    if (shell === null || shell.latestRunId === null || shell.latestRunId === after) return [];
    const { runs } = yield* failedFor(threadId)(threads.getThreadRecords(threadId, ["runs"]));
    const from = runs.find((run) => run.id === after);
    const later =
      from === undefined
        ? runs.filter((run) => run.id === shell.latestRunId)
        : runs
            .filter((run) => run.ordinal > from.ordinal)
            .sort((left, right) => left.ordinal - right.ordinal);
    const outputs = yield* Effect.forEach(later, (run) => outputOf(threadId, run));
    return outputs.filter((output) => output !== null);
  });

  const ordinalOf = Effect.fn("BoardChatReader.ordinalOf")(function* (
    threadId: ThreadId,
    runId: RunId,
  ) {
    const { runs } = yield* failedFor(threadId)(
      threads.getThreadRecords(threadId, ["runs"], { runIds: [runId] }),
    );
    return runs[0]?.ordinal ?? null;
  });

  // What T3 Code holds now: the active provider thread and the newest report of its turns, read
  // with the filter T3 Code's own idle compaction reads them with
  // (../orchestration-v2/IdleCompactionService.ts), so the read does not grow with the chat.
  const usageNow = Effect.fn("BoardChatReader.usageNow")(function* (threadId: ThreadId) {
    const shell = yield* threads.getThreadShell(threadId);
    const active = shell?.activeProviderThreadId ?? null;
    if (active === null) return NO_CHAT_USAGE;
    const records = yield* threads.getThreadRecords(
      threadId,
      ["providerThreads", "providerTurns"],
      {
        providerThreadIds: [active],
        providerTurnThreadIds: [active],
        latestProviderTurnUsageOnly: true,
      },
    );
    let state: ChatUsageState = NO_CHAT_USAGE;
    for (const thread of records.providerThreads) state = withProviderThread(state, thread).state;
    for (const turn of records.providerTurns) state = withProviderTurn(state, turn).state;
    return state;
  });

  // T3 Code's own stream of one thread's events of one type, from a point in the thread's
  // history on (`streamStoredEventsFrom` in ../orchestration-v2/Orchestrator.ts). It filters in
  // the server, so the chat's text never reaches a client through it.
  const usage: BoardChatReader["Service"]["usage"] = (threadId) =>
    Stream.unwrap(
      Effect.gen(function* () {
        // Read before the usage is, so a change between the two is sent again and not lost.
        const afterSequence = yield* threads.getThreadEventSequence(threadId);
        // A read that fails must not leave the Box without its live numbers.
        const held = yield* usageNow(threadId).pipe(
          Effect.tapError((error) =>
            Effect.logWarning("The usage of a Board chat could not be read", error),
          ),
          Effect.orElseSucceed(() => NO_CHAT_USAGE),
        );
        const events = Stream.merge(
          threads.streamStoredEventsFrom({
            threadId,
            afterSequence,
            eventType: "provider-thread.updated",
          }),
          threads.streamStoredEventsFrom({
            threadId,
            afterSequence,
            eventType: "provider-turn.updated",
          }),
        ).pipe(
          Stream.flatMap(({ event }): Stream.Stream<ChatUsageEvent> =>
            event.type === "provider-thread.updated" || event.type === "provider-turn.updated"
              ? Stream.succeed(event)
              : Stream.empty,
          ),
        );
        return chatUsageItems(held, events);
      }),
    ).pipe(Stream.mapError((cause) => new BoardChatReadError({ threadId, cause })));

  return BoardChatReader.of({ read, outputOf, latestOutput, outputsAfter, ordinalOf, usage });
});

/** Reads chats from T3 Code's own thread store. Needs `ThreadManagementService`. */
export const layer = Layer.effect(BoardChatReader, make);
