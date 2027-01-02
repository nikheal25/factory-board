import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type {
  Board,
  BoardBox,
  BoardEditOperation,
  BoardStep,
  BoardStepId,
  BoardSubCanvas,
  BoardSubCanvasId,
} from "@t3tools/contracts/board";
import { boardStep, isBoardBox } from "@t3tools/shared/board";

// Where things are on the Board. Positions are Board coordinates, which stay the same while the
// owner pans and zooms; the viewport says how those coordinates map to the screen.

/** A point, in Board coordinates unless a function says it is a screen point. */
export interface BoardPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * How the Board is shown in its page: the screen offset of the Board's origin, and the zoom. A
 * Board point `p` is drawn at `p * zoom + (x, y)`.
 */
export interface BoardViewport {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

/** The viewport a client starts with: the Board's origin in the page's corner, not zoomed. */
export const INITIAL_BOARD_VIEWPORT: BoardViewport = { x: 0, y: 0, zoom: 1 };

/**
 * A Box is drawn at one size, the design's, so a drop "inside a Sub-canvas" has one meaning for
 * every client. Size is not a Box property (R4: a prompt, a location and a model).
 */
export const BOARD_BOX_SIZE = { width: 300, height: 176 } as const;

// The design's sizes for the steps that are not Boxes (docs/factory-board/poc.html, `SIZE`).
const STEP_SIZES = {
  check: { width: 112, height: 112 },
  humanApproval: { width: 216, height: 100 },
  start: { width: 200, height: 62 },
  // R46: the design's Start, made wider for the Trigger's type and what it waits for.
  trigger: { width: 280, height: 62 },
} as const;

/** The size a Box or other step is drawn at. */
export function stepSize(step: BoardBox | BoardStep): {
  readonly width: number;
  readonly height: number;
} {
  return isBoardBox(step) ? BOARD_BOX_SIZE : STEP_SIZES[step.kind];
}

/** What can be added to the Board as one step: a Box, or a step of another kind. */
export type NewStepKind = BoardStep["kind"] | "box";

/**
 * Where a step that is being added goes, and the Sub-canvas it becomes part of. Send `before`
 * ahead of it in the same batch: it is the Sub-canvas growing to hold the step.
 */
export interface NewStepPlace {
  readonly at: BoardPoint;
  readonly subCanvasId: BoardSubCanvasId | null;
  readonly before: ReadonlyArray<BoardEditOperation>;
}

/** The size a step of a kind is drawn at, for one that is about to be added. */
export function stepSizeOfKind(kind: NewStepKind): {
  readonly width: number;
  readonly height: number;
} {
  return kind === "box" ? BOARD_BOX_SIZE : STEP_SIZES[kind];
}

/** The rectangle of the Board a Box or other step covers. */
export function stepArea(step: BoardBox | BoardStep): BoardArea {
  return { x: step.x, y: step.y, ...stepSize(step) };
}

/** Every Box and other step of the Board, in the order they are drawn. */
export function boardSteps(
  board: Pick<Board, "boxes" | "steps">,
): ReadonlyArray<BoardBox | BoardStep> {
  return [...board.boxes, ...board.steps];
}

/** The size a Sub-canvas is added with. The owner resizes it from there. */
export const NEW_SUB_CANVAS_SIZE = { width: 720, height: 440 } as const;

/** One press of a zoom key or button multiplies or divides the zoom by this. */
export const BOARD_ZOOM_STEP = 1.2;

/** Board units one arrow-key press moves the view, a Sub-canvas or a Box. */
const BOARD_KEYBOARD_STEP = 16;

/** The Board point that is drawn at a screen point of the Board's page. */
export function screenToBoard(viewport: BoardViewport, screen: BoardPoint): BoardPoint {
  return {
    x: (screen.x - viewport.x) / viewport.zoom,
    y: (screen.y - viewport.y) / viewport.zoom,
  };
}

/** Moves the view by a screen distance, as a drag on empty Board or a scroll does. */
export function panViewport(viewport: BoardViewport, dx: number, dy: number): BoardViewport {
  return dx === 0 && dy === 0 ? viewport : { ...viewport, x: viewport.x + dx, y: viewport.y + dy };
}

/**
 * Sets the zoom while the Board point under `anchor` (a screen point) stays under it, so zooming
 * with the pointer goes towards what the pointer is on. R22: zoom has no smallest or largest
 * value. A zoom that is not a positive number is ignored, because it draws the Board at no size
 * and the pointer then maps to no Board point.
 */
export function zoomViewport(
  viewport: BoardViewport,
  anchor: BoardPoint,
  zoom: number,
): BoardViewport {
  if (!Number.isFinite(zoom) || zoom <= 0 || zoom === viewport.zoom) return viewport;
  const fixed = screenToBoard(viewport, anchor);
  const next = { x: anchor.x - fixed.x * zoom, y: anchor.y - fixed.y * zoom, zoom };
  return Number.isFinite(next.x) && Number.isFinite(next.y) ? next : viewport;
}

/** What the Board needs from a wheel event; a trackpad's scroll and pinch arrive as one too. */
export interface BoardWheel {
  readonly deltaX: number;
  readonly deltaY: number;
  /** `WheelEvent.deltaMode`: 0 when the deltas are pixels, 1 when they are lines. */
  readonly deltaMode: number;
  /** Ctrl or Cmd is held. Browsers also report a trackpad pinch as a wheel with Ctrl. */
  readonly zoomKey: boolean;
  readonly shiftKey: boolean;
  /** Where the pointer is, as a screen point of the Board's page. */
  readonly point: BoardPoint;
}

// A mouse wheel that reports lines moves about this many pixels a line in browsers.
const WHEEL_LINE_PIXELS = 16;

/**
 * R2: the view after a wheel event, as on an Excalidraw canvas. Scrolling pans, Shift makes a
 * vertical wheel pan sideways, and scrolling with Ctrl or Cmd, or pinching, zooms towards the
 * pointer. The zoom changes by a ratio, so it feels the same at every zoom.
 */
export function wheelViewport(viewport: BoardViewport, wheel: BoardWheel): BoardViewport {
  const unit = wheel.deltaMode === 1 ? WHEEL_LINE_PIXELS : 1;
  const deltaX = wheel.deltaX * unit;
  const deltaY = wheel.deltaY * unit;
  if (wheel.zoomKey) {
    return zoomViewport(viewport, wheel.point, viewport.zoom * Math.exp(-deltaY / 100));
  }
  return wheel.shiftKey && deltaX === 0
    ? panViewport(viewport, -deltaY, 0)
    : panViewport(viewport, -deltaX, -deltaY);
}

/** The distance an arrow key moves things, as a Board vector. Null for any other key. */
export function arrowKeyStep(key: string): BoardPoint | null {
  switch (key) {
    case "ArrowLeft":
      return { x: -BOARD_KEYBOARD_STEP, y: 0 };
    case "ArrowRight":
      return { x: BOARD_KEYBOARD_STEP, y: 0 };
    case "ArrowUp":
      return { x: 0, y: -BOARD_KEYBOARD_STEP };
    case "ArrowDown":
      return { x: 0, y: BOARD_KEYBOARD_STEP };
    default:
      return null;
  }
}

function contains(subCanvas: BoardSubCanvas, point: BoardPoint): boolean {
  return (
    point.x >= subCanvas.x &&
    point.x <= subCanvas.x + subCanvas.width &&
    point.y >= subCanvas.y &&
    point.y <= subCanvas.y + subCanvas.height
  );
}

/** The Sub-canvas drawn on top at a point, or null where the Board is empty. */
export function subCanvasAt(
  subCanvases: ReadonlyArray<BoardSubCanvas>,
  point: BoardPoint,
): BoardSubCanvas | null {
  return subCanvases.findLast((subCanvas) => contains(subCanvas, point)) ?? null;
}

/**
 * The Sub-canvas a step dropped at `area` becomes part of: the one its centre is over, as in the
 * design. Being part of a Sub-canvas is stored with the step (owner's words, section 11), so it
 * is decided once, at the drop, and not read from the picture afterwards.
 */
export function subCanvasUnder(
  subCanvases: ReadonlyArray<BoardSubCanvas>,
  area: BoardArea,
): BoardSubCanvas | null {
  return subCanvasAt(subCanvases, { x: area.x + area.width / 2, y: area.y + area.height / 2 });
}

/** The top-left corner that puts the centre of something of `size` on a point. */
export function positionCentredOn(
  point: BoardPoint,
  size: { readonly width: number; readonly height: number },
): BoardPoint {
  return { x: point.x - size.width / 2, y: point.y - size.height / 2 };
}

/** The top-left corner that puts a Box's centre on a point. */
export function boxPositionCentredOn(point: BoardPoint): BoardPoint {
  return positionCentredOn(point, BOARD_BOX_SIZE);
}

const placeOperation = (
  step: BoardBox | BoardStep,
  change: {
    readonly x: number;
    readonly y: number;
    readonly subCanvasId?: BoardSubCanvasId | null;
  },
): BoardEditOperation =>
  isBoardBox(step)
    ? { type: "box.update", id: step.id, ...change }
    : { type: "step.update", id: step.id, ...change };

// The design's gaps (R24): how near two things may come before one covers the other.
const COVER_GAP = { subCanvases: 10, subCanvasAndStep: 8, steps: 6 } as const;
// The design's room between a step and the edges of the Sub-canvas it is part of.
const INSIDE_SUB_CANVAS = { side: 12, top: 56, bottom: 12 } as const;

function near(a: BoardArea, b: BoardArea, gap: number): boolean {
  return (
    a.x < b.x + b.width + gap &&
    a.x + a.width + gap > b.x &&
    a.y < b.y + b.height + gap &&
    a.y + a.height + gap > b.y
  );
}

const between = (value: number, least: number, most: number) =>
  Math.max(least, Math.min(most, value));

/**
 * The operations that move a step by a distance; where it rests decides its Sub-canvas. `dropped`
 * is a drop with the pointer, which the design settles (R24): it rests inside the Sub-canvas its
 * centre is on, and the result is null when it would newly lie on a step or partly on a
 * Sub-canvas. A move with the keys is not settled, so a step can be walked past things.
 */
export function moveStepOperations(
  board: Pick<Board, "subCanvases" | "boxes" | "steps">,
  id: BoardStepId,
  dx: number,
  dy: number,
  dropped: boolean,
): ReadonlyArray<BoardEditOperation> | null {
  const step = boardStep(board, id);
  if (step === undefined || (dx === 0 && dy === 0)) return [];
  const size = stepSize(step);
  const asked = { x: step.x + dx, y: step.y + dy };
  const into = subCanvasUnder(board.subCanvases, { ...asked, ...size });
  const { side, top, bottom } = INSIDE_SUB_CANVAS;
  const moved =
    into === null || !dropped
      ? asked
      : {
          x: between(asked.x, into.x + side, into.x + into.width - size.width - side),
          y: between(asked.y, into.y + top, into.y + into.height - size.height - bottom),
        };
  if (dropped) {
    const was = stepArea(step);
    const area = { ...moved, ...size };
    // What the step wrongly lay on before is not in the way of moving it.
    const on = (other: BoardArea) => near(area, other, COVER_GAP.steps);
    const wasOn = (other: BoardArea) => near(was, other, COVER_GAP.steps);
    const onASubCanvas =
      into === null &&
      board.subCanvases.some(
        (other) => on(other) && (other.id === step.subCanvasId || !wasOn(other)),
      );
    const onAStep = boardSteps(board).some(
      (other) => other.id !== id && on(stepArea(other)) && !wasOn(stepArea(other)),
    );
    if (onASubCanvas || onAStep) return null;
  }
  const subCanvasId = into?.id ?? null;
  return [
    placeOperation(step, subCanvasId === step.subCanvasId ? moved : { ...moved, subCanvasId }),
  ];
}

/**
 * R24: whether a Sub-canvas that is dropped or resized to `area` would newly cover another
 * Sub-canvas, or a step that is not part of it. The design refuses such a drop and puts it back.
 * What it covered before is not in its way.
 */
export function subCanvasCovers(
  board: Pick<Board, "subCanvases" | "boxes" | "steps">,
  id: BoardSubCanvasId,
  area: BoardArea,
): boolean {
  const was = board.subCanvases.find((candidate) => candidate.id === id);
  const newlyOver = (other: BoardArea, gap: number) =>
    near(area, other, gap) && !(was !== undefined && near(was, other, gap));
  return (
    board.subCanvases.some((other) => other.id !== id && newlyOver(other, COVER_GAP.subCanvases)) ||
    boardSteps(board).some(
      (step) => step.subCanvasId !== id && newlyOver(stepArea(step), COVER_GAP.subCanvasAndStep),
    )
  );
}

/** The Boxes and other steps that are part of a Sub-canvas. */
export function stepsOfSubCanvas(
  board: Pick<Board, "boxes" | "steps">,
  id: BoardSubCanvasId,
): ReadonlyArray<BoardBox | BoardStep> {
  return boardSteps(board).filter((step) => step.subCanvasId === id);
}

/**
 * R32: where a Sub-canvas is, each project once: the project picked for it, then the locations
 * of its Boxes in their order, because a Box starts its chat at its own location (R4). More than
 * one means they are not all in one project; none means no project is chosen yet.
 */
export function subCanvasLocations(
  board: Pick<Board, "subCanvases" | "boxes">,
  id: BoardSubCanvasId,
): ReadonlyArray<ProjectId> {
  const locations = new Set<ProjectId>();
  const own = board.subCanvases.find((candidate) => candidate.id === id)?.location;
  if (own !== undefined) locations.add(own);
  for (const box of board.boxes) {
    if (box.subCanvasId === id && box.location !== null) locations.add(box.location);
  }
  return [...locations];
}

/**
 * R32: the project a Sub-canvas's dropdown shows as the selected one: the one project it is in,
 * when every Box of it is there. Null otherwise, so that picking any project, also one that is
 * named in the header, puts the Sub-canvas and every Box of it there.
 */
export function subCanvasSelectedProject(
  board: Pick<Board, "subCanvases" | "boxes">,
  id: BoardSubCanvasId,
): ProjectId | null {
  const [only, ...more] = subCanvasLocations(board, id);
  if (only === undefined || more.length > 0) return null;
  return board.boxes.some((box) => box.subCanvasId === id && box.location === null) ? null : only;
}

/**
 * The operations that move a Sub-canvas by a distance. Its steps go with it (R3: a Sub-canvas is
 * a group), as the contents of an Excalidraw frame do.
 */
export function moveSubCanvasOperations(
  board: Pick<Board, "subCanvases" | "boxes" | "steps">,
  id: BoardSubCanvasId,
  dx: number,
  dy: number,
): ReadonlyArray<BoardEditOperation> {
  const subCanvas = board.subCanvases.find((candidate) => candidate.id === id);
  if (subCanvas === undefined || (dx === 0 && dy === 0)) return [];
  return [
    { type: "subCanvas.update", id, x: subCanvas.x + dx, y: subCanvas.y + dy },
    ...stepsOfSubCanvas(board, id).map((step) =>
      placeOperation(step, { x: step.x + dx, y: step.y + dy }),
    ),
  ];
}

/** The step drawn on top at a point, or null. A Line that is being drawn ends on it. */
export function stepAt(
  board: Pick<Board, "boxes" | "steps">,
  point: BoardPoint,
): BoardBox | BoardStep | null {
  return (
    boardSteps(board).findLast((step) => {
      const area = stepArea(step);
      return (
        point.x >= area.x &&
        point.x <= area.x + area.width &&
        point.y >= area.y &&
        point.y <= area.y + area.height
      );
    }) ?? null
  );
}

/**
 * Whether a Line from a step, let go at `point` where no step is, was meant for the Sub-canvas
 * there. In the step's own Sub-canvas it was not: letting go on empty space gives the Line up, as
 * in the design (R24).
 */
export function lineIsForSubCanvas(
  board: Pick<Board, "subCanvases" | "boxes" | "steps">,
  from: BoardStepId,
  point: BoardPoint,
): boolean {
  const over = subCanvasAt(board.subCanvases, point);
  return over !== null && over.id !== boardStep(board, from)?.subCanvasId;
}

// Screen pixels left clear around the Board when it is fitted to its page.
const FIT_MARGIN = 48;

/**
 * The view that shows everything on the Board, as the design's Fit does: as large as fits the
 * page, never enlarged past 100%, and centred. The first view when the Board is empty.
 */
export function fitViewport(
  areas: ReadonlyArray<BoardArea>,
  page: { readonly width: number; readonly height: number },
): BoardViewport {
  if (areas.length === 0) return INITIAL_BOARD_VIEWPORT;
  const left = Math.min(...areas.map((area) => area.x));
  const top = Math.min(...areas.map((area) => area.y));
  const width = Math.max(...areas.map((area) => area.x + area.width)) - left;
  const height = Math.max(...areas.map((area) => area.y + area.height)) - top;
  const zoom = Math.min(
    1,
    (page.width - FIT_MARGIN * 2) / width,
    (page.height - FIT_MARGIN * 2) / height,
  );
  if (!Number.isFinite(zoom) || zoom <= 0) return INITIAL_BOARD_VIEWPORT;
  return {
    x: (page.width - width * zoom) / 2 - left * zoom,
    y: (page.height - height * zoom) / 2 - top * zoom,
    zoom,
  };
}

// The design's resize: the smallest a Sub-canvas is dragged to, and the room it keeps past its steps.
const SUB_CANVAS_MIN_SIZE = { width: 620, height: 200 } as const;
const SUB_CANVAS_ROOM = { right: 16, bottom: 14 } as const;

/**
 * The smallest size a Sub-canvas is resized to, as in the design (R24): 620 by 200, and never
 * so small that one of its steps is left outside it.
 */
export function subCanvasMinSize(
  board: Pick<Board, "subCanvases" | "boxes" | "steps">,
  id: BoardSubCanvasId,
): { readonly width: number; readonly height: number } {
  const subCanvas = board.subCanvases.find((candidate) => candidate.id === id);
  if (subCanvas === undefined) return SUB_CANVAS_MIN_SIZE;
  const areas = stepsOfSubCanvas(board, id).map(stepArea);
  return {
    width: Math.max(
      SUB_CANVAS_MIN_SIZE.width,
      ...areas.map((area) => area.x + area.width + SUB_CANVAS_ROOM.right - subCanvas.x),
    ),
    height: Math.max(
      SUB_CANVAS_MIN_SIZE.height,
      ...areas.map((area) => area.y + area.height + SUB_CANVAS_ROOM.bottom - subCanvas.y),
    ),
  };
}

/** A Sub-canvas's size after a drag of its corner: never smaller than `min` (`subCanvasMinSize`). */
export function resizedSubCanvas(
  subCanvas: Pick<BoardSubCanvas, "width" | "height">,
  dx: number,
  dy: number,
  min: { readonly width: number; readonly height: number },
): { readonly width: number; readonly height: number } {
  return {
    width: Math.max(min.width, subCanvas.width + dx),
    height: Math.max(min.height, subCanvas.height + dy),
  };
}

/**
 * How far to pan, in screen pixels, so that `item` is inside `view`: nothing when it already is.
 * An item larger than the view is shown from its top left. Both are screen rectangles.
 */
export function panToShow(view: BoardArea, item: BoardArea): BoardPoint {
  const along = (viewStart: number, viewSize: number, itemStart: number, itemSize: number) => {
    if (itemSize >= viewSize) return viewStart - itemStart;
    const margin = Math.min(BOARD_KEYBOARD_STEP, (viewSize - itemSize) / 2);
    if (itemStart < viewStart + margin) return viewStart + margin - itemStart;
    const over = itemStart + itemSize - (viewStart + viewSize - margin);
    return over > 0 ? -over : 0;
  };
  return {
    x: along(view.x, view.width, item.x, item.width),
    y: along(view.y, view.height, item.y, item.height),
  };
}

/**
 * Where several things added at once go: the first at `point`, each next one a step down and to
 * the right, so chats dropped together do not land exactly on top of one another.
 */
export function cascadedPositions(point: BoardPoint, count: number): ReadonlyArray<BoardPoint> {
  return Array.from({ length: count }, (_, index) => ({
    x: point.x + index * BOARD_KEYBOARD_STEP * 2,
    y: point.y + index * BOARD_KEYBOARD_STEP * 2,
  }));
}

// The design's `freeOut` (docs/factory-board/poc.html): the places it tries, and the room it keeps.
const OUTSIDE_STEP = 48;
const OUTSIDE_REACH = { across: 14, down: 10 } as const;
const OUTSIDE_GAP = { steps: 14, subCanvases: 16, belowEverything: 40 } as const;
const OUTSIDE_PLACES = Array.from({ length: OUTSIDE_REACH.across * 2 + 1 }, (_, across) =>
  Array.from({ length: OUTSIDE_REACH.down * 2 + 1 }, (_, down) => ({
    x: (across - OUTSIDE_REACH.across) * OUTSIDE_STEP,
    y: (down - OUTSIDE_REACH.down) * OUTSIDE_STEP,
  })),
)
  .flat()
  .sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y));

/**
 * Where a step added outside every Sub-canvas goes, as in the design (R24): centred on `centre`,
 * or at the nearest place clear of every step and Sub-canvas. When none near is clear, below
 * everything, at its left edge.
 */
export function freePlaceOutside(
  centre: BoardPoint,
  size: { readonly width: number; readonly height: number },
  board: Pick<Board, "subCanvases" | "boxes" | "steps">,
): BoardPoint {
  const steps = boardSteps(board).map(stepArea);
  const first = positionCentredOn(centre, size);
  for (const offset of OUTSIDE_PLACES) {
    const area = { x: Math.round(first.x + offset.x), y: Math.round(first.y + offset.y), ...size };
    const taken =
      steps.some((other) => near(area, other, OUTSIDE_GAP.steps)) ||
      board.subCanvases.some((other) => near(area, other, OUTSIDE_GAP.subCanvases));
    if (!taken) return { x: area.x, y: area.y };
  }
  const everything = [...steps, ...board.subCanvases];
  return {
    x: Math.min(...everything.map((other) => other.x)),
    y: Math.round(
      Math.max(...everything.map((other) => other.y + other.height)) + OUTSIDE_GAP.belowEverything,
    ),
  };
}

/** The view, at the same zoom, with an area of the Board in the middle of the page. */
export function centredViewport(
  viewport: BoardViewport,
  area: BoardArea,
  page: { readonly width: number; readonly height: number },
): BoardViewport {
  return {
    ...viewport,
    x: page.width / 2 - (area.x + area.width / 2) * viewport.zoom,
    y: page.height / 2 - (area.y + area.height / 2) * viewport.zoom,
  };
}

// The design's `centreOn` (docs/factory-board/poc.html): the least zoom a step is centred at.
const CENTRED_STEP_LEAST_ZOOM = 0.8;

/**
 * R24: the view after a step is added, as the design's `addNode` makes it: unchanged while `area`
 * is wholly inside `view`, the screen rectangle of the page that is in view, and else centred on
 * it in the page, at no less than the design's zoom.
 */
export function viewportShowingNewStep(
  viewport: BoardViewport,
  area: BoardArea,
  view: BoardArea,
  page: { readonly width: number; readonly height: number },
): BoardViewport {
  const from = screenToBoard(viewport, view);
  const to = screenToBoard(viewport, { x: view.x + view.width, y: view.y + view.height });
  const whole =
    area.x >= from.x &&
    area.y >= from.y &&
    area.x + area.width <= to.x &&
    area.y + area.height <= to.y;
  if (whole) return viewport;
  const zoom = Math.max(viewport.zoom, CENTRED_STEP_LEAST_ZOOM);
  return centredViewport({ ...viewport, zoom }, area, page);
}

// The design's `freeIn`: how far a step stays from a Sub-canvas's edges and from its name, how
// far apart the places it tries are, and how much room it keeps from the steps already there.
const SUB_CANVAS_INSET = 20;
const SUB_CANVAS_HEADER = 58;
const PLACE_STEP = 24;
const PLACE_GAP = 14;
// The design's `freeIn`: how far a step is above the bottom of the Sub-canvas that grew for it.
const GROWN_PLACE_BOTTOM = 16;

/**
 * Where a step added to a Sub-canvas goes, as in the design: the first place inside it that is
 * clear of the steps already there. When there is none, the Sub-canvas grows downwards to make
 * one; `height` is the height it then has, and its own height otherwise.
 */
export function freePlaceInSubCanvas(
  subCanvas: BoardSubCanvas,
  size: { readonly width: number; readonly height: number },
  taken: ReadonlyArray<BoardArea>,
): BoardPoint & { readonly height: number } {
  const clear = (x: number, y: number) =>
    !taken.some((other) =>
      overlaps(
        {
          x: x - PLACE_GAP,
          y: y - PLACE_GAP,
          width: size.width + PLACE_GAP * 2,
          height: size.height + PLACE_GAP * 2,
        },
        other,
      ),
    );
  const right = subCanvas.x + subCanvas.width - size.width - SUB_CANVAS_INSET;
  const bottom = subCanvas.y + subCanvas.height - size.height - PLACE_GAP;
  for (let y = subCanvas.y + SUB_CANVAS_HEADER; y <= bottom; y += PLACE_STEP) {
    for (let x = subCanvas.x + SUB_CANVAS_INSET; x <= right; x += PLACE_STEP) {
      if (clear(x, y)) return { x, y, height: subCanvas.height };
    }
  }
  const height = subCanvas.height + size.height + SUB_CANVAS_INSET + PLACE_GAP;
  return {
    x: subCanvas.x + SUB_CANVAS_INSET,
    y: subCanvas.y + height - size.height - GROWN_PLACE_BOTTOM,
    height,
  };
}

/**
 * The operations that make a Sub-canvas taller, as the design's `grow` does: every Sub-canvas
 * that begins below its bottom edge moves down by as much, with its steps, and so does every
 * loose step below, so nothing is covered. Empty when `height` is the height it has.
 */
export function growSubCanvasOperations(
  board: Pick<Board, "subCanvases" | "boxes" | "steps">,
  id: BoardSubCanvasId,
  height: number,
): ReadonlyArray<BoardEditOperation> {
  const subCanvas = board.subCanvases.find((candidate) => candidate.id === id);
  if (subCanvas === undefined || height === subCanvas.height) return [];
  const bottom = subCanvas.y + subCanvas.height;
  const by = height - subCanvas.height;
  const below = board.subCanvases.filter(
    (candidate) => candidate.id !== id && candidate.y >= bottom - 1,
  );
  return [
    { type: "subCanvas.update", id, height },
    ...below.flatMap((candidate) => moveSubCanvasOperations(board, candidate.id, 0, by)),
    ...boardSteps(board)
      .filter((step) => step.subCanvasId === null && step.y >= bottom - 1)
      .map((step) => placeOperation(step, { x: step.x, y: step.y + by })),
  ];
}

/**
 * R24: the design's place for a step that is added: `freeIn` in the Sub-canvas `into`, `freeOut`
 * near `centre` for null or a Sub-canvas that is gone. Call it when the step is saved, with the
 * Board as it is then: other clients and agents change the Board while the step is written.
 */
export function newStepPlace(
  board: Pick<Board, "subCanvases" | "boxes" | "steps">,
  kind: NewStepKind,
  centre: BoardPoint,
  into: BoardSubCanvasId | null,
): NewStepPlace {
  const size = stepSizeOfKind(kind);
  const subCanvas = board.subCanvases.find((candidate) => candidate.id === into);
  if (subCanvas === undefined) {
    return { at: freePlaceOutside(centre, size, board), subCanvasId: null, before: [] };
  }
  const { height, ...at } = freePlaceInSubCanvas(subCanvas, size, boardSteps(board).map(stepArea));
  return {
    at,
    subCanvasId: subCanvas.id,
    before: growSubCanvasOperations(board, subCanvas.id, height),
  };
}

/** A rectangle of the Board, in Board coordinates. */
export interface BoardArea extends BoardPoint {
  readonly width: number;
  readonly height: number;
}

function overlaps(a: BoardArea, b: BoardArea): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/**
 * Where a new Sub-canvas goes: at `area`, or to the right of whatever is in its way, so it is
 * not drawn over steps that are not part of it.
 */
export function freeArea(area: BoardArea, taken: ReadonlyArray<BoardArea>): BoardPoint {
  let x = area.x;
  for (;;) {
    const inTheWay = taken.filter((other) => overlaps({ ...area, x }, other));
    const next =
      Math.max(...inTheWay.map((other) => other.x + other.width)) + BOARD_KEYBOARD_STEP * 2;
    // The second test is for a place so far from the origin that a step no longer moves it.
    if (inTheWay.length === 0 || next <= x) return { x, y: area.y };
    x = next;
  }
}
