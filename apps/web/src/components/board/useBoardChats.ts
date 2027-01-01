import {
  boardGroupChange,
  boxCanStart,
  boxStartSettlement,
} from "@t3tools/client-runtime/board/box";
import {
  type BoardPoint,
  cascadedPositions,
  stepsOfSubCanvas,
} from "@t3tools/client-runtime/board/canvas";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { deriveThreadTitleSeed } from "@t3tools/client-runtime/operations";
import {
  isAtomCommandOutcomeUnknown,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  type BoardBox,
  BoardBoxId,
  type BoardSubCanvas,
  type BoardSubCanvasId,
} from "@t3tools/contracts/board";
import { BOARD_THREAD_GROUP, boxStartIds, isBoardBox } from "@t3tools/shared/board";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { part, plural, useGT, useMessages } from "gt-react";

import { useEnvironmentSettings } from "../../hooks/useSettings";
import { newThreadId, randomUUID } from "../../lib/utils";
import { readLocalApi } from "../../localApi";
import { boardEnvironment } from "../../state/board";
import {
  readEnvironmentThreadGroupsEnabled,
  readThreadShell,
  waitForThreadShell,
} from "../../state/entities";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { toastManager } from "../ui/toast";
import { readServerBoard, readShownBoard, useApplyBoard } from "./useBoard";

/**
 * R5: returns the function that shows, in the left-hand list, that a chat is on the Board or no
 * longer is, with T3 Code's thread groups. T3 Code refuses group changes while Settings → Labs →
 * Thread groups is off, so nothing is asked for then; the Board works the same without it.
 */
export function useSetBoardRelation(environmentId: EnvironmentId) {
  const setGroup = useOrchestrationCommand(threadEnvironment.setGroup, { reportFailure: false });
  return (threadId: ThreadId, onBoard: boolean) => {
    if (!readEnvironmentThreadGroupsEnabled(environmentId)) return;
    const shell = readThreadShell(scopeThreadRef(environmentId, threadId));
    const change = shell === null ? null : boardGroupChange(shell.group, onBoard);
    if (change !== null) void setGroup({ environmentId, input: { threadId, ...change } });
  };
}

/**
 * R7: returns the function that starts a Box: a real T3 thread at the Box's location, on its
 * model, whose first message is its prompt. It is started the way T3 Code's
 * composer starts a thread (apps/web/src/components/chat/useMultipleModelSend.ts), in the
 * project's own folder, so it is an ordinary chat in the left-hand list.
 */
export function useStartBox(environmentId: EnvironmentId) {
  const gt = useGT();
  const m = useMessages();
  const settings = useEnvironmentSettings(environmentId);
  const apply = useApplyBoard(environmentId);
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const setRelation = useSetBoardRelation(environmentId);
  return async (shown: BoardBox) => {
    // R4: a Box is one chat. A start the server's Board already holds is asked for again as that
    // same thread, with what it holds. Otherwise the Board first records this start, only while
    // the Box has none and still holds what is shown, so two starts at once ask for one chat.
    const stored = readServerBoard(environmentId)?.boxes.find((entry) => entry.id === shown.id);
    const box = stored?.startingThreadId === undefined ? shown : stored;
    const { location, model } = box;
    if (!boxCanStart(box) || location === null || model === null) return;
    const threadId = stored?.startingThreadId ?? newThreadId();
    if (stored?.startingThreadId === undefined) {
      const claimed = await apply([
        {
          type: "box.claimStart",
          id: box.id,
          threadId,
          prompt: box.prompt,
          location,
          model,
        },
      ]);
      if (claimed?.[0] !== true) return;
    }
    const { commandId, messageId } = boxStartIds(threadId);
    const text = box.prompt;
    const title = deriveThreadTitleSeed({ text, attachments: [] }, m);
    const runtimeMode =
      box.runtimeMode ?? resolveProjectSettings(settings, location).settings.defaultRuntimeMode;
    const createdAt = new Date().toISOString();
    const result = await startTurn({
      environmentId,
      input: {
        commandId,
        threadId,
        message: { messageId, role: "user", text, attachments: [] },
        modelSelection: model,
        titleSeed: title,
        runtimeMode,
        interactionMode: "default",
        bootstrap: {
          createThread: {
            projectId: location,
            title,
            modelSelection: model,
            runtimeMode,
            interactionMode: "default",
            branch: null,
            worktreePath: null,
            createdAt,
            // R5: T3 Code starts the thread ungrouped while its Thread groups setting is off.
            // R30: a Box a run reached starts its chat in that run's group.
            group: box.run ?? BOARD_THREAD_GROUP,
          },
        },
        createdAt,
      },
    });
    const outcome =
      result._tag === "Success"
        ? "started"
        : isAtomCommandOutcomeUnknown(result)
          ? "unknown"
          : "refused";
    await apply(boxStartSettlement(box, threadId, outcome));
    if (result._tag === "Success") {
      const isABox = readShownBoard(environmentId)?.boxes.some(
        (entry) => (entry.threadId ?? entry.startingThreadId) === threadId,
      );
      // R5: the Box was removed while it started, so its chat is not one of the Board's.
      if (isABox === false && (await waitForThreadShell(scopeThreadRef(environmentId, threadId)))) {
        setRelation(threadId, false);
      }
      return;
    }
    toastManager.add({
      type: "error",
      title: gt`The Box could not be started`,
      description:
        thrownErrorMessage(squashAtomCommandFailure(result), m) ??
        gt`Check the connection and try again.`,
    });
  };
}

/**
 * R15: returns the function that brings existing chats onto the Board at a point, each as a Box
 * that is that chat, part of `subCanvasId` when they were dropped on a Sub-canvas. The server
 * reads each chat's first message, model and location itself, so the Box's prompt is the
 * message exactly.
 */
export function useAddChatsToBoard(environmentId: EnvironmentId) {
  const gt = useGT();
  const m = useMessages();
  const addChats = useOrchestrationCommand(boardEnvironment.addChats, { reportFailure: false });
  const setRelation = useSetBoardRelation(environmentId);
  return async (
    threadIds: ReadonlyArray<ThreadId>,
    at: BoardPoint,
    subCanvasId: BoardSubCanvasId | null,
  ) => {
    if (threadIds.length === 0) return;
    const positions = cascadedPositions(at, threadIds.length);
    const result = await addChats({
      environmentId,
      input: {
        chats: threadIds.flatMap((threadId, index) => {
          const position = positions[index];
          return position === undefined
            ? []
            : [{ boxId: BoardBoxId.make(randomUUID()), threadId, ...position, subCanvasId }];
        }),
      },
    });
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`The chat could not be added to the Board`,
        description:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ??
          gt`Check the connection and try again.`,
      });
      return;
    }
    for (const box of result.value.boxes) {
      if (box.threadId !== null) setRelation(box.threadId, true);
    }
    if (result.value.boxes.length < threadIds.length) {
      toastManager.add({
        type: "info",
        title: gt`Already on the Board`,
        description: gt`A chat is one Box. Chats that are already on the Board were not added again.`,
      });
    }
  };
}

/**
 * Returns the function that removes a Box, once the owner said yes in T3 Code's own confirm box
 * (../../confirmDialog.ts). R5: its chat is never removed. It leaves the plain "Board" group; a
 * chat of a run stays in its run's group (R30).
 */
export function useRemoveBox(environmentId: EnvironmentId) {
  const gt = useGT();
  const apply = useApplyBoard(environmentId);
  const setRelation = useSetBoardRelation(environmentId);
  return async (box: Pick<BoardBox, "id" | "threadId" | "startingThreadId">) => {
    const api = readLocalApi();
    if (!api) return;
    const chatId = box.threadId ?? box.startingThreadId;
    const confirmed = await settlePromise(() =>
      api.dialogs.confirm(
        [
          gt`Remove this Box?`,
          ...(chatId === undefined ? [] : [gt`Its chat stays in T3 Code.`]),
        ].join("\n"),
        { variant: "destructive" },
      ),
    );
    if (confirmed._tag === "Failure" || !confirmed.value) return;
    const removed = await apply([{ type: "box.remove", id: box.id }]);
    // Only once the Box is gone: a chat whose Box stayed is still one of the Board's.
    if (removed?.[0] === true && chatId !== undefined) setRelation(chatId, false);
  };
}

/**
 * Returns the function that removes a Sub-canvas with everything in it (R27). The owner is asked first, in T3 Code's own confirm box (../../confirmDialog.ts), which
 * tells him what goes. R5: the chats of its Boxes are never removed.
 */
export function useRemoveSubCanvas(environmentId: EnvironmentId) {
  const gt = useGT();
  const apply = useApplyBoard(environmentId);
  const setRelation = useSetBoardRelation(environmentId);
  return async (subCanvas: Pick<BoardSubCanvas, "id" | "name">) => {
    const board = readShownBoard(environmentId);
    const api = readLocalApi();
    if (board === null || !api) return;
    const members = stepsOfSubCanvas(board, subCanvas.id);
    const chats = members.flatMap((step) => {
      const chatId = isBoardBox(step) ? (step.threadId ?? step.startingThreadId) : undefined;
      return chatId === undefined ? [] : [chatId];
    });
    const count = members.length;
    const confirmed = await settlePromise(() =>
      api.dialogs.confirm(
        [
          subCanvas.name.trim() === ""
            ? gt`Remove this sub-canvas?`
            : gt`Remove "${{ name: subCanvas.name.trim() }}"?`,
          count === 0
            ? gt`Nothing is in it.`
            : gt`${plural(
                { count },
                {
                  one: part`The ${{ count }} step in it is removed from the Board with it, with its Lines.`,
                  other: part`The ${{ count }} steps in it are removed from the Board with it, with their Lines.`,
                },
              )}`,
          ...(chats.length === 0 ? [] : [gt`The chats of its Boxes stay in T3 Code.`]),
          gt`This cannot be undone.`,
        ].join("\n"),
        { variant: "destructive" },
      ),
    );
    if (confirmed._tag === "Failure" || !confirmed.value) return;
    const removed = await apply([{ type: "subCanvas.remove", id: subCanvas.id }]);
    // Only once it is gone: a chat whose Box stayed is still one of the Board's.
    if (removed?.[0] === true) for (const chatId of chats) setRelation(chatId, false);
  };
}
