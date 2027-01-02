import {
  arrowKeyStep,
  BOARD_ZOOM_STEP,
  type BoardArea,
  type BoardPoint,
  boardSteps,
  boxPositionCentredOn,
  centredViewport,
  fitViewport,
  freeArea,
  freePlaceInSubCanvas,
  growSubCanvasOperations,
  freePosition,
  NEW_SUB_CANVAS_SIZE,
  panToShow,
  panViewport,
  positionCentredOn,
  screenToBoard,
  stepArea,
  stepSizeOfKind,
  subCanvasAt,
  wheelViewport,
  zoomViewport,
} from "@t3tools/client-runtime/board/canvas";
import { editBoxRequest } from "@t3tools/client-runtime/board/box";
import {
  BOARD_HOOK_KINDS,
  type BoardHookKind,
  hookCodeWatchesProject,
} from "@t3tools/client-runtime/board/hooks";
import { linesBack, stepDeliveries } from "@t3tools/client-runtime/board/lines";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  type Board,
  type BoardBox,
  BoardBoxId,
  type BoardEditOperation,
  type BoardHook,
  type BoardStep,
  BoardStepId,
  type BoardSubCanvasFile,
  BoardSubCanvasId,
} from "@t3tools/contracts/board";
import {
  exportSubCanvas,
  importSubCanvasOperations,
  readSubCanvasFile,
  subCanvasProject,
} from "@t3tools/shared/board";
import { T, useGT, useMessages } from "gt-react";
import { DownloadIcon, FrameIcon, MinusIcon, PlusIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { randomUUID } from "../../lib/utils";
import { threadContextDropTargetProps, useThreadContextDrop } from "../chat/threadContextDrag";
import { Button } from "../ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemDetail,
  MenuItemLabel,
  MenuPopup,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { BoardAddChatDialog } from "./BoardAddChatDialog";
import { BoardBoxNode } from "./BoardBoxNode";
import { BoardHookDialog, type BoardHookDialogRequest } from "./BoardHookDialogs";
import { BoardLineBeingDrawn, BoardLineNode } from "./BoardLines";
import { BoardStepDialog, type BoardStepDialogRequest } from "./BoardStepDialog";
import {
  BoardCheckNode,
  BoardHookNode,
  BoardHumanApprovalNode,
  BoardStartNode,
} from "./BoardStepNode";
import { selectBoardViewport, useBoardStore } from "./boardStore";
import { BoardSubCanvasNode } from "./BoardSubCanvasNode";
import { readShownBoard, useApplyBoard } from "./useBoard";
import { useAddChatsToBoard } from "./useBoardChats";
import { readBoardHomeProject, useOpenBoxDraft } from "./useBoxDraft";

// Board units between a Sub-canvas and the copy "Use at another location" puts below it.
const COPY_GAP = 70;

/** Where something that is being added goes, and the Sub-canvas it becomes part of. */
interface NewStepPlace {
  readonly at: BoardPoint;
  readonly subCanvasId: BoardSubCanvasId | null;
  /** Operations to send ahead of the new step: a Sub-canvas growing to hold it. */
  readonly before: ReadonlyArray<BoardEditOperation>;
}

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
  readonly onFit: () => void;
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
      <SharedTooltipTrigger
        label={gt`Show everything on the Board`}
        render={
          <Button size="sm" variant="ghost" onClick={props.onFit}>
            <T>Fit</T>
          </Button>
        }
      />
    </div>
  );
}

/**
 * The Board's canvas (R2): a surface that pans and zooms like an Excalidraw canvas, and a drop
 * target for chats dragged from the left-hand list (R15, chat/threadContextDrag.ts). It draws
 * the Sub-canvases, the Lines and every step, and holds the tools that add to the Board. Pass
 * the Board from `useShownBoard`: each thing redraws only when its own entry changes.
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
  const fileInputRef = useRef<HTMLInputElement>(null);
  const lastPointer = useRef<{ readonly x: number; readonly y: number } | null>(null);
  const pan = useRef<{ readonly pointerId: number; x: number; y: number } | null>(null);
  const messages = useMessages();
  const [stepDialog, setStepDialog] = useState<BoardStepDialogRequest | null>(null);
  const [hookDialog, setHookDialog] = useState<BoardHookDialogRequest | null>(null);
  const [addingChat, setAddingChat] = useState<NewStepPlace | null>(null);
  const setViewport = useBoardStore((state) => state.setViewport);
  const selectLine = useBoardStore((state) => state.selectLine);
  const apply = useApplyBoard(environmentId);
  const openBoxDraft = useOpenBoxDraft(environmentId);
  const addChats = useAddChatsToBoard(environmentId);

  /** The surface's size on the screen. */
  const surfaceSize = () => {
    const rect = surfaceRef.current?.getBoundingClientRect();
    return { width: rect?.width ?? 0, height: rect?.height ?? 0 };
  };
  /** The surface's middle as a screen point of the surface. */
  const surfaceCentre = (): BoardPoint => {
    const size = surfaceSize();
    return { x: size.width / 2, y: size.height / 2 };
  };
  /** The Board point in the middle of what the owner is looking at; new things are added there. */
  const viewCentre = (): BoardPoint =>
    screenToBoard(selectBoardViewport(environmentId)(useBoardStore.getState()), surfaceCentre());
  const zoomBy = (factor: number | null) =>
    setViewport(environmentId, (viewport) =>
      // A reset is to the design's 100%, around what the owner is looking at, so he stays there.
      zoomViewport(viewport, surfaceCentre(), factor === null ? 1 : viewport.zoom * factor),
    );
  /** Every area that is drawn on the Board. */
  const drawnAreas = (shown: Board): ReadonlyArray<BoardArea> => [
    ...shown.subCanvases,
    ...boardSteps(shown).map(stepArea),
  ];
  const fit = () => {
    const shown = readShownBoard(environmentId);
    if (shown !== null)
      setViewport(environmentId, () => fitViewport(drawnAreas(shown), surfaceSize()));
  };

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

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- T3 Code's thread drop event carries no position, so the Board keeps the pointer's last place
  useEffect(() => {
    const remember = (event: PointerEvent) => {
      lastPointer.current = { x: event.clientX, y: event.clientY };
    };
    // Capture phase: the list's drag listens on the document and sends the drop from there.
    window.addEventListener("pointermove", remember, true);
    window.addEventListener("pointerup", remember, true);
    return () => {
      window.removeEventListener("pointermove", remember, true);
      window.removeEventListener("pointerup", remember, true);
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a selected Line has no focus of its own, so the key that removes it is heard on the window, as the design hears it on the document
  useEffect(() => {
    if (!canEdit) return;
    const removeSelectedLine = (event: KeyboardEvent) => {
      if (event.key !== "Delete" && event.key !== "Backspace") return;
      const { selectedLine } = useBoardStore.getState();
      const { target } = event;
      const surface = surfaceRef.current;
      if (selectedLine === null || surface === null || !(target instanceof HTMLElement)) return;
      // Not while typing, and not from a dialog or a menu that is open over the Board.
      if (target.isContentEditable || target.matches("input, textarea, select")) return;
      if (target !== document.body && !surface.contains(target)) return;
      event.preventDefault();
      selectLine(null);
      void apply([{ type: "line.remove", id: selectedLine }]);
    };
    window.addEventListener("keydown", removeSelectedLine);
    return () => window.removeEventListener("keydown", removeSelectedLine);
  }, [apply, canEdit, selectLine]);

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
      subCanvasAt(readShownBoard(environmentId)?.subCanvases ?? [], at)?.id ?? null,
    );
  });

  const editBox = (id: BoardBoxId) => {
    const box = readShownBoard(environmentId)?.boxes.find((candidate) => candidate.id === id);
    if (box !== undefined) void openBoxDraft(editBoxRequest(environmentId, box), box);
  };
  const editStep = (id: BoardStepId) => {
    const step = readShownBoard(environmentId)?.steps.find((candidate) => candidate.id === id);
    if (step === undefined || step.kind === "start") return;
    if (step.kind === "hook") setHookDialog({ mode: "edit", hook: step });
    else setStepDialog({ mode: "edit", step });
  };
  /**
   * Where a step added from the tools goes, as in the design: inside the given Sub-canvas, or
   * the one in the middle of the view, at its first free place; otherwise the middle of the view.
   */
  const newStepPlace = (
    kind: BoardStep["kind"] | "box",
    inSubCanvas: BoardSubCanvasId | null,
  ): NewStepPlace => {
    const shown = readShownBoard(environmentId);
    const size = stepSizeOfKind(kind);
    const centre = viewCentre();
    const steps = shown === null ? [] : boardSteps(shown);
    const subCanvas =
      shown === null
        ? null
        : inSubCanvas === null
          ? subCanvasAt(shown.subCanvases, centre)
          : (shown.subCanvases.find((candidate) => candidate.id === inSubCanvas) ?? null);
    if (subCanvas === null) {
      return {
        at: freePosition(positionCentredOn(centre, size), steps),
        subCanvasId: null,
        before: [],
      };
    }
    const place = freePlaceInSubCanvas(subCanvas, size, steps.map(stepArea));
    return {
      at: { x: place.x, y: place.y },
      subCanvasId: subCanvas.id,
      before: shown === null ? [] : growSubCanvasOperations(shown, subCanvas.id, place.height),
    };
  };
  // R18: a Box is written in T3 Code's new-chat view, and is added to the Board when it is sent.
  const addBoxTo = (subCanvasId: BoardSubCanvasId | null) => {
    // Where it goes is settled when it is saved: the Board can change while it is written.
    const { at, subCanvasId: into } = newStepPlace("box", subCanvasId);
    void openBoxDraft(
      { mode: "add", environmentId, id: BoardBoxId.make(randomUUID()), ...at, subCanvasId: into },
      null,
    );
  };
  const addStart = () => {
    const place = newStepPlace("start", null);
    void apply([
      ...place.before,
      {
        type: "step.add",
        step: {
          kind: "start",
          id: BoardStepId.make(randomUUID()),
          ...place.at,
          subCanvasId: place.subCanvasId,
        },
      },
    ]);
  };
  /**
   * R39: adds a Hook of the kind picked in the list. What T3 Code has a form for opens in that
   * form and is on the Board once it is saved; what a person writes is on the Board at once, and
   * what to write is shown, as the design does.
   */
  const addHook = (kind: BoardHookKind) => {
    const place = newStepPlace("hook", null);
    const shown = readShownBoard(environmentId);
    // R32: a Hook in a Sub-canvas opens on that Sub-canvas's project, as a new Box does.
    const project =
      (shown !== null && place.subCanvasId !== null
        ? subCanvasProject(shown, place.subCanvasId)
        : null) ??
      readBoardHomeProject(environmentId)?.id ??
      null;
    if ("form" in kind) {
      // Where it goes is settled when it is saved: the Board can change while it is set up.
      setHookDialog({
        mode: "add",
        kind,
        project,
        openedAt: Date.now(),
        place: () => newStepPlace("hook", null),
      });
      return;
    }
    const hook: BoardHook = {
      kind: "hook",
      id: BoardStepId.make(randomUUID()),
      ...place.at,
      subCanvasId: place.subCanvasId,
      name: messages(kind.title),
      trigger: { type: "command", code: kind.code },
      location: hookCodeWatchesProject(kind.code) ? project : null,
      paused: false,
    };
    void apply([...place.before, { type: "step.add", step: hook }]);
    setHookDialog({ mode: "edit", hook });
  };
  const addSubCanvas = () => {
    const centre = viewCentre();
    const wanted = { ...positionCentredOn(centre, NEW_SUB_CANVAS_SIZE), ...NEW_SUB_CANVAS_SIZE };
    const shown = readShownBoard(environmentId);
    const position = freeArea(wanted, shown === null ? [] : drawnAreas(shown));
    // The view follows the new Sub-canvas when it had to go beside what was in the middle.
    setViewport(environmentId, (viewport) =>
      panViewport(viewport, (wanted.x - position.x) * viewport.zoom, 0),
    );
    // R32: its project is the one its first "+ Box" opens on, so the header shows a project at once.
    const home = readBoardHomeProject(environmentId);
    void apply([
      {
        type: "subCanvas.add",
        subCanvas: {
          id: BoardSubCanvasId.make(randomUUID()),
          name: "",
          ...position,
          ...NEW_SUB_CANVAS_SIZE,
          colour: null,
          ...(home === null ? {} : { location: home.id }),
        },
      },
    ]);
  };
  /**
   * R14: puts a Sub-canvas file on the Board at a place and shows it. R32: it has no project
   * yet; the owner picks one in its header.
   */
  const placeSubCanvasFile = (file: BoardSubCanvasFile, wanted: BoardPoint) => {
    const shown = readShownBoard(environmentId);
    const area = { ...wanted, width: file.width, height: file.height };
    const at = freeArea(area, shown === null ? [] : drawnAreas(shown));
    setViewport(environmentId, (viewport) =>
      centredViewport(viewport, { ...area, ...at }, surfaceSize()),
    );
    void apply(
      importSubCanvasOperations(file, {
        subCanvasId: BoardSubCanvasId.make(randomUUID()),
        at,
        location: null,
        newId: randomUUID,
      }),
    );
  };
  // R14: used at another location, a Sub-canvas is a copy of itself, as the design makes it: what
  // an export of it holds, put below it. R32: the other location is picked in the copy's header.
  const copyToAnotherLocation = (subCanvasId: BoardSubCanvasId) => {
    const shown = readShownBoard(environmentId);
    const source = shown?.subCanvases.find((candidate) => candidate.id === subCanvasId);
    const file = shown == null ? null : exportSubCanvas(shown, subCanvasId);
    if (source === undefined || file === null) return;
    placeSubCanvasFile(file, { x: source.x, y: source.y + source.height + COPY_GAP });
    toastManager.add({
      type: "info",
      title: gt`A copy was added below`,
      description: gt`Choose the project of the copy in its header. Nothing in the copy has run.`,
    });
  };
  const importFile = async (file: File) => {
    const read = readSubCanvasFile(await file.text());
    if ("file" in read) {
      placeSubCanvasFile(read.file, positionCentredOn(viewCentre(), read.file));
      toastManager.add({
        type: "info",
        title: gt`The sub-canvas was imported`,
        description: gt`Choose its project in its header.`,
      });
      return;
    }
    // R14: a file that cannot be read is refused, and the Board is left as it was.
    toastManager.add({
      type: "error",
      title: gt`The sub-canvas was not imported`,
      description:
        read.problem === "notJson"
          ? gt`The file is not JSON, so it is not an exported sub-canvas.`
          : read.problem === "notASubCanvas"
            ? gt`The file is JSON, but it is not an exported sub-canvas or part of it is missing.`
            : gt`The file is damaged: the Board does not take one of its Lines, or two things in it share an id.`,
    });
  };

  const stepsById = new Map<BoardStepId, BoardBox | BoardStep>(
    boardSteps(board).map((step) => [step.id, step]),
  );
  const back = linesBack(board);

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
            <input
              ref={fileInputRef}
              accept=".json,application/json"
              aria-label={gt`Sub-canvas file to import`}
              className="sr-only"
              tabIndex={-1}
              type="file"
              onChange={(event) => {
                const file = event.target.files?.[0];
                // The same file can be chosen again: importing it twice makes two Sub-canvases.
                event.target.value = "";
                if (file !== undefined) void importFile(file);
              }}
            />
            <SharedTooltipTrigger
              label={gt`Bring in an exported sub-canvas`}
              render={
                <Button size="sm" variant="ghost" onClick={() => fileInputRef.current?.click()}>
                  <DownloadIcon />
                  <T>Import</T>
                </Button>
              }
            />
            <Button size="sm" variant="ghost" onClick={addSubCanvas}>
              <FrameIcon />
              <T>Sub-canvas</T>
            </Button>
            <Menu>
              <MenuTrigger render={<Button size="sm" variant="ghost" />}>
                <PlusIcon />
                <T>Add</T>
              </MenuTrigger>
              <MenuPopup align="start">
                <MenuItem onClick={() => addBoxTo(null)}>
                  <MenuItemLabel>
                    <T>Box</T>
                  </MenuItemLabel>
                  <MenuItemDetail>
                    <T>A new chat you set up and start here</T>
                  </MenuItemDetail>
                </MenuItem>
                <MenuItem onClick={addStart}>
                  <MenuItemLabel>
                    <T>Start</T>
                  </MenuItemLabel>
                  <MenuItemDetail>
                    <T>Starts the steps after it by hand</T>
                  </MenuItemDetail>
                </MenuItem>
                <MenuSub>
                  <MenuSubTrigger>
                    <MenuItemLabel>
                      <T>Hook</T>
                    </MenuItemLabel>
                    <MenuItemDetail>
                      <T>Starts the steps after it by itself</T>
                    </MenuItemDetail>
                  </MenuSubTrigger>
                  <MenuSubPopup>
                    {BOARD_HOOK_KINDS.map((group) => (
                      <MenuGroup key={group.title}>
                        <MenuGroupLabel>{messages(group.title)}</MenuGroupLabel>
                        {group.kinds.map((kind) => (
                          <MenuItem key={kind.title} onClick={() => addHook(kind)}>
                            <MenuItemLabel>{messages(kind.title)}</MenuItemLabel>
                            <MenuItemDetail>{messages(kind.detail)}</MenuItemDetail>
                          </MenuItem>
                        ))}
                      </MenuGroup>
                    ))}
                  </MenuSubPopup>
                </MenuSub>
                <MenuItem
                  onClick={() =>
                    setStepDialog({ mode: "add", kind: "check", ...newStepPlace("check", null) })
                  }
                >
                  <MenuItemLabel>
                    <T>Check</T>
                  </MenuItemLabel>
                  <MenuItemDetail>
                    <T>An LLM call answers yes or no</T>
                  </MenuItemDetail>
                </MenuItem>
                <MenuItem
                  onClick={() =>
                    setStepDialog({
                      mode: "add",
                      kind: "humanApproval",
                      ...newStepPlace("humanApproval", null),
                    })
                  }
                >
                  <MenuItemLabel>
                    <T>Human approval</T>
                  </MenuItemLabel>
                  <MenuItemDetail>
                    <T>Waits until you approve</T>
                  </MenuItemDetail>
                </MenuItem>
                <MenuItem onClick={() => setAddingChat(newStepPlace("box", null))}>
                  <MenuItemLabel>
                    <T>Chat</T>
                  </MenuItemLabel>
                  <MenuItemDetail>
                    <T>A chat you already have, as a Box</T>
                  </MenuItemDetail>
                </MenuItem>
                <MenuItem onClick={() => fileInputRef.current?.click()}>
                  <MenuItemLabel>
                    <T>Import sub-canvas</T>
                  </MenuItemLabel>
                  <MenuItemDetail>
                    <T>Bring in an exported sub-canvas</T>
                  </MenuItemDetail>
                </MenuItem>
              </MenuPopup>
            </Menu>
            <span aria-hidden className="mx-1 h-5 w-px bg-border" />
          </>
        ) : null}
        <BoardZoomControls environmentId={environmentId} onFit={fit} onZoom={zoomBy} />
      </div>
      <div
        ref={(surface) => {
          surfaceRef.current = surface;
          // As in the design, a Board with no view of its own yet on this client is shown whole.
          const viewed = useBoardStore.getState().viewports[environmentId] !== undefined;
          if (surface !== null && !viewed) fit();
        }}
        aria-label={gt`Board. Arrow keys pan, plus and minus zoom, zero resets the zoom.`}
        className="absolute inset-0 cursor-grab touch-none overflow-clip outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:cursor-grabbing data-[thread-context-over]:ring-2 data-[thread-context-over]:ring-primary/60 data-[thread-context-over]:ring-inset"
        role="application"
        tabIndex={0}
        // T3 Code's focus (lib/workspaceFocus.ts) comes back here, not to the first tool, when a
        // panel over the Board closes or the control that had focus goes.
        data-workspace-focus-default=""
        {...threadContextDropTargetProps()}
        onFocus={(event) => {
          // The Board does not scroll, so keyboard focus on something out of view pans to it.
          // Focus that a click or T3 Code's own focus moved leaves the view where the owner put it.
          const item = event.target;
          if (item === event.currentTarget || !event.currentTarget.contains(item)) return;
          if (!item.matches(":focus-visible")) return;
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
          // A press on empty Board lets go of the Line that was selected.
          if (!onItem) selectLine(null);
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
              onAddBox={addBoxTo}
              onUseElsewhere={copyToAnotherLocation}
            />
          ))}
          {board.lines.map((line) => {
            const from = stepsById.get(line.from);
            const to = stepsById.get(line.to);
            return from === undefined || to === undefined ? null : (
              <BoardLineNode
                key={line.id}
                back={back.has(line.id)}
                canEdit={canEdit}
                environmentId={environmentId}
                from={from}
                line={line}
                to={to}
              />
            );
          })}
          {board.boxes.map((box) => (
            <BoardBoxNode
              key={box.id}
              box={box}
              canEdit={canEdit}
              environmentId={environmentId}
              onEdit={editBox}
              {...stepDeliveries(board.deliveries, box.id)}
            />
          ))}
          {board.steps.map((step) => {
            const shared = {
              canEdit,
              environmentId,
              onEdit: editStep,
              ...stepDeliveries(board.deliveries, step.id),
            };
            return step.kind === "check" ? (
              <BoardCheckNode key={step.id} step={step} {...shared} />
            ) : step.kind === "humanApproval" ? (
              <BoardHumanApprovalNode key={step.id} step={step} {...shared} />
            ) : step.kind === "hook" ? (
              <BoardHookNode key={step.id} step={step} {...shared} />
            ) : (
              <BoardStartNode key={step.id} step={step} {...shared} />
            );
          })}
          <BoardLineBeingDrawn />
        </BoardLayer>
        {board.subCanvases.length === 0 && stepsById.size === 0 ? (
          <p className="pointer-events-none absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-muted-foreground">
            <T>The Board is empty. Add a sub-canvas or a Box, or drag a chat here from the list.</T>
          </p>
        ) : null}
      </div>
      {stepDialog === null ? null : (
        <BoardStepDialog
          environmentId={environmentId}
          request={stepDialog}
          onClose={() => setStepDialog(null)}
        />
      )}
      {hookDialog === null ? null : (
        <BoardHookDialog
          environmentId={environmentId}
          // A dialog opened for another Hook starts from that Hook.
          key={hookDialog.mode === "edit" ? hookDialog.hook.id : "add"}
          request={hookDialog}
          onClose={() => setHookDialog(null)}
        />
      )}
      {addingChat === null ? null : (
        <BoardAddChatDialog
          environmentId={environmentId}
          onBoard={
            new Set(board.boxes.flatMap((box) => box.threadId ?? box.startingThreadId ?? []))
          }
          onChoose={(threadId: ThreadId) => {
            void apply(addingChat.before);
            void addChats([threadId], addingChat.at, addingChat.subCanvasId);
          }}
          onClose={() => setAddingChat(null)}
        />
      )}
    </div>
  );
}
