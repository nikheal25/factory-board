import {
  arrowKeyStep,
  moveSubCanvasOperations,
  resizedSubCanvas,
  stepsOfSubCanvas,
  subCanvasCovers,
  subCanvasMinSize,
} from "@t3tools/client-runtime/board/canvas";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { BoardSubCanvas, BoardSubCanvasId } from "@t3tools/contracts/board";
import { exportSubCanvas } from "@t3tools/shared/board";
import { T, useGT, useMessages } from "gt-react";
import {
  CopyIcon,
  EllipsisIcon,
  GripVerticalIcon,
  MoveDiagonal2Icon,
  PaletteIcon,
  Trash2Icon,
  UploadIcon,
} from "lucide-react";
import { memo, useRef, useState } from "react";

import { cn } from "../../lib/utils";
import { PROJECT_ICON_COLORS } from "../../projectIconColors";
import { textDirection } from "../../textDirection";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { subCanvasColourClass } from "./boardColours";
import { BoardId } from "./BoardId";
import { subCanvasGesture, useBoardStore } from "./boardStore";
import { BoardSubCanvasHistory } from "./BoardSubCanvasHistory";
import { BoardSubCanvasLocation } from "./BoardSubCanvasLocation";
import { BoardSubCanvasProject } from "./BoardSubCanvasProject";
import { readShownBoard, useApplyBoard } from "./useBoard";
import { useRemoveSubCanvas } from "./useBoardChats";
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

// R16: the colours to pick from, drawn as T3 Code draws them where a project icon gets its colour
// (../settings/ProjectIconPickerDialog.tsx). One click sets the colour, as in the design.
function SubCanvasColours(props: {
  readonly colour: BoardSubCanvas["colour"];
  readonly onPick: (colour: BoardSubCanvas["colour"]) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <div className="flex max-w-56 flex-wrap items-center" role="group">
      {PROJECT_ICON_COLORS.map((option) => (
        <button
          key={option.value}
          aria-label={m(option.label)}
          aria-pressed={props.colour === option.value}
          className="flex size-6 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          type="button"
          onClick={() => props.onPick(option.value)}
        >
          <span
            className={cn(
              "size-3.5 rounded-full",
              option.swatchClassName,
              props.colour === option.value &&
                "ring-2 ring-foreground/80 ring-offset-2 ring-offset-popover",
            )}
          />
        </button>
      ))}
      <div className="ms-1">
        <Button
          aria-pressed={props.colour === null}
          size="xs"
          variant={props.colour === null ? "secondary" : "ghost"}
          onClick={() => props.onPick(null)}
        >
          {gt`No colour`}
        </Button>
      </div>
    </div>
  );
}

/**
 * One Sub-canvas: a named, coloured group of steps (R3, R16). A step is part of it because that
 * is stored with the step, not because of where it is drawn. It is renamed, moved with its
 * steps, resized, coloured, run (R20), reused and exported (R14), and removed with its steps.
 */
export const BoardSubCanvasNode = memo(function BoardSubCanvasNode(props: {
  readonly environmentId: EnvironmentId;
  readonly subCanvas: BoardSubCanvas;
  readonly canEdit: boolean;
  /** Opens the panel to write a Box of this Sub-canvas. Keep its identity stable. */
  readonly onAddBox: (id: BoardSubCanvasId) => void;
  /** Places a copy of this Sub-canvas to use at another location. Keep its identity stable. */
  readonly onUseElsewhere: (id: BoardSubCanvasId) => void;
}) {
  const { environmentId, subCanvas, canEdit } = props;
  const gt = useGT();
  const gesture = useBoardStore((state) => subCanvasGesture(state.gesture, subCanvas.id));
  const apply = useApplyBoard(environmentId);
  const { runSubCanvas } = useRunBoard(environmentId);
  const removeSubCanvas = useRemoveSubCanvas(environmentId);
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const nameCancelled = useRef(false);

  // R24: the design refuses a drop or a resize with the pointer that would cover something, and
  // puts it back. A move with the keys is not refused, so a Sub-canvas can be walked past things.
  const moveBy = (dx: number, dy: number, dropped: boolean) => {
    const board = readShownBoard(environmentId);
    const current = board?.subCanvases.find((candidate) => candidate.id === subCanvas.id);
    if (board === null || current === undefined) return;
    const moved = { ...current, x: current.x + dx, y: current.y + dy };
    if (dropped && subCanvasCovers(board, current.id, moved)) {
      toastManager.add({
        type: "info",
        title: gt`No room there`,
        description: gt`It would cover something else.`,
      });
      return;
    }
    void apply(moveSubCanvasOperations(board, current.id, dx, dy));
  };
  const resizeBy = (dx: number, dy: number, dropped: boolean) => {
    const board = readShownBoard(environmentId);
    const current = board?.subCanvases.find((candidate) => candidate.id === subCanvas.id);
    if (board === null || current === undefined) return;
    const size = resizedSubCanvas(current, dx, dy, subCanvasMinSize(board, current.id));
    if (dropped && subCanvasCovers(board, current.id, { ...current, ...size })) {
      toastManager.add({
        type: "info",
        title: gt`No room to grow there`,
        description: gt`It would cover something else.`,
      });
      return;
    }
    void apply([{ type: "subCanvas.update", id: current.id, ...size }]);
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
    commit: (dropped) => moveBy(dropped.dx, dropped.dy, true),
  });
  const resizeDrag = useBoardPointerDrag(environmentId, {
    begin: () => {
      const board = canEdit ? readShownBoard(environmentId) : null;
      if (board === null) return null;
      const min = subCanvasMinSize(board, subCanvas.id);
      return { kind: "resize", subCanvasId: subCanvas.id, min, dx: 0, dy: 0 };
    },
    commit: (dropped) => resizeBy(dropped.dx, dropped.dy, true),
  });

  const colourOption = PROJECT_ICON_COLORS.find((option) => option.value === subCanvas.colour);
  const size =
    gesture?.kind === "resize"
      ? resizedSubCanvas(subCanvas, gesture.dx, gesture.dy, gesture.min)
      : subCanvas;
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
                  moveBy(step.x, step.y, false);
                }}
              >
                <GripVerticalIcon />
              </Button>
            }
          />
        ) : null}
        <SharedTooltipTrigger
          disabled={name === "" || nameDraft !== null}
          label={<span dir={textDirection(name)}>{name}</span>}
          render={
            <div
              className="min-w-18 flex-1 rounded-md text-sm font-medium focus-within:bg-background/80 [&_input]:text-ellipsis"
              {...BOARD_CONTROL_PROPS}
            />
          }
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
        </SharedTooltipTrigger>
        {/* R48: room for a short id whole. The name gives way first, then a long id, then the project. */}
        <div className="flex min-w-24 shrink-[99]">
          <BoardId id={subCanvas.id} what="subCanvas" />
        </div>
        {/* R32: T3 Code's own project dropdown. A connection that cannot change the Board reads
            the project as a label. */}
        {canEdit ? (
          <BoardSubCanvasProject environmentId={environmentId} subCanvasId={subCanvas.id} />
        ) : (
          <BoardSubCanvasLocation environmentId={environmentId} subCanvasId={subCanvas.id} />
        )}
        <BoardSubCanvasHistory environmentId={environmentId} subCanvasId={subCanvas.id} />
        {canEdit ? (
          <div className="flex shrink-0 items-center gap-1" {...BOARD_CONTROL_PROPS}>
            <SharedTooltipTrigger
              label={gt`Add a Box inside this sub-canvas`}
              render={
                <Button
                  data-board-add-box={subCanvas.id}
                  size="xs"
                  variant="outline"
                  onClick={() => props.onAddBox(subCanvas.id)}
                >
                  <T>+ Box</T>
                </Button>
              }
            />
            <SharedTooltipTrigger
              label={gt`Run this sub-canvas from the beginning, in new chats`}
              render={
                <Button size="xs" variant="outline" onClick={() => void runSubCanvas(subCanvas)}>
                  <T>Run</T>
                </Button>
              }
            />
            <Popover>
              <SharedTooltipTrigger
                label={gt`Colour`}
                render={
                  <PopoverTrigger
                    render={
                      <Button aria-label={gt`Sub-canvas colour`} size="icon-xs" variant="ghost" />
                    }
                  >
                    {colourOption === undefined ? (
                      <PaletteIcon />
                    ) : (
                      <span
                        aria-hidden
                        className={cn("size-3.5 rounded-full", colourOption.swatchClassName)}
                      />
                    )}
                  </PopoverTrigger>
                }
              />
              <PopoverPopup align="end" aria-label={gt`Sub-canvas colour`} padding="compact">
                <SubCanvasColours
                  colour={subCanvas.colour}
                  onPick={(colour) =>
                    void apply([{ type: "subCanvas.update", id: subCanvas.id, colour }])
                  }
                />
              </PopoverPopup>
            </Popover>
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    aria-label={gt`More for this sub-canvas: use at another location, export, remove`}
                    size="icon-xs"
                    variant="ghost"
                  />
                }
              >
                <EllipsisIcon />
              </MenuTrigger>
              <MenuPopup align="end">
                <MenuItem onClick={() => props.onUseElsewhere(subCanvas.id)}>
                  <CopyIcon />
                  <T>Use at another location</T>
                </MenuItem>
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
                  {/* As T3 Code draws exporting a file (../settings/ThemeSettings.tsx). */}
                  <UploadIcon />
                  <T>Export</T>
                </MenuItem>
                <MenuSeparator />
                <MenuItem variant="destructive" onClick={() => void removeSubCanvas(subCanvas)}>
                  <Trash2Icon />
                  <T>Remove</T>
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
                  resizeBy(step.x, step.y, false);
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
