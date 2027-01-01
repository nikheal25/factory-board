import type { ProviderThreadId } from "@t3tools/contracts/baseSchemas";
import type { BoardChatUsage, BoardChatUsageStreamItem } from "@t3tools/contracts/board";
import type {
  OrchestrationV2ProviderThread,
  OrchestrationV2ProviderTurn,
} from "@t3tools/contracts/orchestrationV2";
import { withPreviousProviderTurnUsage } from "@t3tools/shared/orchestrationV2Timeline";
import * as DateTime from "effect/DateTime";
import * as Stream from "effect/Stream";

// R35: what the Board sends a client about a chat's usage is folded here from T3 Code's own
// provider thread and provider turn records, as they are read once and then as T3 Code reports
// each change of them. Nothing is read again.

type UsageThread = Pick<OrchestrationV2ProviderThread, "id" | "contextUsage" | "updatedAt">;

/** What is held of one provider thread: its record, and the turn whose report is the newest. */
interface ProviderThreadUsage {
  readonly thread: UsageThread | null;
  readonly turn: OrchestrationV2ProviderTurn | null;
}

/** What is held of a chat's usage while a client reads it, by provider thread. */
export type ChatUsageState = ReadonlyMap<ProviderThreadId, ProviderThreadUsage>;

/** Nothing is held yet: the chat has reported no usage, or it has not been read. */
export const NO_CHAT_USAGE: ChatUsageState = new Map();

/** A fold's result: what is held now, and what to send, which is null when nothing changed. */
export interface ChatUsageStep {
  readonly state: ChatUsageState;
  readonly changed: BoardChatUsage | null;
}

// A provider thread's usage can be sent once its own record is held: the record carries when
// the provider thread last changed, which a client needs to read `contextUsage`.
function usageOf(held: ProviderThreadUsage): BoardChatUsage | null {
  return held.thread === null
    ? null
    : {
        providerThreadId: held.thread.id,
        contextUsage: held.thread.contextUsage ?? null,
        updatedAt: held.thread.updatedAt,
        tokenUsage: held.turn?.tokenUsage ?? null,
      };
}

// The numbers of a provider thread, as text: the records are plain data, so the same values are
// the same text. T3 Code reports a provider thread on every change of it, and most change no
// number; when it last changed is not a number a Box shows.
function numbersOf(usage: BoardChatUsage | null): string | null {
  return usage === null ? null : JSON.stringify([usage.contextUsage, usage.tokenUsage]);
}

function stepTo(
  state: ChatUsageState,
  id: ProviderThreadId,
  next: ProviderThreadUsage,
): ChatUsageStep {
  const before = state.get(id);
  const sent = before === undefined ? null : usageOf(before);
  const changed = usageOf(next);
  return {
    state: new Map(state).set(id, next),
    changed: changed === null || numbersOf(changed) === numbersOf(sent) ? null : changed,
  };
}

/** R35: every provider thread's usage that is held, which is what a client is sent first. */
export function chatUsageHeld(state: ChatUsageState): ReadonlyArray<BoardChatUsage> {
  return [...state.values()].flatMap((held) => usageOf(held) ?? []);
}

/**
 * R35: the usage once T3 Code reported a provider thread. A report older than the one held is
 * left out: events since the first read are sent again after it, so an older record can arrive
 * after a newer one.
 */
export function withProviderThread(state: ChatUsageState, thread: UsageThread): ChatUsageStep {
  const held = state.get(thread.id);
  if (
    held !== undefined &&
    held.thread !== null &&
    DateTime.toEpochMillis(thread.updatedAt) < DateTime.toEpochMillis(held.thread.updatedAt)
  ) {
    return { state, changed: null };
  }
  const { id, contextUsage, updatedAt } = thread;
  return stepTo(state, id, { thread: { id, contextUsage, updatedAt }, turn: held?.turn ?? null });
}

/**
 * R35: the usage once T3 Code reported a provider turn. The newest report of a provider thread's
 * turns is kept, as T3 Code's context meter picks it (packages/client-runtime/src/state/contextWindow.ts).
 * A report that leaves the tokens out keeps the turn's tokens, under T3 Code's own rule
 * (`withPreviousProviderTurnUsage` in packages/shared/src/orchestrationV2Timeline.ts).
 */
export function withProviderTurn(
  state: ChatUsageState,
  turn: OrchestrationV2ProviderTurn,
): ChatUsageStep {
  const held = state.get(turn.providerThreadId);
  const kept = held?.turn ?? null;
  const next = withPreviousProviderTurnUsage(kept === null ? [] : [kept], turn);
  const replaces =
    next.tokenUsage === undefined
      ? // T3 Code cleared the tokens of the very turn that is held.
        kept !== null && kept.id === next.id
      : kept === null ||
        kept.tokenUsage === undefined ||
        Date.parse(next.tokenUsage.updatedAt) >= Date.parse(kept.tokenUsage.updatedAt);
  if (!replaces) return { state, changed: null };
  return stepTo(state, turn.providerThreadId, { thread: held?.thread ?? null, turn: next });
}

/** A change of a chat's usage as T3 Code reports it: a provider thread's, or a provider turn's. */
export type ChatUsageEvent =
  | { readonly type: "provider-thread.updated"; readonly payload: UsageThread }
  | { readonly type: "provider-turn.updated"; readonly payload: OrchestrationV2ProviderTurn };

/**
 * R35: what a client is sent of a chat's usage: what is held when it subscribes, once, then each
 * change T3 Code reports after it, in the order reported. A report that changes no number sends
 * nothing.
 */
export function chatUsageItems<E, R>(
  held: ChatUsageState,
  events: Stream.Stream<ChatUsageEvent, E, R>,
): Stream.Stream<BoardChatUsageStreamItem, E, R> {
  const changes = events.pipe(
    Stream.mapAccum(
      () => held,
      (state, event) => {
        const step =
          event.type === "provider-thread.updated"
            ? withProviderThread(state, event.payload)
            : withProviderTurn(state, event.payload);
        return [
          step.state,
          step.changed === null ? [] : [{ type: "usage" as const, usage: step.changed }],
        ] as const;
      },
    ),
  );
  return Stream.concat(
    Stream.succeed<BoardChatUsageStreamItem>({ type: "snapshot", usage: chatUsageHeld(held) }),
    changes,
  );
}
