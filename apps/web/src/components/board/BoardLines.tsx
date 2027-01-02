import { type BoardArea, stepArea } from "@t3tools/client-runtime/board/canvas";
import { flipLineOperations, lineRoute } from "@t3tools/client-runtime/board/lines";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { BoardBox, BoardLine, BoardStep } from "@t3tools/contracts/board";
import { beginsFlow, isBoardTrigger } from "@t3tools/shared/board";
import { useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { memo } from "react";

import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useStepLabel } from "./BoardStepHandle";
import { lineMoveGesture, useBoardStore } from "./boardStore";
import { readShownBoard, useApplyBoard } from "./useBoard";

const SVG_CLASS = "pointer-events-none absolute top-0 left-0 overflow-visible";

const movedBy = (area: BoardArea, dx: number, dy: number): BoardArea => ({
  ...area,
  x: area.x + dx,
  y: area.y + dy,
});

/**
 * One Line (R10): a curve with an arrowhead between two steps, dashed when it is a Line back. A
 * Check's Line shows its answer, which a click switches. A click on the Line, or keyboard focus,
 * shows the control that removes it. It follows a drag only while one of its own steps moves.
 */
export const BoardLineNode = memo(function BoardLineNode(props: {
  readonly environmentId: EnvironmentId;
  readonly line: BoardLine;
  readonly from: BoardBox | BoardStep;
  readonly to: BoardBox | BoardStep;
  /** Whether the Line closes a loop (`linesBack`). */
  readonly back: boolean;
  readonly canEdit: boolean;
}) {
  const { environmentId, line, from, to, back, canEdit } = props;
  const gt = useGT();
  const label = useStepLabel();
  const apply = useApplyBoard(environmentId);
  const move = useBoardStore((state) => lineMoveGesture(state.gesture, line.from, line.to));
  const selected = useBoardStore((state) => state.selectedLine === line.id);
  const selectLine = useBoardStore((state) => state.selectLine);
  const offset = (step: BoardBox | BoardStep) =>
    move !== null && move.stepIds.has(step.id)
      ? movedBy(stepArea(step), move.dx, move.dy)
      : stepArea(step);
  const route = lineRoute(offset(from), offset(to), back);
  const ends = { from: label(from), to: label(to) };
  // R39: a paused Trigger starts nothing by itself, so its Lines say so and are as faint as it is.
  const paused = isBoardTrigger(from) && from.paused;
  const description = paused
    ? gt`Line from ${{ from: ends.from }}, which is paused: it does not start ${{ to: ends.to }} by itself.`
    : beginsFlow(from)
      ? gt`Line from ${{ from: ends.from }}: it starts ${{ to: ends.to }}.`
      : back
        ? gt`Line back from ${{ from: ends.from }} to ${{ to: ends.to }}: the OUTPUT goes into that Box's same chat.`
        : gt`Line from ${{ from: ends.from }} to ${{ to: ends.to }}: it carries the OUTPUT.`;
  const faint = paused && !selected;

  return (
    <div className={cn(selected ? "text-primary" : "text-muted-foreground")}>
      <svg aria-hidden className={cn(SVG_CLASS, faint && "opacity-50")} height="1" width="1">
        <path
          d={route.path}
          fill="none"
          stroke="currentColor"
          strokeDasharray={back ? "6 5" : undefined}
          strokeWidth={selected ? 2.25 : 1.5}
        />
        <polygon fill="currentColor" points={route.arrow} />
        {/* A wide unseen stroke, so the thin Line is easy to click. */}
        <path
          className="cursor-pointer"
          d={route.path}
          data-board-item=""
          fill="none"
          stroke="transparent"
          strokeWidth={14}
          style={{ pointerEvents: "stroke" }}
          onClick={() => selectLine(selected ? null : line.id)}
        >
          <title>{description}</title>
        </path>
      </svg>
      {/* Only its buttons take the pointer, so a short Line under it can still be clicked. */}
      <div
        className="pointer-events-none absolute flex -translate-x-1/2 -translate-y-1/2 items-center gap-1"
        data-board-item=""
        style={{ left: route.middle.x, top: route.middle.y }}
      >
        {line.branch === undefined ? null : (
          // The outline button is see-through in the dark theme, so the Line would show in its words.
          <span className="pointer-events-auto flex rounded-full bg-background">
            <Button
              aria-label={
                line.branch === "yes"
                  ? gt`Line for yes. Switch to no.`
                  : gt`Line for no. Switch to yes.`
              }
              disabled={!canEdit}
              size="xs-pill"
              variant="outline"
              onClick={() => {
                const board = readShownBoard(environmentId);
                if (board !== null) void apply(flipLineOperations(board, line.id));
              }}
            >
              {line.branch === "yes" ? gt`yes` : gt`no`}
            </Button>
          </span>
        )}
        {canEdit ? (
          <span
            className={cn(
              "focus-within:opacity-100",
              selected
                ? "pointer-events-auto opacity-100"
                : "opacity-0 focus-within:pointer-events-auto",
            )}
          >
            <SharedTooltipTrigger
              label={gt`Remove Line`}
              render={
                <Button
                  aria-label={gt`Remove Line. ${{ description }}`}
                  size="icon-xs-pill"
                  variant="destructive-outline"
                  onClick={() => {
                    selectLine(null);
                    void apply([{ type: "line.remove", id: line.id }]);
                  }}
                >
                  <XIcon />
                </Button>
              }
            />
          </span>
        ) : null}
      </div>
    </div>
  );
});

/** The Line the owner is drawing right now, from a step's handle to the pointer. */
export function BoardLineBeingDrawn() {
  const gesture = useBoardStore((state) => (state.gesture?.kind === "line" ? state.gesture : null));
  if (gesture === null) return null;
  const { start } = gesture;
  return (
    <svg aria-hidden className={cn(SVG_CLASS, "text-primary")} height="1" width="1">
      <path
        d={`M${start.x} ${start.y}L${start.x + gesture.dx} ${start.y + gesture.dy}`}
        fill="none"
        stroke="currentColor"
        strokeDasharray="5 4"
        strokeWidth={2}
      />
    </svg>
  );
}
