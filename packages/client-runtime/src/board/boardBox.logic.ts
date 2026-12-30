import { CommandId, MessageId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import type { BoardBox, BoardOperation } from "@t3tools/contracts/board";
import type {
  OrchestrationV2ProviderThread,
  OrchestrationV2ProviderTurn,
  ThreadGroup,
} from "@t3tools/contracts/orchestrationV2";

import {
  deriveLatestContextWindowSnapshot,
  latestProviderTurnTokenUsage,
} from "../state/contextWindow.ts";
import type { ThreadRunSummary } from "../state/models.ts";

// The rules of a Box: what its chat starts with, when it can start, and which numbers of its chat
// T3 Code knows.

/**
 * The message a Box's chat starts with. R18: a Box can be driven by a skill, and T3 Code invokes a
 * skill by `$name` in the message text, which is what its composer inserts when a skill is picked
 * (apps/web/src/components/chat/ChatComposer.tsx).
 */
export function boxStartMessage(box: Pick<BoardBox, "prompt" | "skill">): string {
  return box.skill === null ? box.prompt : `$${box.skill} ${box.prompt}`;
}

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
 * R4: the ids a start of a Box sends to T3 Code, all made from the thread it asks for. T3 Code
 * answers a launch it has seen before with the thread that launch made (`ThreadLaunchService` in
 * apps/server/src/orchestration-v2/ThreadLaunchService.ts), so asking again never makes a second
 * chat.
 */
export function boxStartIds(threadId: ThreadId): {
  readonly commandId: CommandId;
  readonly messageId: MessageId;
} {
  return {
    commandId: CommandId.make(`board-start:${threadId}`),
    messageId: MessageId.make(`board-start:${threadId}`),
  };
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
): ReadonlyArray<BoardOperation> {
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
 * R5: the Board's relation to its chats is shown with T3 Code's thread groups. Every Box's chat is
 * in this one group, so the left-hand list shows which chats are on the Board. The name is the
 * spec's term and is stored with the thread, so it is the same for every client and language.
 */
export const BOARD_THREAD_GROUP: ThreadGroup = { id: "factory-board", name: "Board" };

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
