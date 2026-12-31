import {
  arrowKeyStep,
  moveSubCanvasOperations,
  resizedSubCanvas,
  stepsOfSubCanvas,
} from "@t3tools/client-runtime/board/canvas";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { BoardSubCanvas, BoardSubCanvasId } from "@t3tools/contracts/board";
import { exportSubCanvas } from "@t3tools/shared/board";
import { T, useGT, useMessages } from "gt-react";
import {
  DownloadIcon,
  EllipsisIcon,
  GripVerticalIcon,
  MoveDiagonal2Icon,
  PaletteIcon,
  Trash2Icon,
} from "lucide-react";
import { memo, useRef, useState } from "react";

import { cn } from "../../lib/utils";
import { PROJECT_ICON_COLORS } from "../../projectIconColors";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { subCanvasColourClass } from "./boardColours";
import { subCanvasGesture, useBoardStore } from "./boardStore";
import { readShownBoard, useApplyBoard } from "./useBoard";
import { BOARD_CONTROL_PROPS, useBoardPointerDrag } from "./useBoardPointerDrag";
import { useRunBoard } from "./useBoardSteps";

// As T3 Code saves a theme to a file (apps/web/src/components/settings/ThemeSettings.tsx).
function downloadSubCanvasFile(filename: string, contents: string): void {
  const url = URL.createObjectURL(new Blob([contents], { type: "application/json" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  // Delay revocation so browsers can open the download stream.
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

const NO_COLOUR = "none";

/**
 * One Sub-canvas: a named, coloured group of steps (R3, R16). A step is part of it because that
 * is stored with the step, not because of where it is drawn. It is renamed, moved with its
 * steps, resized, coloured, run (R20), reused and exported (R14), and removed without its steps.
 */
export const BoardSubCanvasNode = memo(function BoardSubCanvasNode(props: {
  readonly environmentId: EnvironmentId;
  readonly subCanvas: BoardSubCanvas;
  readonly canEdit: boolean;
  /** Opens the dialog that adds a Box to this Sub-canvas. Keep its identity stable. */
  readonly onAddBox: (id: BoardSubCanvasId) => void;
  /** Opens the dialog that uses this Sub-canvas at another location. Keep its identity stable. */
  readonly onUseElsewhere: (id: BoardSubCanvasId) => void;
}) {
  const { environmentId, subCanvas, canEdit } = props;
  const gt = useGT();
  const m = useMessages();
  const gesture = useBoardStore((state) => subCanvasGesture(state.gesture, subCanvas.id));
  const apply = useApplyBoard(environmentId);
  const { runSubCanvas } = useRunBoard(environmentId);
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
        // R3: the steps that are part of the Sub-canvas go with it.
        stepIds: new Set(stepsOfSubCanvas(board, subCanvas.id).map((step) => step.id)),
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
          className="min-w-24 flex-1 rounded-md text-sm font-medium focus-within:bg-background/80"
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
          <div className="flex shrink-0 items-center gap-1" {...BOARD_CONTROL_PROPS}>
            <SharedTooltipTrigger
              label={gt`Add a Box inside this sub-canvas`}
              render={
                <Button size="xs" variant="outline" onClick={() => props.onAddBox(subCanvas.id)}>
                  <T>+ Box</T>
                </Button>
              }
            />
            <SharedTooltipTrigger
              label={gt`Start every Line in this sub-canvas from the beginning`}
              render={
                <Button size="xs" variant="outline" onClick={() => void runSubCanvas(subCanvas.id)}>
                  <T>Run</T>
                </Button>
              }
            />
            <SharedTooltipTrigger
              label={gt`Copy these steps and Lines to another location`}
              render={
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => props.onUseElsewhere(subCanvas.id)}
                >
                  <T>Use at another location</T>
                </Button>
              }
            />
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    aria-label={gt`More for this sub-canvas: colour, export, remove`}
                    size="icon-xs"
                    variant="ghost"
                  />
                }
              >
                <EllipsisIcon />
              </MenuTrigger>
              <MenuPopup align="end">
                <MenuSub>
                  <MenuSubTrigger>
                    <PaletteIcon />
                    <T>Colour</T>
                  </MenuSubTrigger>
                  <MenuSubPopup>
                    <MenuRadioGroup
                      aria-label={gt`Sub-canvas colour`}
                      value={subCanvas.colour ?? NO_COLOUR}
                      onValueChange={(value) => {
                        const option = PROJECT_ICON_COLORS.find(
                          (candidate) => candidate.value === value,
                        );
                        void apply([
                          {
                            type: "subCanvas.update",
                            id: subCanvas.id,
                            colour: option?.value ?? null,
                          },
                        ]);
                      }}
                    >
                      <MenuRadioItem value={NO_COLOUR}>
                        <T>No colour</T>
                      </MenuRadioItem>
                      {PROJECT_ICON_COLORS.map((option) => (
                        <MenuRadioItem key={option.value} value={option.value}>
                          <span
                            aria-hidden
                            className={cn("size-3 rounded-full", option.swatchClassName)}
                          />
                          {m(option.label)}
                        </MenuRadioItem>
                      ))}
                    </MenuRadioGroup>
                  </MenuSubPopup>
                </MenuSub>
                <MenuItem
                  onClick={() => {
                    const board = readShownBoard(environmentId);
                    const file = board === null ? null : exportSubCanvas(board, subCanvas.id);
                    if (file === null) return;
                    downloadSubCanvasFile(
                      `${subCanvas.name.trim() === "" ? "sub-canvas" : subCanvas.name.trim()}.sub-canvas.json`,
                      JSON.stringify(file, null, 2),
                    );
                  }}
                >
                  <DownloadIcon />
                  <T>Export</T>
                </MenuItem>
                <MenuSeparator />
                <MenuItem
                  variant="destructive"
                  onClick={() => void apply([{ type: "subCanvas.remove", id: subCanvas.id }])}
                >
                  <Trash2Icon />
                  <T>Remove. Its steps stay on the Board.</T>
                </MenuItem>
              </MenuPopup>
            </Menu>
          </div>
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
