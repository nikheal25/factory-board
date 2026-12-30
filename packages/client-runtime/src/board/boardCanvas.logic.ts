import type {
  Board,
  BoardBox,
  BoardOperation,
  BoardSubCanvas,
  BoardSubCanvasId,
} from "@t3tools/contracts/board";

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
 * A Box is drawn at one size, so "inside a Sub-canvas" has one meaning for every client. Size is
 * not a Box property (ticket 02: a Box has a prompt, a skill, a location and a model).
 */
export const BOARD_BOX_SIZE = { width: 288, height: 176 } as const;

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
 * The Sub-canvas a Box is in: the one its centre is over. A Box is in a Sub-canvas because of
 * where it is, so what the owner sees and what the Board knows cannot differ.
 */
export function subCanvasOfBox(
  subCanvases: ReadonlyArray<BoardSubCanvas>,
  box: Pick<BoardBox, "x" | "y">,
): BoardSubCanvas | null {
  return subCanvasAt(subCanvases, {
    x: box.x + BOARD_BOX_SIZE.width / 2,
    y: box.y + BOARD_BOX_SIZE.height / 2,
  });
}

/** The top-left corner that puts a Box's centre on a point. */
export function boxPositionCentredOn(point: BoardPoint): BoardPoint {
  return { x: point.x - BOARD_BOX_SIZE.width / 2, y: point.y - BOARD_BOX_SIZE.height / 2 };
}

/**
 * The operations that move a Sub-canvas by a distance. Its Boxes go with it (R3: a Sub-canvas is a
 * group of Boxes), as the contents of an Excalidraw frame do.
 */
export function moveSubCanvasOperations(
  board: Pick<Board, "subCanvases" | "boxes">,
  id: BoardSubCanvasId,
  dx: number,
  dy: number,
): ReadonlyArray<BoardOperation> {
  const subCanvas = board.subCanvases.find((candidate) => candidate.id === id);
  if (subCanvas === undefined || (dx === 0 && dy === 0)) return [];
  return [
    { type: "subCanvas.update", id, x: subCanvas.x + dx, y: subCanvas.y + dy },
    ...board.boxes
      .filter((box) => subCanvasOfBox(board.subCanvases, box)?.id === id)
      .map((box): BoardOperation => ({
        type: "box.update",
        id: box.id,
        x: box.x + dx,
        y: box.y + dy,
      })),
  ];
}

/**
 * A Sub-canvas's size after a drag of its corner. It stays an area, so neither side reaches zero;
 * no other size is refused (R22).
 */
export function resizedSubCanvas(
  subCanvas: Pick<BoardSubCanvas, "width" | "height">,
  dx: number,
  dy: number,
): { readonly width: number; readonly height: number } {
  return {
    width: Math.max(1, subCanvas.width + dx),
    height: Math.max(1, subCanvas.height + dy),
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

/**
 * Where a Box added from the toolbar goes: `point`, or the first step down and to the right of
 * it at which no other Box already starts, so it does not hide the Box added before it.
 */
export function freePosition(point: BoardPoint, taken: ReadonlyArray<BoardPoint>): BoardPoint {
  let candidate = point;
  while (taken.some((other) => other.x === candidate.x && other.y === candidate.y)) {
    const next = {
      x: candidate.x + BOARD_KEYBOARD_STEP * 2,
      y: candidate.y + BOARD_KEYBOARD_STEP * 2,
    };
    // So far from the origin that a step is below what a number can hold: there is no next place.
    if (next.x === candidate.x && next.y === candidate.y) break;
    candidate = next;
  }
  return candidate;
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
 * Where a new Sub-canvas goes: at `area`, or to the right of whatever is in its way. A Box belongs
 * to the Sub-canvas it lies in (R3), so a new Sub-canvas laid over Boxes would take them.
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
