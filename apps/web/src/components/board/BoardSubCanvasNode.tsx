import {
  arrowKeyStep,
  moveSubCanvasOperations,
  resizedSubCanvas,
  subCanvasOfBox,
} from "@t3tools/client-runtime/board/canvas";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { BoardSubCanvas } from "@t3tools/contracts/board";
import { T, useGT, useMessages } from "gt-react";
import { GripVerticalIcon, MoveDiagonal2Icon, PaletteIcon, Trash2Icon } from "lucide-react";
import { memo, useRef, useState } from "react";

import { cn } from "../../lib/utils";
import { PROJECT_ICON_COLORS } from "../../projectIconColors";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { subCanvasColourClass } from "./boardColours";
import { subCanvasGesture, useBoardStore } from "./boardStore";
import { readShownBoard, useApplyBoard } from "./useBoard";
import { BOARD_CONTROL_PROPS, useBoardPointerDrag } from "./useBoardPointerDrag";

/**
 * One Sub-canvas on the Board: a named, coloured area that groups the Boxes drawn in it (R3, R16).
 * It can be renamed, moved with its Boxes, resized, coloured and removed. Removing it leaves its
 * Boxes on the Board, as removing an Excalidraw frame leaves what was in it.
 *
 * It is memoised and reads only its own Sub-canvas, so a change elsewhere does not redraw it.
 */
export const BoardSubCanvasNode = memo(function BoardSubCanvasNode(props: {
  readonly environmentId: EnvironmentId;
  readonly subCanvas: BoardSubCanvas;
  readonly canEdit: boolean;
}) {
  const { environmentId, subCanvas, canEdit } = props;
  const gt = useGT();
  const m = useMessages();
  const gesture = useBoardStore((state) => subCanvasGesture(state.gesture, subCanvas.id));
  const apply = useApplyBoard(environmentId);
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const nameCancelled = useRef(false);

  const moveBy = (dx: number, dy: number) => {
    const board = readShownBoard(environmentId);
    if (board !== null) void apply(moveSubCanvasOperations(board, subCanvas.id, dx, dy));
  };
  const resizeBy = (dx: number, dy: number) => {
    const current = readShownBoard(environmentId)?.subCanvases.find(
      (candidate) => candidate.id === subCanvas.id,
    );
    if (current === undefined) return;
    void apply([
      { type: "subCanvas.update", id: current.id, ...resizedSubCanvas(current, dx, dy) },
    ]);
  };

  const moveDrag = useBoardPointerDrag(environmentId, {
    begin: () => {
      const board = canEdit ? readShownBoard(environmentId) : null;
      if (board === null) return null;
      return {
        kind: "move",
        subCanvasId: subCanvas.id,
        // R3: the Boxes in the Sub-canvas go with it.
        boxIds: new Set(
          board.boxes
            .filter((box) => subCanvasOfBox(board.subCanvases, box)?.id === subCanvas.id)
            .map((box) => box.id),
        ),
        dx: 0,
        dy: 0,
      };
    },
    commit: (dropped) => moveBy(dropped.dx, dropped.dy),
  });
  const resizeDrag = useBoardPointerDrag(environmentId, {
    begin: () => (canEdit ? { kind: "resize", subCanvasId: subCanvas.id, dx: 0, dy: 0 } : null),
    commit: (dropped) => resizeBy(dropped.dx, dropped.dy),
  });

  const size =
    gesture?.kind === "resize" ? resizedSubCanvas(subCanvas, gesture.dx, gesture.dy) : subCanvas;
  const name = nameDraft ?? subCanvas.name;
  const commitName = () => {
    const cancelled = nameCancelled.current;
    nameCancelled.current = false;
    setNameDraft(null);
    if (!cancelled && nameDraft !== null && nameDraft !== subCanvas.name) {
      void apply([{ type: "subCanvas.update", id: subCanvas.id, name: nameDraft }]);
    }
  };

  return (
    <section
      aria-label={
        subCanvas.name === "" ? gt`Sub-canvas` : gt`Sub-canvas: ${{ name: subCanvas.name }}`
      }
      className={cn(
        "absolute rounded-xl border-2 border-dashed",
        subCanvasColourClass(subCanvas.colour),
      )}
      style={{
        left: subCanvas.x + (gesture?.kind === "move" ? gesture.dx : 0),
        top: subCanvas.y + (gesture?.kind === "move" ? gesture.dy : 0),
        width: size.width,
        height: size.height,
      }}
    >
      <header
        className={cn(
          "flex h-9 touch-none items-center gap-1 px-1.5 select-none",
          canEdit && "cursor-grab",
          gesture?.kind === "move" && "cursor-grabbing",
        )}
        data-board-item=""
        {...moveDrag.handlers}
      >
        {canEdit ? (
          <SharedTooltipTrigger
            label={gt`Move with the arrow keys`}
            render={
              <Button
                aria-label={gt`Move sub-canvas`}
                size="icon-xs"
                variant="ghost-muted"
                onKeyDown={(event) => {
                  const step = arrowKeyStep(event.key);
                  if (step === null) return;
                  event.preventDefault();
                  moveBy(step.x, step.y);
                }}
              >
                <GripVerticalIcon />
              </Button>
            }
          />
        ) : null}
        <div
          className="min-w-0 flex-1 rounded-md text-sm font-medium focus-within:bg-background/80"
          {...BOARD_CONTROL_PROPS}
        >
          <Input
            unstyled
            aria-label={gt`Sub-canvas name`}
            placeholder={gt`Name this sub-canvas`}
            readOnly={!canEdit}
            size="sm"
            value={name}
            onBlur={commitName}
            onChange={(event) => setNameDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") nameCancelled.current = true;
              if (event.key === "Enter" || event.key === "Escape") event.currentTarget.blur();
            }}
          />
        </div>
        {canEdit ? (
          <>
            <Popover>
              <SharedTooltipTrigger
                label={gt`Colour`}
                render={
                  <PopoverTrigger
                    render={
                      <Button
                        {...BOARD_CONTROL_PROPS}
                        aria-label={gt`Sub-canvas colour`}
                        size="icon-xs"
                        variant="ghost"
                      />
                    }
                  >
                    <PaletteIcon />
                  </PopoverTrigger>
                }
              />
              <PopoverPopup align="end" padding="compact" width="sm">
                <div
                  aria-label={gt`Sub-canvas colour`}
                  className="flex flex-wrap items-center"
                  role="group"
                >
                  {PROJECT_ICON_COLORS.map((option) => (
                    <button
                      key={option.value}
                      aria-label={m(option.label)}
                      aria-pressed={subCanvas.colour === option.value}
                      className="flex size-6 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                      type="button"
                      onClick={() =>
                        void apply([
                          { type: "subCanvas.update", id: subCanvas.id, colour: option.value },
                        ])
                      }
                    >
                      <span
                        className={cn(
                          "size-3.5 rounded-full",
                          option.swatchClassName,
                          subCanvas.colour === option.value &&
                            "ring-2 ring-foreground/80 ring-offset-2 ring-offset-popover",
                        )}
                      />
                    </button>
                  ))}
                </div>
                <div className="mt-2">
                  <Button
                    disabled={subCanvas.colour === null}
                    size="xs"
                    variant="outline"
                    onClick={() =>
                      void apply([{ type: "subCanvas.update", id: subCanvas.id, colour: null }])
                    }
                  >
                    <T>No colour</T>
                  </Button>
                </div>
              </PopoverPopup>
            </Popover>
            <SharedTooltipTrigger
              label={gt`Remove. Its Boxes stay on the Board.`}
              render={
                <Button
                  {...BOARD_CONTROL_PROPS}
                  aria-label={gt`Remove sub-canvas`}
                  size="icon-xs"
                  variant="ghost-destructive"
                  onClick={() => void apply([{ type: "subCanvas.remove", id: subCanvas.id }])}
                >
                  <Trash2Icon />
                </Button>
              }
            />
          </>
        ) : null}
      </header>
      {canEdit ? (
        <div
          className="absolute right-0 bottom-0 touch-none"
          data-board-item=""
          {...resizeDrag.handlers}
        >
          <SharedTooltipTrigger
            label={gt`Resize with the arrow keys`}
            render={
              <Button
                aria-label={gt`Resize sub-canvas`}
                className="cursor-nwse-resize"
                size="icon-xs"
                variant="ghost-muted"
                onKeyDown={(event) => {
                  const step = arrowKeyStep(event.key);
                  if (step === null) return;
                  event.preventDefault();
                  resizeBy(step.x, step.y);
                }}
              >
                <MoveDiagonal2Icon />
              </Button>
            }
          />
        </div>
      ) : null}
    </section>
  );
});
