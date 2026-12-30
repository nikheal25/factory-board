import {
  arrowKeyStep,
  BOARD_ZOOM_STEP,
  type BoardPoint,
  BOARD_BOX_SIZE,
  boxPositionCentredOn,
  freeArea,
  freePosition,
  INITIAL_BOARD_VIEWPORT,
  NEW_SUB_CANVAS_SIZE,
  panToShow,
  panViewport,
  screenToBoard,
  wheelViewport,
  zoomViewport,
} from "@t3tools/client-runtime/board/canvas";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { type Board, type BoardBoxId, BoardSubCanvasId } from "@t3tools/contracts/board";
import { T, useGT } from "gt-react";
import {
  FrameIcon,
  MessageSquarePlusIcon,
  MinusIcon,
  PlusIcon,
  SquarePlusIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { randomUUID } from "../../lib/utils";
import { threadContextDropTargetProps, useThreadContextDrop } from "../chat/threadContextDrag";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { BoardAddChatDialog } from "./BoardAddChatDialog";
import { BoardBoxDialog, type BoardBoxDialogRequest } from "./BoardBoxDialog";
import { BoardBoxNode } from "./BoardBoxNode";
import { selectBoardViewport, useBoardStore } from "./boardStore";
import { BoardSubCanvasNode } from "./BoardSubCanvasNode";
import { readShownBoard, useApplyBoard } from "./useBoard";
import { useAddChatsToBoard } from "./useBoardChats";

// The dot grid repeats at this many Board units at 100% zoom.
const GRID_UNITS = 24;

// The view is read here and nowhere above, so panning and zooming redraw this element and the
// grid only: the Sub-canvases and Boxes are its unchanged children.
function BoardLayer(props: {
  readonly environmentId: EnvironmentId;
  readonly children: ReactNode;
}) {
  const viewport = useBoardStore(selectBoardViewport(props.environmentId));
  return (
    <div
      className="absolute top-0 left-0 origin-top-left"
      style={{
        transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})`,
      }}
    >
      {props.children}
    </div>
  );
}

function BoardGrid({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const viewport = useBoardStore(selectBoardViewport(environmentId));
  // Zoom has no end (R22), so the grid steps to a coarser or finer one every fourfold change
  // and its dots stay a readable distance apart.
  const octave = 4 ** Math.floor(Math.log(viewport.zoom) / Math.log(4));
  const size = (GRID_UNITS * viewport.zoom) / octave;
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 text-border"
      style={{
        backgroundImage: "radial-gradient(currentColor 1px, transparent 1px)",
        backgroundSize: `${size}px ${size}px`,
        backgroundPosition: `${viewport.x}px ${viewport.y}px`,
      }}
    />
  );
}

function BoardZoomControls(props: {
  readonly environmentId: EnvironmentId;
  readonly onZoom: (factor: number | null) => void;
}) {
  const gt = useGT();
  const zoom = useBoardStore((state) => selectBoardViewport(props.environmentId)(state).zoom);
  const percent = Math.round(zoom * 100);
  return (
    <div className="flex items-center gap-0.5">
      <SharedTooltipTrigger
        label={gt`Zoom out`}
        render={
          <Button
            aria-label={gt`Zoom out`}
            size="icon-sm"
            variant="ghost"
            onClick={() => props.onZoom(1 / BOARD_ZOOM_STEP)}
          >
            <MinusIcon />
          </Button>
        }
      />
      <SharedTooltipTrigger
        label={gt`Reset zoom`}
        render={
          <Button
            aria-label={gt`Zoom ${{ percent }}%. Reset zoom.`}
            size="sm"
            variant="ghost"
            onClick={() => props.onZoom(null)}
          >
            <span className="tabular-nums">{gt`${{ percent }}%`}</span>
          </Button>
        }
      />
      <SharedTooltipTrigger
        label={gt`Zoom in`}
        render={
          <Button
            aria-label={gt`Zoom in`}
            size="icon-sm"
            variant="ghost"
            onClick={() => props.onZoom(BOARD_ZOOM_STEP)}
          >
            <PlusIcon />
          </Button>
        }
      />
    </div>
  );
}

/**
 * The Board's canvas (R2): a surface that pans and zooms like an Excalidraw canvas, and a drop
 * target for chats dragged from the left-hand list (R15, chat/threadContextDrag.ts). Pass the
 * Board from `useShownBoard`: each Sub-canvas and Box redraws only when its own entry changes.
 */
export function BoardCanvas(props: {
  readonly environmentId: EnvironmentId;
  readonly board: Board;
  readonly canEdit: boolean;
}) {
  const { environmentId, board, canEdit } = props;
  const gt = useGT();
  const surfaceRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const focusByKeyboard = useRef(false);
  const lastPointer = useRef<{ readonly x: number; readonly y: number } | null>(null);
  const pan = useRef<{ readonly pointerId: number; x: number; y: number } | null>(null);
  const [boxDialog, setBoxDialog] = useState<BoardBoxDialogRequest | null>(null);
  const [addingChat, setAddingChat] = useState(false);
  const setViewport = useBoardStore((state) => state.setViewport);
  const apply = useApplyBoard(environmentId);
  const addChats = useAddChatsToBoard(environmentId);

  /** The surface's middle as a screen point of the surface. */
  const surfaceCentre = (): BoardPoint => {
    const rect = surfaceRef.current?.getBoundingClientRect();
    return rect === undefined ? { x: 0, y: 0 } : { x: rect.width / 2, y: rect.height / 2 };
  };
  /** The Board point in the middle of what the owner is looking at; new things are added there. */
  const viewCentre = (): BoardPoint =>
    screenToBoard(selectBoardViewport(environmentId)(useBoardStore.getState()), surfaceCentre());
  const zoomBy = (factor: number | null) =>
    setViewport(environmentId, (viewport) =>
      factor === null
        ? INITIAL_BOARD_VIEWPORT
        : zoomViewport(viewport, surfaceCentre(), viewport.zoom * factor),
    );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- React's wheel listener is passive, and the Board must stop the browser from zooming or scrolling the page under it
  useEffect(() => {
    const surface = surfaceRef.current;
    if (surface === null) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = surface.getBoundingClientRect();
      setViewport(environmentId, (viewport) =>
        wheelViewport(viewport, {
          deltaX: event.deltaX,
          deltaY: event.deltaY,
          deltaMode: event.deltaMode,
          zoomKey: event.ctrlKey || event.metaKey,
          shiftKey: event.shiftKey,
          point: { x: event.clientX - rect.left, y: event.clientY - rect.top },
        }),
      );
    };
    surface.addEventListener("wheel", onWheel, { passive: false });
    return () => surface.removeEventListener("wheel", onWheel);
  }, [environmentId, setViewport]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- T3 Code's thread drop event carries no position and a focus event does not say what moved it, so the Board keeps the pointer's last place and the last kind of input
  useEffect(() => {
    const remember = (event: PointerEvent) => {
      lastPointer.current = { x: event.clientX, y: event.clientY };
    };
    // Whether focus that moves next was moved with the keyboard: only that focus pans the Board.
    const pressed = () => {
      focusByKeyboard.current = false;
    };
    const typed = () => {
      focusByKeyboard.current = true;
    };
    // Capture phase: the list's drag listens on the document and sends the drop from there.
    window.addEventListener("pointermove", remember, true);
    window.addEventListener("pointerup", remember, true);
    window.addEventListener("pointerdown", pressed, true);
    window.addEventListener("keydown", typed, true);
    // A key pressed to leave the window is not a move of focus inside the Board.
    window.addEventListener("blur", pressed);
    return () => {
      window.removeEventListener("pointermove", remember, true);
      window.removeEventListener("pointerup", remember, true);
      window.removeEventListener("pointerdown", pressed, true);
      window.removeEventListener("keydown", typed, true);
      window.removeEventListener("blur", pressed);
    };
  }, []);

  useThreadContextDrop(surfaceRef, environmentId, "board", (refs) => {
    if (!canEdit) return;
    const here = refs.filter((ref) => ref.environmentId === environmentId);
    if (here.length < refs.length) {
      toastManager.add({
        type: "info",
        title: gt`Not added to the Board`,
        description: gt`A chat can only be on the Board of the environment it runs on.`,
      });
    }
    const rect = surfaceRef.current?.getBoundingClientRect();
    const pointer = lastPointer.current;
    const inside =
      rect !== undefined &&
      pointer !== null &&
      pointer.x >= rect.left &&
      pointer.x <= rect.right &&
      pointer.y >= rect.top &&
      pointer.y <= rect.bottom;
    // R15: the Box appears where the chat was dropped, in a Sub-canvas if it was dropped on one.
    const at = inside
      ? screenToBoard(selectBoardViewport(environmentId)(useBoardStore.getState()), {
          x: pointer.x - rect.left,
          y: pointer.y - rect.top,
        })
      : viewCentre();
    void addChats(
      here.map((ref) => ref.threadId),
      boxPositionCentredOn(at),
    );
  });

  const editBox = (id: BoardBoxId) => {
    const box = readShownBoard(environmentId)?.boxes.find((candidate) => candidate.id === id);
    if (box !== undefined) setBoxDialog({ mode: "edit", box });
  };
  /** Where a Box added from the toolbar goes: the middle of the view, clear of the Box before it. */
  const newBoxPosition = (): BoardPoint =>
    freePosition(boxPositionCentredOn(viewCentre()), readShownBoard(environmentId)?.boxes ?? []);
  const addSubCanvas = () => {
    const centre = viewCentre();
    const wanted = {
      x: centre.x - NEW_SUB_CANVAS_SIZE.width / 2,
      y: centre.y - NEW_SUB_CANVAS_SIZE.height / 2,
      ...NEW_SUB_CANVAS_SIZE,
    };
    const shown = readShownBoard(environmentId);
    const position = freeArea(wanted, [
      ...(shown?.subCanvases ?? []),
      ...(shown?.boxes ?? []).map((box) => ({ x: box.x, y: box.y, ...BOARD_BOX_SIZE })),
    ]);
    // The view follows the new Sub-canvas when it had to go beside what was in the middle.
    setViewport(environmentId, (viewport) =>
      panViewport(viewport, (wanted.x - position.x) * viewport.zoom, 0),
    );
    void apply([
      {
        type: "subCanvas.add",
        subCanvas: {
          id: BoardSubCanvasId.make(randomUUID()),
          name: "",
          ...position,
          ...NEW_SUB_CANVAS_SIZE,
          colour: null,
        },
      },
    ]);
  };

  return (
    <div className="relative flex min-h-0 flex-1">
      <div
        ref={toolbarRef}
        aria-label={gt`Board tools`}
        className="absolute top-3 left-3 z-20 flex items-center gap-1 rounded-lg border border-border bg-popover p-1 shadow-sm"
        role="toolbar"
      >
        {canEdit ? (
          <>
            <Button size="sm" variant="ghost" onClick={addSubCanvas}>
              <FrameIcon />
              <T>Sub-canvas</T>
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setBoxDialog({ mode: "add", at: newBoxPosition() })}
            >
              <SquarePlusIcon />
              <T>Box</T>
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setAddingChat(true)}>
              <MessageSquarePlusIcon />
              <T>Chat</T>
            </Button>
            <span aria-hidden className="mx-1 h-5 w-px bg-border" />
          </>
        ) : null}
        <BoardZoomControls environmentId={environmentId} onZoom={zoomBy} />
      </div>
      <div
        ref={surfaceRef}
        aria-label={gt`Board. Arrow keys pan, plus and minus zoom, zero resets the zoom.`}
        className="absolute inset-0 cursor-grab touch-none overflow-clip outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:cursor-grabbing data-[thread-context-over]:ring-2 data-[thread-context-over]:ring-primary/60 data-[thread-context-over]:ring-inset"
        role="application"
        tabIndex={0}
        {...threadContextDropTargetProps()}
        onFocus={(event) => {
          // The Board does not scroll, so keyboard focus on something out of view pans to it.
          const item = event.target;
          if (item === event.currentTarget || !event.currentTarget.contains(item)) return;
          if (!focusByKeyboard.current) return;
          const surface = event.currentTarget.getBoundingClientRect();
          // The tools lie over the Board's top edge, so what is under them is not in view.
          const top = toolbarRef.current?.getBoundingClientRect().bottom ?? surface.top;
          const shift = panToShow(
            { x: surface.x, y: top, width: surface.width, height: surface.bottom - top },
            item.getBoundingClientRect(),
          );
          if (shift.x !== 0 || shift.y !== 0) {
            setViewport(environmentId, (viewport) => panViewport(viewport, shift.x, shift.y));
          }
        }}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget || event.ctrlKey || event.metaKey) return;
          const step = arrowKeyStep(event.key);
          if (step !== null) {
            event.preventDefault();
            // The view moves the way the arrow points, so the Board slides the other way.
            setViewport(environmentId, (viewport) => panViewport(viewport, -step.x, -step.y));
          } else if (event.key === "+" || event.key === "=") {
            event.preventDefault();
            zoomBy(BOARD_ZOOM_STEP);
          } else if (event.key === "-" || event.key === "_") {
            event.preventDefault();
            zoomBy(1 / BOARD_ZOOM_STEP);
          } else if (event.key === "0") {
            event.preventDefault();
            zoomBy(null);
          }
        }}
        onPointerCancel={() => {
          pan.current = null;
        }}
        onPointerDown={(event) => {
          // React also sends presses inside a popup here, because the popup is opened by
          // something on the Board. Only a press on the surface itself pans.
          if (!(event.target instanceof Element) || !event.currentTarget.contains(event.target)) {
            return;
          }
          // The main button pans from empty Board; the middle button pans from anywhere.
          const onItem = event.target.closest("[data-board-item]") !== null;
          if (event.button !== 1 && (event.button !== 0 || onItem)) return;
          pan.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const current = pan.current;
          if (current === null || current.pointerId !== event.pointerId) return;
          const dx = event.clientX - current.x;
          const dy = event.clientY - current.y;
          current.x = event.clientX;
          current.y = event.clientY;
          setViewport(environmentId, (viewport) => panViewport(viewport, dx, dy));
        }}
        onPointerUp={() => {
          pan.current = null;
        }}
      >
        <BoardGrid environmentId={environmentId} />
        <BoardLayer environmentId={environmentId}>
          {board.subCanvases.map((subCanvas) => (
            <BoardSubCanvasNode
              key={subCanvas.id}
              canEdit={canEdit}
              environmentId={environmentId}
              subCanvas={subCanvas}
            />
          ))}
          {board.boxes.map((box) => (
            <BoardBoxNode
              key={box.id}
              box={box}
              canEdit={canEdit}
              environmentId={environmentId}
              onEdit={editBox}
            />
          ))}
        </BoardLayer>
        {board.subCanvases.length === 0 && board.boxes.length === 0 ? (
          <p className="pointer-events-none absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-muted-foreground">
            <T>The Board is empty. Add a sub-canvas or a Box, or drag a chat here from the list.</T>
          </p>
        ) : null}
      </div>
      {boxDialog === null ? null : (
        <BoardBoxDialog
          environmentId={environmentId}
          request={boxDialog}
          onClose={() => setBoxDialog(null)}
        />
      )}
      {addingChat ? (
        <BoardAddChatDialog
          environmentId={environmentId}
          onBoard={
            new Set(board.boxes.flatMap((box) => box.threadId ?? box.startingThreadId ?? []))
          }
          onChoose={(threadId: ThreadId) => void addChats([threadId], newBoxPosition())}
          onClose={() => setAddingChat(false)}
        />
      ) : null}
    </div>
  );
}
