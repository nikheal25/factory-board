import {
  type BoardBox,
  BoardBoxId,
  type BoardStep,
  BoardStepId,
  type BoardSubCanvas,
  BoardSubCanvasId,
} from "@t3tools/contracts/board";
import { describe, expect, it } from "vite-plus/test";

import {
  arrowKeyStep,
  BOARD_BOX_SIZE,
  boxPositionCentredOn,
  cascadedPositions,
  fitViewport,
  freeArea,
  freePlaceInSubCanvas,
  freePosition,
  panToShow,
  INITIAL_BOARD_VIEWPORT,
  moveStepOperations,
  moveSubCanvasOperations,
  panViewport,
  resizedSubCanvas,
  screenToBoard,
  stepArea,
  stepAt,
  stepSize,
  subCanvasAt,
  subCanvasUnder,
  wheelViewport,
  zoomViewport,
} from "./boardCanvas.logic.ts";

const subCanvas = (id: string, x: number, y: number): BoardSubCanvas => ({
  id: BoardSubCanvasId.make(id),
  name: id,
  x,
  y,
  width: 600,
  height: 400,
  colour: null,
});

const check = (id: string, x: number, y: number): BoardStep => ({
  kind: "check",
  id: BoardStepId.make(id),
  x,
  y,
  subCanvasId: null,
  question: "Ok?",
  model: null,
});

const box = (id: string, x: number, y: number): BoardBox => ({
  id: BoardBoxId.make(id),
  x,
  y,
  prompt: "",
  skill: null,
  location: null,
  model: null,
  threadId: null,
  subCanvasId: null,
});

describe("the Board's viewport", () => {
  it("R2: panning moves the view and leaves Board coordinates alone", () => {
    const panned = panViewport(INITIAL_BOARD_VIEWPORT, 30, -10);

    expect(panned).toEqual({ x: 30, y: -10, zoom: 1 });
    expect(screenToBoard(panned, { x: 30, y: -10 })).toEqual({ x: 0, y: 0 });
  });

  it("R2: zooming keeps the Board point under the pointer where it is", () => {
    const viewport = { x: 40, y: 20, zoom: 1 };
    const pointer = { x: 240, y: 120 };
    const before = screenToBoard(viewport, pointer);

    const zoomed = zoomViewport(viewport, pointer, 2);

    expect(zoomed.zoom).toBe(2);
    expect(screenToBoard(zoomed, pointer)).toEqual(before);
  });

  it("R22: zoom has no smallest or largest value", () => {
    const origin = { x: 0, y: 0 };

    expect(zoomViewport(INITIAL_BOARD_VIEWPORT, origin, 0.001).zoom).toBe(0.001);
    expect(zoomViewport(INITIAL_BOARD_VIEWPORT, origin, 5000).zoom).toBe(5000);
  });

  it("R2: a zoom that would draw the Board at no size is ignored", () => {
    const origin = { x: 0, y: 0 };

    expect(zoomViewport(INITIAL_BOARD_VIEWPORT, origin, 0)).toBe(INITIAL_BOARD_VIEWPORT);
    expect(zoomViewport(INITIAL_BOARD_VIEWPORT, origin, Number.NaN)).toBe(INITIAL_BOARD_VIEWPORT);
  });

  it("R2: scrolling pans, and Shift makes a vertical wheel pan sideways", () => {
    const wheel = {
      deltaX: 0,
      deltaY: 40,
      deltaMode: 0,
      zoomKey: false,
      shiftKey: false,
      point: { x: 0, y: 0 },
    };

    expect(wheelViewport(INITIAL_BOARD_VIEWPORT, wheel)).toEqual({ x: 0, y: -40, zoom: 1 });
    expect(wheelViewport(INITIAL_BOARD_VIEWPORT, { ...wheel, shiftKey: true })).toEqual({
      x: -40,
      y: 0,
      zoom: 1,
    });
    // A wheel that reports lines moves by lines, not by single pixels.
    expect(wheelViewport(INITIAL_BOARD_VIEWPORT, { ...wheel, deltaY: 3, deltaMode: 1 }).y).toBe(
      -48,
    );
  });

  it("R2: scrolling with Ctrl or Cmd, or pinching, zooms towards the pointer", () => {
    const point = { x: 300, y: 200 };
    const pinch = { deltaX: 0, deltaY: -100, deltaMode: 0, zoomKey: true, shiftKey: false, point };
    const before = screenToBoard(INITIAL_BOARD_VIEWPORT, point);

    const zoomedIn = wheelViewport(INITIAL_BOARD_VIEWPORT, pinch);
    const back = wheelViewport(zoomedIn, { ...pinch, deltaY: 100 });

    expect(zoomedIn.zoom).toBeGreaterThan(1);
    expect(screenToBoard(zoomedIn, point).x).toBeCloseTo(before.x);
    expect(screenToBoard(zoomedIn, point).y).toBeCloseTo(before.y);
    expect(back.zoom).toBeCloseTo(1);
  });

  it("R2: arrow keys move by one step and other keys do not move", () => {
    expect(arrowKeyStep("ArrowLeft")).toEqual({ x: -16, y: 0 });
    expect(arrowKeyStep("ArrowDown")).toEqual({ x: 0, y: 16 });
    expect(arrowKeyStep("Enter")).toBeNull();
  });
});

describe("Boxes and Sub-canvases", () => {
  it("a step dropped with its centre over a Sub-canvas becomes part of it", () => {
    const subCanvases = [subCanvas("ci", 0, 0)];

    expect(subCanvasUnder(subCanvases, stepArea(box("inside", 100, 100)))?.id).toBe("ci");
    expect(subCanvasUnder(subCanvases, stepArea(box("outside", 700, 100)))).toBeNull();
    // Its corner is over the Sub-canvas but its centre is not.
    expect(subCanvasUnder(subCanvases, stepArea(box("edge", 600 - 10, 100)))).toBeNull();
  });

  it("a step dragged into a Sub-canvas is stored as part of it, and one dragged out is not", () => {
    const ci = subCanvas("ci", 0, 0);
    const board = {
      subCanvases: [ci],
      boxes: [box("loose", 900, 100), { ...box("member", 100, 100), subCanvasId: ci.id }],
      steps: [check("check", 900, 300)],
    };

    expect(moveStepOperations(board, BoardStepId.make("loose"), -800, 0)).toEqual([
      { type: "box.update", id: "loose", x: 100, y: 100, subCanvasId: "ci" },
    ]);
    expect(moveStepOperations(board, BoardStepId.make("member"), 800, 0)).toEqual([
      { type: "box.update", id: "member", x: 900, y: 100, subCanvasId: null },
    ]);
    expect(moveStepOperations(board, BoardStepId.make("check"), -800, 0)).toEqual([
      { type: "step.update", id: "check", x: 100, y: 300, subCanvasId: "ci" },
    ]);
  });

  it("a step moved without leaving its Sub-canvas only changes place", () => {
    const ci = subCanvas("ci", 0, 0);
    const board = {
      subCanvases: [ci],
      boxes: [{ ...box("member", 100, 100), subCanvasId: ci.id }],
      steps: [],
    };

    expect(moveStepOperations(board, BoardStepId.make("member"), 16, 0)).toEqual([
      { type: "box.update", id: "member", x: 116, y: 100 },
    ]);
    expect(moveStepOperations(board, BoardStepId.make("member"), 0, 0)).toEqual([]);
  });

  it("each kind of step is drawn at the design's size", () => {
    expect(stepSize(box("box", 0, 0))).toEqual({ width: 300, height: 176 });
    expect(stepSize(check("check", 0, 0))).toEqual({ width: 112, height: 112 });
    expect(
      stepSize({ ...check("human", 0, 0), kind: "humanApproval", text: "", approved: false }),
    ).toEqual({ width: 216, height: 100 });
    expect(
      stepSize({ kind: "start", id: BoardStepId.make("s"), x: 0, y: 0, subCanvasId: null }),
    ).toEqual({ width: 200, height: 62 });
  });

  it("R10: a Line that is being drawn ends on the step under the pointer", () => {
    const board = { boxes: [box("a", 0, 0)], steps: [check("check", 400, 0)] };

    expect(stepAt(board, { x: 10, y: 10 })?.id).toBe("a");
    expect(stepAt(board, { x: 450, y: 50 })?.id).toBe("check");
    expect(stepAt(board, { x: 350, y: 50 })).toBeNull();
  });

  it("R3: where two Sub-canvases overlap, the one drawn on top holds the point", () => {
    const subCanvases = [subCanvas("under", 0, 0), subCanvas("over", 300, 0)];

    expect(subCanvasAt(subCanvases, { x: 400, y: 50 })?.id).toBe("over");
    expect(subCanvasAt(subCanvases, { x: 100, y: 50 })?.id).toBe("under");
    expect(subCanvasAt(subCanvases, { x: 2000, y: 50 })).toBeNull();
  });

  it("R3: moving a Sub-canvas moves the steps that are part of it and no others", () => {
    const ci = subCanvas("ci", 0, 0);
    const board = {
      subCanvases: [ci],
      // Being drawn over a Sub-canvas does not make a step part of it.
      boxes: [{ ...box("member", 100, 100), subCanvasId: ci.id }, box("over", 200, 200)],
      steps: [{ ...check("check", 300, 100), subCanvasId: ci.id }],
    };

    const operations = moveSubCanvasOperations(board, BoardSubCanvasId.make("ci"), 50, -20);

    expect(operations).toEqual([
      { type: "subCanvas.update", id: "ci", x: 50, y: -20 },
      { type: "box.update", id: "member", x: 150, y: 80 },
      { type: "step.update", id: "check", x: 350, y: 80 },
    ]);
  });

  it("R3: a move of no distance sends nothing", () => {
    const board = {
      subCanvases: [subCanvas("ci", 0, 0)],
      boxes: [box("inside", 100, 100)],
      steps: [],
    };

    expect(moveSubCanvasOperations(board, BoardSubCanvasId.make("ci"), 0, 0)).toEqual([]);
  });

  it("R3: a Sub-canvas cannot be resized to nothing", () => {
    expect(resizedSubCanvas({ width: 600, height: 400 }, 40, -30)).toEqual({
      width: 640,
      height: 370,
    });
    expect(resizedSubCanvas({ width: 600, height: 400 }, -5000, -5000)).toEqual({
      width: 1,
      height: 1,
    });
  });

  it("R15: a chat dropped at a point becomes a Box centred on that point", () => {
    const position = boxPositionCentredOn({ x: 500, y: 300 });

    expect(position).toEqual({
      x: 500 - BOARD_BOX_SIZE.width / 2,
      y: 300 - BOARD_BOX_SIZE.height / 2,
    });
  });

  it("R15: chats dropped together do not land on top of one another", () => {
    const positions = cascadedPositions({ x: 10, y: 10 }, 3);

    expect(new Set(positions.map((point) => `${point.x},${point.y}`)).size).toBe(3);
    expect(positions[0]).toEqual({ x: 10, y: 10 });
  });

  it("R7: a Box added from the toolbar does not hide the Box added before it", () => {
    const first = freePosition({ x: 10, y: 10 }, []);
    const second = freePosition({ x: 10, y: 10 }, [first]);
    const third = freePosition({ x: 10, y: 10 }, [first, second]);

    expect(first).toEqual({ x: 10, y: 10 });
    expect(new Set([first, second, third].map((point) => `${point.x},${point.y}`)).size).toBe(3);
  });

  it("R2: keyboard focus on something out of view pans just far enough to show it", () => {
    const view = { x: 0, y: 0, width: 800, height: 600 };

    expect(panToShow(view, { x: 100, y: 100, width: 50, height: 50 })).toEqual({ x: 0, y: 0 });
    expect(panToShow(view, { x: 900, y: -40, width: 50, height: 20 })).toEqual({ x: -166, y: 56 });
    expect(panToShow(view, { x: 300, y: 10, width: 2000, height: 20 })).toEqual({ x: -300, y: 6 });
  });

  it("R22: with no limit on the view, a place too far out for a step to move is still answered", () => {
    const far = { x: 1e30, y: 1e30 };

    expect(freePosition(far, [far])).toEqual(far);
    expect(
      freeArea({ ...far, width: 10, height: 10 }, [{ ...far, width: 10, height: 10 }]),
    ).toEqual(far);
  });

  it("R3: a new Sub-canvas is not laid over a Box, so it takes no Box of another Sub-canvas", () => {
    const existing = subCanvas("existing", 0, 0);
    const inside = box("inside", 100, 100);
    const wanted = { x: 40, y: 40, width: 600, height: 400 };

    const position = freeArea(wanted, [existing, { ...inside, ...BOARD_BOX_SIZE }]);
    const added: BoardSubCanvas = { ...subCanvas("added", position.x, position.y) };

    expect(freeArea(wanted, [])).toEqual({ x: 40, y: 40 });
    expect(position.x).toBeGreaterThanOrEqual(existing.x + existing.width);
    expect(subCanvasUnder([existing, added], stepArea(inside))?.id).toBe(existing.id);
  });
});

describe("adding a step to a Sub-canvas", () => {
  const ci = subCanvas("ci", 100, 100);
  const size = { width: 200, height: 62 };

  it("a step added to a Sub-canvas goes inside it, clear of the steps already there", () => {
    const first = freePlaceInSubCanvas(ci, size, []);
    const second = freePlaceInSubCanvas(ci, size, [{ ...first, ...size }]);

    expect(first).toEqual({ x: 120, y: 158, height: 400 });
    expect(second.y).toBe(first.y);
    expect(second.x).toBeGreaterThanOrEqual(first.x + size.width + 14);
    expect(subCanvasUnder([ci], { ...second, ...size })?.id).toBe("ci");
  });

  it("a full Sub-canvas grows downwards to hold the step", () => {
    const full = [{ x: 100, y: 100, width: 600, height: 400 }];

    const place = freePlaceInSubCanvas(ci, size, full);

    expect(place.height).toBeGreaterThan(ci.height);
    expect(place.y + size.height).toBeLessThan(ci.y + place.height);
    expect(place.y).toBeGreaterThanOrEqual(ci.y + ci.height);
  });
});

describe("Fit", () => {
  it("R2: Fit shows everything on the Board, centred, and never enlarges it past 100%", () => {
    const page = { width: 1000, height: 600 };
    const small = fitViewport([{ x: 100, y: 100, width: 300, height: 176 }], page);
    const large = fitViewport(
      [
        { x: 0, y: 0, width: 300, height: 176 },
        { x: 3700, y: 2000, width: 300, height: 176 },
      ],
      page,
    );

    expect(small.zoom).toBe(1);
    expect(screenToBoard(small, { x: 500, y: 300 })).toEqual({ x: 250, y: 188 });
    expect(large.zoom).toBeLessThan(1);
    expect(screenToBoard(large, { x: 500, y: 300 }).x).toBeCloseTo(2000);
    expect(screenToBoard(large, { x: 500, y: 300 }).y).toBeCloseTo(1088);
    expect(fitViewport([], page)).toBe(INITIAL_BOARD_VIEWPORT);
  });
});
