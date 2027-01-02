import { EnvironmentId, ProjectId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  type Board,
  type BoardBox,
  BoardBoxId,
  type BoardChatUsage,
  type BoardChatUsageStreamItem,
  type BoardEditOperation,
  BoardSubCanvasId,
} from "@t3tools/contracts/board";
import { ModelSelection } from "@t3tools/contracts/modelSelection";
import type {
  OrchestrationV2ProviderThread,
  OrchestrationV2ProviderTurn,
  ThreadGroup,
} from "@t3tools/contracts/orchestrationV2";

import { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import { BOARD_THREAD_GROUP, EMPTY_BOARD } from "@t3tools/shared/board";
import * as Schema from "effect/Schema";

import {
  BOARD_BOX_SIZE,
  boardSteps,
  freePlaceInSubCanvas,
  freePlaceOutside,
  growSubCanvasOperations,
  stepArea,
} from "./boardCanvas.logic.ts";

import {
  deriveLatestContextWindowSnapshot,
  latestProviderTurnTokenUsage,
} from "../state/contextWindow.ts";
import type { ThreadRunSummary } from "../state/models.ts";

// The rules of a Box: how it is written, when it can start, and which numbers of its chat T3
// Code knows.

// R4: what a Box has: a prompt, a location and a model. R7: and the access its chat starts with.
const BoxContents = Schema.Struct({
  prompt: Schema.String,
  location: Schema.NullOr(ProjectId),
  model: Schema.NullOr(ModelSelection),
  runtimeMode: Schema.optionalKey(RuntimeMode),
});
type BoxContents = typeof BoxContents.Type;

/**
 * What the owner asked for when the panel was opened to write a Box: a new Box, with the id it
 * will have and where he asked for it, or a Box to edit, with what it held when it was opened.
 * `environmentId` is the machine of the Board the Box is on.
 */
export const BoxDraftRequest = Schema.Union([
  Schema.Struct({
    mode: Schema.Literal("add"),
    environmentId: EnvironmentId,
    id: BoardBoxId,
    x: Schema.Finite,
    y: Schema.Finite,
    subCanvasId: Schema.NullOr(BoardSubCanvasId),
  }),
  Schema.Struct({
    mode: Schema.Literal("edit"),
    environmentId: EnvironmentId,
    id: BoardBoxId,
    opened: BoxContents,
  }),
]);
export type BoxDraftRequest = typeof BoxDraftRequest.Type;

/** The request that opens the panel to edit a Box, holding what the Box has right now. */
export function editBoxRequest(environmentId: EnvironmentId, box: BoardBox): BoxDraftRequest {
  return {
    mode: "edit",
    environmentId,
    id: box.id,
    opened: {
      prompt: box.prompt,
      location: box.location,
      model: box.model,
      ...(box.runtimeMode === undefined ? {} : { runtimeMode: box.runtimeMode }),
    },
  };
}

/**
 * Whether closing the panel would drop something the owner wrote: anything at all for a new Box,
 * and a prompt other than the Box's own for a Box that is edited. `prompt` and `hasContent` are
 * the draft's, as T3 Code's composer holds them.
 */
export function boxDraftHoldsWriting(
  request: BoxDraftRequest | undefined,
  prompt: string | undefined,
  hasContent: boolean,
): boolean {
  return request?.mode === "edit" ? (prompt ?? "") !== request.opened.prompt : hasContent;
}

/**
 * Why a Box that was written is not saved, or null when it is. `gone`: the request is no longer
 * held. `elsewhere`: the draft is on another machine than the Board. `attached`: R4, a Box holds
 * text only. `worktree`: R7, a Box's chat starts in the project's own folder.
 */
export function boxDraftRefusal(input: {
  readonly request: BoxDraftRequest | undefined;
  readonly environmentId: EnvironmentId;
  readonly textOnly: boolean;
  readonly startsInProjectFolder: boolean;
}): "gone" | "elsewhere" | "attached" | "worktree" | null {
  if (input.request === undefined) return "gone";
  if (input.request.environmentId !== input.environmentId) return "elsewhere";
  if (!input.textOnly) return "attached";
  return input.startsInProjectFolder ? null : "worktree";
}

const BOX_DRAFT_GROUP_PREFIX = `${BOARD_THREAD_GROUP.id}-box-`;

// R18: a Box is written in T3 Code's own new-chat view. Its draft is told apart from a chat's by
// its thread group, which T3 Code keeps with a draft while a project and a model are chosen
// (apps/web/src/composerDraftStore.ts). That group is never sent to the server.

/**
 * The thread group of the draft one Box is written in. Every draft has its own, so two Boxes
 * being written never share what was asked for. `fresh` names the group and must be letters,
 * digits, `_` or `-`, as a group's id must (packages/contracts/src/orchestrationV2.ts).
 */
export function boxDraftGroup(fresh: string): ThreadGroup {
  return { id: `${BOX_DRAFT_GROUP_PREFIX}${fresh}`, name: BOARD_THREAD_GROUP.name };
}

/**
 * The groups of the drafts a new request takes the place of, among the requests `held` by group
 * id: a Box that is opened to edit again starts from the Box as the Board shows it, so its
 * earlier draft goes. A new Box takes no draft's place.
 */
export function replacedBoxDraftGroups(
  held: Readonly<Record<string, BoxDraftRequest>>,
  request: BoxDraftRequest,
): ReadonlyArray<string> {
  if (request.mode === "add") return [];
  return Object.keys(held).filter((groupId) => {
    const other = held[groupId];
    return (
      other?.mode === "edit" &&
      other.environmentId === request.environmentId &&
      other.id === request.id
    );
  });
}

/** Whether a draft's thread group says the draft is a Box being written (`boxDraftGroup`). */
export function isBoxDraftGroup(group: ThreadGroup | null | undefined): group is ThreadGroup {
  return group != null && group.id.startsWith(BOX_DRAFT_GROUP_PREFIX);
}

const sameModel = (a: BoxContents["model"], b: BoxContents["model"]) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * R4: the operations that save a Box written in the panel. `board` is the shown Board. A new Box
 * goes to a free place of its Sub-canvas, or the one nearest the place asked for. An edited Box is
 * sent only what the owner changed since he opened it, so another client's change is kept; one the
 * Board no longer shows is sent whole, so the Board refuses it.
 */
export function boxDraftOperations(
  request: BoxDraftRequest,
  contents: BoxContents,
  board: Pick<Board, "subCanvases" | "boxes" | "steps"> | null,
): ReadonlyArray<BoardEditOperation> {
  if (request.mode === "add") {
    const shownBoard = board ?? EMPTY_BOARD;
    const subCanvas = shownBoard.subCanvases.find(
      (candidate) => candidate.id === request.subCanvasId,
    );
    const asked = {
      x: request.x + BOARD_BOX_SIZE.width / 2,
      y: request.y + BOARD_BOX_SIZE.height / 2,
    };
    const place =
      subCanvas === undefined
        ? { ...freePlaceOutside(asked, BOARD_BOX_SIZE, shownBoard), height: null }
        : freePlaceInSubCanvas(subCanvas, BOARD_BOX_SIZE, boardSteps(shownBoard).map(stepArea));
    return [
      ...(subCanvas === undefined || place.height === null
        ? []
        : growSubCanvasOperations(shownBoard, subCanvas.id, place.height)),
      {
        type: "box.add",
        box: {
          id: request.id,
          x: place.x,
          y: place.y,
          subCanvasId: request.subCanvasId,
          prompt: contents.prompt,
          location: contents.location,
          model: contents.model,
          ...(contents.runtimeMode === undefined ? {} : { runtimeMode: contents.runtimeMode }),
          threadId: null,
        },
      },
    ];
  }
  const shown = board?.boxes.some((box) => box.id === request.id) === true;
  const opened = shown ? request.opened : undefined;
  const changes = {
    ...(contents.prompt === opened?.prompt ? {} : { prompt: contents.prompt }),
    ...(contents.location === opened?.location ? {} : { location: contents.location }),
    ...(opened !== undefined && sameModel(contents.model, opened.model)
      ? {}
      : { model: contents.model }),
    ...(contents.runtimeMode === undefined || contents.runtimeMode === opened?.runtimeMode
      ? {}
      : { runtimeMode: contents.runtimeMode }),
  };
  return Object.keys(changes).length === 0
    ? []
    : [{ type: "box.update", id: request.id, ...changes }];
}

/**
 * Whether a Box has what a T3 thread needs to start: a message, a location and a model. A Box
 * that already has its chat does not start again. A Box whose start is still asked for can be
 * started again: that asks T3 Code for the same thread (`boxStartIds`).
 */
export function boxCanStart(
  box: Pick<BoardBox, "prompt" | "location" | "model" | "threadId">,
): boolean {
  return (
    box.threadId === null && box.location !== null && box.model !== null && box.prompt.trim() !== ""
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

/** R35: no usage is held: the subscription has sent nothing yet. */
export const NO_BOX_CHAT_USAGE: ReadonlyArray<BoardChatUsage> = [];

/**
 * R35: folds what the usage subscription sends into the usage a client holds for a chat, one
 * entry for each provider thread. A snapshot replaces it, which is also what a reconnect sends
 * first; a change replaces the entry of its provider thread. Nothing is asked for again.
 */
export function reduceBoxChatUsage(
  held: ReadonlyArray<BoardChatUsage>,
  item: BoardChatUsageStreamItem,
): ReadonlyArray<BoardChatUsage> {
  if (item.type === "snapshot") return item.usage;
  const index = held.findIndex((usage) => usage.providerThreadId === item.usage.providerThreadId);
  if (index === -1) return [...held, item.usage];
  const next = held.slice();
  next[index] = item.usage;
  return next;
}

/**
 * R35: the Box's numbers from the usage the subscription keeps current, under the same rule as
 * `boxChatUsage`. Pass the chat's active provider thread, from its live thread shell.
 */
export function boxLiveChatUsage(
  usage: ReadonlyArray<BoardChatUsage>,
  activeProviderThreadId: OrchestrationV2ProviderThread["id"] | null,
): BoxChatUsage | null {
  return boxChatUsage(
    usage.map(({ providerThreadId, contextUsage, updatedAt }) => ({
      id: providerThreadId,
      contextUsage,
      updatedAt,
    })),
    usage.flatMap(({ providerThreadId, tokenUsage }) =>
      tokenUsage === null ? [] : [{ providerThreadId, tokenUsage }],
    ),
    activeProviderThreadId,
  );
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
