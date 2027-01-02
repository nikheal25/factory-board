import {
  arrowKeyStep,
  lineIsForSubCanvas,
  moveStepOperations,
  stepArea,
  stepAt,
} from "@t3tools/client-runtime/board/canvas";
import { lineBetween, runCannotAsk, stepName } from "@t3tools/client-runtime/board/lines";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import {
  type BoardBox,
  BoardLineId,
  type BoardStep,
  type BoardStepId,
  type BoardSubCanvas,
  type BoardTrigger,
} from "@t3tools/contracts/board";
import {
  beginsFlow,
  type BoardRunTarget,
  boardStep,
  boxChatIsKept,
  isBoardBox,
  isBoardTrigger,
  namesTriggerValue,
  stepsRunReaches,
} from "@t3tools/shared/board";
import { useGT } from "gt-react";
import type { KeyboardEvent } from "react";

import { randomUUID } from "../../lib/utils";
import { readLocalApi } from "../../localApi";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { environmentServerConfigsAtom } from "../../state/server";
import { toastManager } from "../ui/toast";
import { readShownBoard, useApplyBoard } from "./useBoard";
import { useSetBoardRelation } from "./useBoardChats";
import { useBoardPointerDrag } from "./useBoardPointerDrag";

/**
 * Moves one Box or other step, with the pointer or the arrow keys. Where it is dropped decides
 * which Sub-canvas it is part of (owner's words, section 11), and the owner is told when that
 * changed, as the design does.
 */
export function useStepMove(
  environmentId: EnvironmentId,
  step: BoardBox | BoardStep,
  canEdit: boolean,
) {
  const gt = useGT();
  const apply = useApplyBoard(environmentId);
  // Reads the Board when the step moves: it may have been moved from another client meanwhile.
  // `dropped`: a drop with the pointer, which the design settles. A move with the keys is not.
  const moveBy = (dx: number, dy: number, dropped: boolean) => {
    const board = readShownBoard(environmentId);
    if (board === null) return;
    const operations = moveStepOperations(board, step.id, dx, dy, dropped);
    if (operations === null) {
      // R24: the design refuses a drop onto something else and puts the step back.
      toastManager.add({
        type: "info",
        title: gt`No room there`,
        description: gt`Drop it on free space, fully inside a sub-canvas or fully outside.`,
      });
      return;
    }
    void apply(operations);
    const joined = operations.flatMap((operation) =>
      "subCanvasId" in operation && operation.subCanvasId !== undefined
        ? [operation.subCanvasId]
        : [],
    )[0];
    if (joined === undefined) return;
    const subCanvas = board.subCanvases.find((candidate) => candidate.id === joined);
    toastManager.add({
      type: "info",
      title:
        subCanvas === undefined
          ? gt`No longer part of a sub-canvas`
          : subCanvas.name === ""
            ? gt`Now part of the sub-canvas`
            : gt`Now part of ${{ name: subCanvas.name }}`,
    });
  };
  const drag = useBoardPointerDrag(environmentId, {
    begin: () =>
      canEdit
        ? { kind: "move", stepIds: new Set([step.id]), subCanvasId: null, dx: 0, dy: 0 }
        : null,
    commit: (gesture) => moveBy(gesture.dx, gesture.dy, true),
  });
  return {
    drag,
    onMoveKey: (event: KeyboardEvent) => {
      const by = arrowKeyStep(event.key);
      if (by === null) return;
      event.preventDefault();
      moveBy(by.x, by.y, false);
    },
  };
}

/**
 * Returns the function that removes a Check, a Human approval, a Start or a Trigger, once the
 * owner said yes in T3 Code's own confirm box (../../confirmDialog.ts).
 */
export function useRemoveStep(environmentId: EnvironmentId) {
  const gt = useGT();
  const apply = useApplyBoard(environmentId);
  const question = (step: BoardStep) => {
    const name = stepName(step);
    switch (step.kind) {
      case "check":
        return name === "" ? gt`Remove this Check?` : gt`Remove the Check "${{ name }}"?`;
      case "humanApproval":
        return name === ""
          ? gt`Remove this Human approval?`
          : gt`Remove the Human approval "${{ name }}"?`;
      case "start":
        return gt`Remove this Start?`;
      case "trigger":
        return gt`Remove the Trigger "${{ name }}"?`;
    }
  };
  return async (id: BoardStepId) => {
    const step = readShownBoard(environmentId)?.steps.find((candidate) => candidate.id === id);
    const api = readLocalApi();
    if (step === undefined || !api) return;
    const confirmed = await settlePromise(() =>
      api.dialogs.confirm(question(step), { variant: "destructive" }),
    );
    if (confirmed._tag === "Failure" || !confirmed.value) return;
    await apply([{ type: "step.remove", id }]);
  };
}

/**
 * R10: returns the function that draws a Line from one step to another. It makes the Line the
 * design's way (a Check's first Line is its yes, the next its no) and says why when the Board
 * takes no such Line.
 */
export function useDrawLine(environmentId: EnvironmentId) {
  const gt = useGT();
  const apply = useApplyBoard(environmentId);
  return (from: BoardStepId, to: BoardStepId) => {
    const board = readShownBoard(environmentId);
    if (board === null || from === to) return;
    const line = lineBetween(board, from, to, BoardLineId.make(randomUUID()));
    if (line !== null) {
      void apply([{ type: "line.add", line }]);
      return;
    }
    const source = boardStep(board, from);
    const target = boardStep(board, to);
    if (source === undefined || target === undefined) return;
    if (board.lines.some((existing) => existing.from === from && existing.to === to)) return;
    toastManager.add({
      type: "info",
      title: gt`No Line was drawn`,
      description: isBoardTrigger(target)
        ? gt`A Trigger begins a flow, so no Line points to it.`
        : beginsFlow(target)
          ? gt`A Start begins a flow, so no Line points to it.`
          : gt`A Check has one Line for yes and one for no.`,
    });
  };
}

/**
 * Draws a Line by dragging from a step's handle: the drag ends on the step under the pointer.
 * Spread `handlers` on the handle, which must also carry `BOARD_CONTROL_PROPS`.
 */
export function useLineDrag(environmentId: EnvironmentId, from: BoardStepId, canEdit: boolean) {
  const gt = useGT();
  const drawLine = useDrawLine(environmentId);
  return useBoardPointerDrag(environmentId, {
    begin: () => {
      const board = canEdit ? readShownBoard(environmentId) : null;
      const step = board === null ? undefined : boardStep(board, from);
      if (step === undefined) return null;
      const area = stepArea(step);
      return {
        kind: "line",
        from,
        subCanvasId: null,
        start: { x: area.x + area.width, y: area.y + area.height / 2 },
        dx: 0,
        dy: 0,
      };
    },
    commit: (gesture) => {
      const board = readShownBoard(environmentId);
      if (board === null || gesture.kind !== "line") return;
      const dropped = { x: gesture.start.x + gesture.dx, y: gesture.start.y + gesture.dy };
      const end = stepAt(board, dropped);
      if (end !== null) {
        drawLine(from, end.id);
      } else if (lineIsForSubCanvas(board, from, dropped)) {
        toastManager.add({
          type: "info",
          title: gt`No Line was drawn`,
          description: gt`Drop it on a step of the sub-canvas.`,
        });
      }
    },
  });
}

/**
 * Returns what runs a Sub-canvas or one step (R20). R26: the owner is asked
 * first, in T3 Code's own confirm box (../../confirmDialog.ts), which tells him that the Boxes
 * start new chats. Each confirmed press is one run with its own id.
 */
export function useRunBoard(environmentId: EnvironmentId) {
  const gt = useGT();
  const apply = useApplyBoard(environmentId);
  const setRelation = useSetBoardRelation(environmentId);
  const run = async (target: BoardRunTarget, question: string) => {
    const board = readShownBoard(environmentId);
    const api = readLocalApi();
    if (board === null || !api) return;
    const reached = stepsRunReaches(board, target);
    // A Start and a Trigger do no work themselves.
    if (reached.every(beginsFlow)) {
      const from = target.type === "subCanvas.run" ? undefined : boardStep(board, target.id);
      toastManager.add({
        type: "info",
        title: gt`Nothing to start`,
        description:
          target.type === "subCanvas.run"
            ? gt`Add a Box that no Line points to.`
            : isBoardTrigger(from)
              ? gt`No Line leaves this Trigger.`
              : gt`No Line leaves this Start.`,
      });
      return;
    }
    // R12: a Human approval asks with T3 Code's workflows, which are a Labs setting of the server.
    const cannotAsk = runCannotAsk(
      reached,
      appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId)?.settings
        .workflowsEnabled === true,
    );
    // R41: nothing happened to start a run by hand, so it carries no event.
    const namesEvent = reached.some((step) => isBoardBox(step) && namesTriggerValue(step.prompt));
    const confirmed = await settlePromise(() =>
      api.dialogs.confirm(
        [
          question,
          gt`This starts new chats.`,
          ...(namesEvent ? [gt`No event is sent, so its values are empty.`] : []),
          ...(cannotAsk ? [gt`Human approval needs Workflows on, in Settings, Labs.`] : []),
        ].join("\n"),
      ),
    );
    if (confirmed._tag === "Failure" || !confirmed.value) return;
    // R33: a chat the run lets go of stays in a history, and so stays one of the Board's, in the
    // group it was started in. Only a chat that has no history to be in is left to T3 Code (R5).
    const letGo = reached.flatMap((step) => {
      if (!isBoardBox(step) || boxChatIsKept(board.runs, step)) return [];
      const chatId = step.threadId ?? step.startingThreadId;
      return chatId === undefined ? [] : [chatId];
    });
    const ran = await apply([{ ...target, runId: randomUUID() }]);
    if (ran?.[0] === true) for (const chatId of letGo) setRelation(chatId, false);
  };
  return {
    runSubCanvas: (subCanvas: Pick<BoardSubCanvas, "id" | "name">) =>
      run(
        { type: "subCanvas.run", id: subCanvas.id },
        subCanvas.name.trim() === ""
          ? gt`Run this sub-canvas?`
          : gt`Run "${{ name: subCanvas.name.trim() }}"?`,
      ),
    runStart: (id: BoardStepId) => run({ type: "step.run", id }, gt`Run from this Start?`),
    runTrigger: (trigger: Pick<BoardTrigger, "id" | "name">) =>
      run({ type: "step.run", id: trigger.id }, gt`Run from "${{ name: trigger.name }}"?`),
    runBox: (id: BoardStepId) => run({ type: "step.run", id }, gt`Run this Box again?`),
  };
}
