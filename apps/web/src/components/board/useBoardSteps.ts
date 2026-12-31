import {
  arrowKeyStep,
  moveStepOperations,
  stepArea,
  stepAt,
} from "@t3tools/client-runtime/board/canvas";
import { lineBetween } from "@t3tools/client-runtime/board/lines";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  type BoardBox,
  BoardLineId,
  type BoardStep,
  type BoardStepId,
  type BoardSubCanvasId,
} from "@t3tools/contracts/board";
import { boardStep, isBoardBox } from "@t3tools/shared/board";
import { useGT } from "gt-react";
import type { KeyboardEvent } from "react";

import { randomUUID } from "../../lib/utils";
import { toastManager } from "../ui/toast";
import { readShownBoard, useApplyBoard } from "./useBoard";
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
  const moveBy = (dx: number, dy: number) => {
    const board = readShownBoard(environmentId);
    if (board === null) return;
    const operations = moveStepOperations(board, step.id, dx, dy);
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
    commit: (gesture) => moveBy(gesture.dx, gesture.dy),
  });
  return {
    drag,
    onMoveKey: (event: KeyboardEvent) => {
      const by = arrowKeyStep(event.key);
      if (by === null) return;
      event.preventDefault();
      moveBy(by.x, by.y);
    },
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
      description:
        !isBoardBox(target) && target.kind === "start"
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
      const end = stepAt(board, {
        x: gesture.start.x + gesture.dx,
        y: gesture.start.y + gesture.dy,
      });
      if (end !== null) drawLine(from, end.id);
    },
  });
}

/**
 * Returns what runs a Sub-canvas or one step (R20). Each press is one run with its own id. The
 * owner is told when a Sub-canvas has no step to start from.
 */
export function useRunBoard(environmentId: EnvironmentId) {
  const gt = useGT();
  const apply = useApplyBoard(environmentId);
  return {
    runSubCanvas: async (id: BoardSubCanvasId) => {
      const applied = await apply([{ type: "subCanvas.run", id, runId: randomUUID() }]);
      if (applied === null || applied[0] === true) return;
      toastManager.add({
        type: "info",
        title: gt`Nothing to start`,
        description: gt`Run starts the steps that no Line points to. This sub-canvas has none.`,
      });
    },
    runStep: (id: BoardStepId) => void apply([{ type: "step.run", id, runId: randomUUID() }]),
  };
}
