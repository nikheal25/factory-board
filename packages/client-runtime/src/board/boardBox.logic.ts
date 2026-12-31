import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { BoardBox, BoardEditOperation } from "@t3tools/contracts/board";
import type {
  OrchestrationV2ProviderThread,
  OrchestrationV2ProviderTurn,
  ThreadGroup,
} from "@t3tools/contracts/orchestrationV2";

import { BOARD_THREAD_GROUP, boxStartMessage } from "@t3tools/shared/board";

import {
  deriveLatestContextWindowSnapshot,
  latestProviderTurnTokenUsage,
} from "../state/contextWindow.ts";
import type { ThreadRunSummary } from "../state/models.ts";

// The rules of a Box: what its chat starts with, when it can start, and which numbers of its chat
// T3 Code knows.

/**
 * Whether a Box has what a T3 thread needs to start: a message, a location and a model. A Box
 * that already has its chat does not start again. A Box whose start is still asked for can be
 * started again: that asks T3 Code for the same thread (`boxStartIds`).
 */
export function boxCanStart(
  box: Pick<BoardBox, "prompt" | "skill" | "location" | "model" | "threadId">,
): boolean {
  return (
    box.threadId === null &&
    box.location !== null &&
    box.model !== null &&
    boxStartMessage(box).trim() !== ""
  );
}

/**
 * R4: what the Board is told once T3 Code has answered a start. `started`: the Box is that chat.
 * `refused`: T3 Code said no, so the start is taken back and the Box can be edited and started
 * afresh. `unknown`: no answer came, so the start stays asked for and can be asked for again.
 */
export function boxStartSettlement(
  box: Pick<BoardBox, "id">,
  threadId: ThreadId,
  outcome: "started" | "refused" | "unknown",
): ReadonlyArray<BoardEditOperation> {
  if (outcome === "unknown") return [];
  return [
    { type: outcome === "started" ? "box.setThread" : "box.releaseStart", id: box.id, threadId },
  ];
}

/** R13: the numbers T3 Code holds for a chat. A number no provider reported is null. */
export interface BoxChatUsage {
  readonly usedTokens: number;
  readonly maxTokens: number | null;
  readonly cost: { readonly amount: number; readonly currency: string } | null;
  readonly toolUses: number | null;
  readonly durationMs: number | null;
}

/**
 * R13: the tokens, cost, tool uses and duration T3 Code holds for a chat. Tokens are read the way
 * T3 Code's context meter reads them (ChatView.tsx): the newest report of the active provider
 * thread's turns, else the provider thread's own. Pass the chat's provider threads and turns.
 */
export function boxChatUsage(
  providerThreads: ReadonlyArray<
    Pick<OrchestrationV2ProviderThread, "id" | "contextUsage" | "updatedAt">
  >,
  providerTurns: ReadonlyArray<
    Pick<OrchestrationV2ProviderTurn, "providerThreadId" | "tokenUsage">
  >,
  activeProviderThreadId: OrchestrationV2ProviderThread["id"] | null,
): BoxChatUsage | null {
  const active = providerThreads.find((thread) => thread.id === activeProviderThreadId);
  const tokens = deriveLatestContextWindowSnapshot(
    [],
    latestProviderTurnTokenUsage(providerTurns, null, active),
    active,
  );
  if (tokens === null) return null;
  // A turn's report carries tokens only; cost, tool uses and duration are the provider thread's.
  const reported = active?.contextUsage;
  return {
    usedTokens: tokens.usedTokens,
    maxTokens: tokens.maxTokens ?? null,
    cost: tokens.cost ?? reported?.cost ?? null,
    toolUses: tokens.toolUses ?? reported?.toolUses ?? null,
    durationMs: tokens.durationMs ?? reported?.durationMs ?? null,
  };
}

/** How long the chat's latest turn took, once it has finished. Null while it runs or before any. */
export function boxFinishedRunMs(
  latestRun: Pick<ThreadRunSummary, "startedAt" | "completedAt"> | null,
): number | null {
  if (latestRun?.startedAt == null || latestRun.completedAt == null) return null;
  const elapsed = Date.parse(latestRun.completedAt) - Date.parse(latestRun.startedAt);
  return Number.isFinite(elapsed) && elapsed >= 0 ? elapsed : null;
}

/**
 * The thread group change to ask for when a chat comes onto the Board or leaves it, or null when
 * there is nothing to change. R5: nothing is replaced, so a chat the owner already put in a group
 * of his own stays there, and leaving the Board only takes a chat out of the Board's group.
 * `expectedGroup` makes T3 Code refuse the change if the chat's group changed in the meantime.
 */
export function boardGroupChange(
  current: ThreadGroup | null | undefined,
  onBoard: boolean,
): { readonly group: ThreadGroup | null; readonly expectedGroup: ThreadGroup | null } | null {
  if (onBoard) {
    return current == null ? { group: BOARD_THREAD_GROUP, expectedGroup: null } : null;
  }
  return current?.id === BOARD_THREAD_GROUP.id ? { group: null, expectedGroup: current } : null;
}
