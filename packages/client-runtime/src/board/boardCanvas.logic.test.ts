import { ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  type Board,
  type BoardBox,
  BoardBoxId,
  type BoardStep,
  BoardStepId,
  type BoardSubCanvas,
  BoardSubCanvasId,
} from "@t3tools/contracts/board";
import { applyBoardOperation, EMPTY_BOARD, isBoardBox } from "@t3tools/shared/board";
import { describe, expect, it } from "vite-plus/test";

import {
  arrowKeyStep,
  BOARD_BOX_SIZE,
  type BoardArea,
  boxPositionCentredOn,
  cascadedPositions,
  fitViewport,
  freeArea,
  freePlaceInSubCanvas,
  freePlaceOutside,
  growSubCanvasOperations,
  panToShow,
  INITIAL_BOARD_VIEWPORT,
  lineIsForSubCanvas,
  newStepPlace,
  moveStepOperations,
  moveSubCanvasOperations,
  subCanvasCovers,
  panViewport,
  resizedSubCanvas,
  screenToBoard,
  stepArea,
  stepAt,
  stepSize,
  stepSizeOfKind,
  subCanvasAt,
  subCanvasLocations,
  subCanvasMinSize,
  subCanvasSelectedProject,
  subCanvasUnder,
  viewportShowingNewStep,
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

const trigger = (id: string, x: number, y: number): BoardStep => ({
  kind: "trigger",
  id: BoardStepId.make(id),
  x,
  y,
  subCanvasId: null,
  name: id,
  on: { type: "custom" },
  location: null,
  paused: false,
});

const isOtherStep = (step: BoardBox | BoardStep): step is BoardStep => !isBoardBox(step);

const box = (id: string, x: number, y: number): BoardBox => ({
  id: BoardBoxId.make(id),
  x,
  y,
  prompt: "",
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

describe("the view after a step is added", () => {
  const page = { width: 1000, height: 800 };
  const belowTools = { x: 0, y: 50, width: 1000, height: 750 };
  const size = stepSizeOfKind("trigger");
  const pageCentre = { x: page.width / 2, y: page.height / 2 };
  const centreOf = (area: BoardArea) => ({
    x: area.x + area.width / 2,
    y: area.y + area.height / 2,
  });

  it("R24: a new step wholly in view leaves the view as it is", () => {
    const inside = { x: 100, y: 100, ...size };

    expect(viewportShowingNewStep(INITIAL_BOARD_VIEWPORT, inside, belowTools, page)).toBe(
      INITIAL_BOARD_VIEWPORT,
    );
    // Its edges on the edges of what is in view are still in view.
    expect(viewportShowingNewStep(INITIAL_BOARD_VIEWPORT, belowTools, belowTools, page)).toBe(
      INITIAL_BOARD_VIEWPORT,
    );
  });

  it("R24: a new step under the tools or past an edge comes to the middle of the page", () => {
    const underTools = { x: 100, y: 20, ...size };
    const pastBottom = { x: 100, y: page.height - 20, ...size };
    const pastRight = { x: page.width - 20, y: 100, ...size };
    const pastLeft = { x: -20, y: 100, ...size };

    for (const area of [underTools, pastBottom, pastRight, pastLeft]) {
      const shown = viewportShowingNewStep(INITIAL_BOARD_VIEWPORT, area, belowTools, page);

      expect(shown.zoom).toBe(1);
      expect(screenToBoard(shown, pageCentre)).toEqual(centreOf(area));
    }
  });

  it("R24: a new step out of view is centred at no less than the design's zoom", () => {
    const far = { x: 5000, y: 5000, ...size };

    const shown = viewportShowingNewStep({ x: 0, y: 0, zoom: 0.25 }, far, belowTools, page);

    expect(shown.zoom).toBe(0.8);
    expect(screenToBoard(shown, pageCentre).x).toBeCloseTo(centreOf(far).x);
    expect(screenToBoard(shown, pageCentre).y).toBeCloseTo(centreOf(far).y);
    expect(viewportShowingNewStep({ x: 0, y: 0, zoom: 2 }, far, belowTools, page).zoom).toBe(2);
  });

  it("R24: a new step in view of a view zoomed far out is not zoomed to", () => {
    const zoomedOut = { x: 0, y: 0, zoom: 0.25 };

    expect(viewportShowingNewStep(zoomedOut, { x: 1000, y: 1000, ...size }, belowTools, page)).toBe(
      zoomedOut,
    );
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
    const ci = { ...subCanvas("ci", 0, 0), width: 1000, height: 600 };
    const board = {
      subCanvases: [ci],
      boxes: [box("loose", 1200, 100), { ...box("member", 20, 60), subCanvasId: ci.id }],
      steps: [check("check", 1200, 300)],
    };

    expect(moveStepOperations(board, BoardStepId.make("loose"), -840, 0, true)).toEqual([
      { type: "box.update", id: "loose", x: 360, y: 100, subCanvasId: "ci" },
    ]);
    expect(moveStepOperations(board, BoardStepId.make("member"), 1180, 400, true)).toEqual([
      { type: "box.update", id: "member", x: 1200, y: 460, subCanvasId: null },
    ]);
    expect(moveStepOperations(board, BoardStepId.make("check"), -800, 0, true)).toEqual([
      { type: "step.update", id: "check", x: 400, y: 300, subCanvasId: "ci" },
    ]);
  });

  it("R24: a step dropped with its centre on a Sub-canvas comes to rest inside it", () => {
    const ci = subCanvas("ci", 0, 0);
    const board = { subCanvases: [ci], boxes: [box("loose", 900, 100)], steps: [] };

    // Dropped over the Sub-canvas's top left corner, half outside it.
    expect(moveStepOperations(board, BoardStepId.make("loose"), -960, -150, true)).toEqual([
      { type: "box.update", id: "loose", x: 12, y: 56, subCanvasId: "ci" },
    ]);
  });

  it("R24: a step is not dropped on another step, or partly on a Sub-canvas", () => {
    const ci = subCanvas("ci", 0, 0);
    const board = {
      subCanvases: [ci],
      boxes: [box("loose", 900, 100), box("other", 900, 400)],
      steps: [],
    };

    // Onto the other Box, and within the design's gap of it.
    expect(moveStepOperations(board, BoardStepId.make("loose"), 0, 200, true)).toBeNull();
    expect(moveStepOperations(board, BoardStepId.make("loose"), 0, 120, true)).toBeNull();
    // Its corner on the Sub-canvas, its centre outside it.
    expect(moveStepOperations(board, BoardStepId.make("loose"), -310, 0, true)).toBeNull();
    expect(moveStepOperations(board, BoardStepId.make("loose"), 400, 0, true)).toEqual([
      { type: "box.update", id: "loose", x: 1300, y: 100 },
    ]);
  });

  it("R24: a step is not dropped half out of the Sub-canvas it is part of", () => {
    const ci = subCanvas("ci", 0, 0);
    const board = {
      subCanvases: [ci],
      boxes: [{ ...box("member", 100, 60), subCanvasId: ci.id }],
      steps: [],
    };

    // Its centre is outside and its left part still on the Sub-canvas.
    expect(moveStepOperations(board, BoardStepId.make("member"), 400, 0, true)).toBeNull();
    expect(moveStepOperations(board, BoardStepId.make("member"), 700, 0, true)).toEqual([
      { type: "box.update", id: "member", x: 800, y: 60, subCanvasId: null },
    ]);
  });

  it("R24: what a step already lies on is not in the way of moving it", () => {
    const ci = subCanvas("ci", 0, 0);
    const board = {
      subCanvases: [ci],
      // Two Boxes one over the other, as a Board from before the rule can hold them.
      boxes: [box("under", 900, 100), box("over", 932, 132)],
      steps: [],
    };

    expect(moveStepOperations(board, BoardStepId.make("over"), 16, 0, true)).toEqual([
      { type: "box.update", id: "over", x: 948, y: 132 },
    ]);
  });

  it("a step moved with the keys is not settled, so it can leave its Sub-canvas and pass things", () => {
    const ci = subCanvas("ci", 0, 0);
    const board = {
      subCanvases: [ci],
      boxes: [{ ...box("member", 288, 60), subCanvasId: ci.id }, box("loose", 900, 100)],
      steps: [],
    };

    // At the edge a drop is brought back inside, and the keys go on.
    expect(moveStepOperations(board, BoardStepId.make("member"), 16, 0, true)).toEqual([
      { type: "box.update", id: "member", x: 288, y: 60 },
    ]);
    expect(moveStepOperations(board, BoardStepId.make("member"), 16, 0, false)).toEqual([
      { type: "box.update", id: "member", x: 304, y: 60 },
    ]);
    expect(moveStepOperations(board, BoardStepId.make("member"), 176, 0, false)).toEqual([
      { type: "box.update", id: "member", x: 464, y: 60, subCanvasId: null },
    ]);
    // Partly on the Sub-canvas, which a drop is refused.
    expect(moveStepOperations(board, BoardStepId.make("loose"), -320, 0, false)).toEqual([
      { type: "box.update", id: "loose", x: 580, y: 100 },
    ]);
  });

  it("R24: a Sub-canvas is not put over another Sub-canvas, or over a step that is not part of it", () => {
    const ci = subCanvas("ci", 0, 0);
    const docs = subCanvas("docs", 800, 0);
    const board = {
      subCanvases: [ci, docs],
      boxes: [{ ...box("member", 20, 60), subCanvasId: ci.id }, box("loose", 0, 600)],
      steps: [],
    };
    const movedBy = (dx: number, dy: number) =>
      subCanvasCovers(board, ci.id, { ...ci, x: ci.x + dx, y: ci.y + dy });

    expect(movedBy(0, -300)).toBe(false);
    expect(movedBy(200, 0)).toBe(true);
    // Its own steps go with it, so they are never in its way.
    expect(movedBy(0, 200)).toBe(true);
    expect(subCanvasCovers(board, ci.id, { ...ci, width: ci.width + 200 })).toBe(true);
    expect(subCanvasCovers(board, ci.id, { ...ci, width: ci.width + 40 })).toBe(false);
  });

  it("R24: what a Sub-canvas already covers is not in the way of moving or resizing it", () => {
    const ci = subCanvas("ci", 0, 0);
    // A Box that lies on the Sub-canvas without being part of it.
    const board = { subCanvases: [ci], boxes: [box("over", 500, 100)], steps: [] };

    expect(subCanvasCovers(board, ci.id, { ...ci, width: ci.width - 40 })).toBe(false);
    expect(subCanvasCovers(board, ci.id, { ...ci, x: ci.x + 16 })).toBe(false);
  });

  it("a step moved without leaving its Sub-canvas only changes place", () => {
    const ci = subCanvas("ci", 0, 0);
    const board = {
      subCanvases: [ci],
      boxes: [{ ...box("member", 100, 100), subCanvasId: ci.id }],
      steps: [],
    };

    expect(moveStepOperations(board, BoardStepId.make("member"), 16, 0, true)).toEqual([
      { type: "box.update", id: "member", x: 116, y: 100 },
    ]);
    expect(moveStepOperations(board, BoardStepId.make("member"), 0, 0, true)).toEqual([]);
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

  it("R46: a Trigger is as tall as the design's Start and wider, and is given that room before it is added", () => {
    expect(stepSize(trigger("nightly", 0, 0))).toEqual({ width: 280, height: 62 });
    expect(stepSizeOfKind("trigger")).toEqual({ width: 280, height: 62 });
    expect(stepSizeOfKind("box")).toEqual({ width: 300, height: 176 });
  });

  it("R10: a Line that is being drawn ends on the step under the pointer", () => {
    const board = { boxes: [box("a", 0, 0)], steps: [check("check", 400, 0)] };

    expect(stepAt(board, { x: 10, y: 10 })?.id).toBe("a");
    expect(stepAt(board, { x: 450, y: 50 })?.id).toBe("check");
    expect(stepAt(board, { x: 350, y: 50 })).toBeNull();
  });

  it("R24: a Line let go on empty space was meant for a Sub-canvas only when it came from outside it", () => {
    const ci = subCanvas("ci", 0, 0);
    const docs = subCanvas("docs", 800, 0);
    const inside = { ...check("inside", 20, 60), subCanvasId: ci.id };
    const loose = check("loose", 0, 600);
    const board = { subCanvases: [ci, docs], boxes: [], steps: [inside, loose] };
    const emptyOfCi = { x: 500, y: 300 };

    expect(lineIsForSubCanvas(board, loose.id, emptyOfCi)).toBe(true);
    expect(lineIsForSubCanvas(board, inside.id, { x: 1200, y: 300 })).toBe(true);
    expect(lineIsForSubCanvas(board, inside.id, emptyOfCi)).toBe(false);
    expect(lineIsForSubCanvas(board, loose.id, { x: 500, y: 700 })).toBe(false);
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

  it("R24: a Sub-canvas is resized no smaller than the design allows, and never off its steps", () => {
    const ci = subCanvas("ci", 100, 100);
    const empty = { subCanvases: [ci], boxes: [], steps: [] };
    const filled = {
      ...empty,
      boxes: [{ ...box("build", 500, 300), subCanvasId: ci.id }],
    };

    expect(subCanvasMinSize(empty, ci.id)).toEqual({ width: 620, height: 200 });
    expect(subCanvasMinSize(filled, ci.id)).toEqual({
      width: 500 + BOARD_BOX_SIZE.width + 16 - 100,
      height: 300 + BOARD_BOX_SIZE.height + 14 - 100,
    });
    const min = subCanvasMinSize(empty, ci.id);
    expect(resizedSubCanvas({ width: 700, height: 400 }, 40, -30, min)).toEqual({
      width: 740,
      height: 370,
    });
    expect(resizedSubCanvas({ width: 700, height: 400 }, -5000, -5000, min)).toEqual(min);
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

  it("R2: keyboard focus on something out of view pans just far enough to show it", () => {
    const view = { x: 0, y: 0, width: 800, height: 600 };

    expect(panToShow(view, { x: 100, y: 100, width: 50, height: 50 })).toEqual({ x: 0, y: 0 });
    expect(panToShow(view, { x: 900, y: -40, width: 50, height: 20 })).toEqual({ x: -166, y: 56 });
    expect(panToShow(view, { x: 300, y: 10, width: 2000, height: 20 })).toEqual({ x: -300, y: 6 });
  });

  it("R22: with no limit on the view, a place too far out for a step to move is still answered", () => {
    const far = { x: 1e30, y: 1e30 };

    expect(
      freePlaceOutside(far, BOARD_BOX_SIZE, {
        subCanvases: [],
        boxes: [box("far", far.x, far.y)],
        steps: [],
      }),
    ).toEqual(far);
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

describe("R24: adding a step outside every Sub-canvas", () => {
  const nothing = { subCanvases: [], boxes: [], steps: [] };
  const triggerSize = stepSizeOfKind("trigger");
  // The design's room between two steps, and between a step and a Sub-canvas (poc.html, `freeOut`).
  const FROM_STEPS = 14;
  const FROM_SUB_CANVASES = 16;
  const apart = (a: BoardArea, b: BoardArea, gap: number) =>
    a.x >= b.x + b.width + gap ||
    b.x >= a.x + a.width + gap ||
    a.y >= b.y + b.height + gap ||
    b.y >= a.y + a.height + gap;

  it.each([
    ["a Box on whole units", { x: 500, y: 300 }, "box", { x: 350, y: 212 }],
    ["a Box between two units", { x: 500.4, y: 300.6 }, "box", { x: 350, y: 213 }],
    ["a Box left of and above the origin", { x: -1000, y: -1000 }, "box", { x: -1150, y: -1088 }],
    ["a Trigger", { x: 500, y: 300 }, "trigger", { x: 360, y: 269 }],
  ] as const)("R24: on an empty Board %s is centred on the view", (_what, centre, kind, place) => {
    expect(freePlaceOutside(centre, stepSizeOfKind(kind), nothing)).toEqual(place);
  });

  it("R24: a step keeps its place 14 from a step and 16 from a Sub-canvas, and moves when nearer", () => {
    // A Box centred on the origin covers x -150 to 150 and y -88 to 88.
    const centre = { x: 0, y: 0 };
    const asked = { x: -150, y: -88 };
    const withBox = (x: number) =>
      freePlaceOutside(centre, BOARD_BOX_SIZE, { ...nothing, boxes: [box("other", x, -88)] });
    const withSubCanvas = (x: number) =>
      freePlaceOutside(centre, BOARD_BOX_SIZE, {
        ...nothing,
        subCanvases: [subCanvas("other", x, -88)],
      });

    expect(withBox(150 + FROM_STEPS)).toEqual(asked);
    expect(withBox(150 + FROM_STEPS - 1)).not.toEqual(asked);
    expect(withSubCanvas(150 + FROM_SUB_CANVASES)).toEqual(asked);
    expect(withSubCanvas(150 + FROM_SUB_CANVASES - 1)).not.toEqual(asked);
  });

  it("R24: Boxes added at one place go above it, then below, then to the left, each to the nearest clear place", () => {
    const places: Array<{ x: number; y: number }> = [];
    for (const name of ["first", "above", "below", "left"]) {
      const boxes = places.map((place, index) => box(`${name}-${index}`, place.x, place.y));
      places.push(freePlaceOutside({ x: 150, y: 88 }, BOARD_BOX_SIZE, { ...nothing, boxes }));
    }

    expect(places).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: -192 },
      { x: 0, y: 192 },
      { x: -336, y: 0 },
    ]);
  });

  it.each([
    ["left of", { x: -10, y: 200 }],
    ["right of", { x: 610, y: 200 }],
    ["above", { x: 300, y: -10 }],
    ["below", { x: 300, y: 410 }],
    ["in the corner of", { x: 600, y: 400 }],
    ["in the middle of", { x: 300, y: 200 }],
  ])(
    "R24: with the view centred just %s a Sub-canvas, no step lies partly on it",
    (_where, centre) => {
      const ci = subCanvas("ci", 0, 0);

      for (const kind of ["box", "check", "humanApproval", "start", "trigger"] as const) {
        const size = stepSizeOfKind(kind);
        const place = freePlaceOutside(centre, size, { ...nothing, subCanvases: [ci] });

        expect(apart({ ...place, ...size }, ci, FROM_SUB_CANVASES)).toBe(true);
      }
    },
  );

  it("R24: ten steps added one after another beside a Sub-canvas lie on nothing", () => {
    const ci = subCanvas("ci", 0, 0);
    const placed: Array<BoardBox | BoardStep> = [];
    for (let index = 0; index < 10; index += 1) {
      const isBox = index % 2 === 0;
      const at = freePlaceOutside(
        { x: 640.5, y: 199.5 },
        stepSizeOfKind(isBox ? "box" : "trigger"),
        { subCanvases: [ci], boxes: placed.filter(isBoardBox), steps: placed.filter(isOtherStep) },
      );
      placed.push((isBox ? box : trigger)(`step-${index}`, at.x, at.y));
    }

    const onSomething = placed.filter(
      (step, index) =>
        !apart(stepArea(step), ci, FROM_SUB_CANVASES) ||
        placed.slice(0, index).some((other) => !apart(stepArea(step), stepArea(other), FROM_STEPS)),
    );
    expect(placed).toHaveLength(10);
    expect(onSomething).toEqual([]);
  });

  it("R24: with no clear place near the view, a step goes below everything, at its left edge", () => {
    const everywhere = { ...subCanvas("everywhere", -2000, -2000), width: 4000, height: 4000 };
    const placedOn = (boxes: ReadonlyArray<BoardBox>) =>
      freePlaceOutside({ x: 0, y: 0 }, triggerSize, {
        ...nothing,
        subCanvases: [everywhere],
        boxes,
      });

    expect(placedOn([])).toEqual({ x: -2000, y: 2040 });
    // A Box further left and further down than the Sub-canvas is part of "everything".
    expect(placedOn([box("low", -2500, 3000)])).toEqual({ x: -2500, y: 3000 + 176 + 40 });
  });
});

describe("the place of a step when it is saved", () => {
  const ci = subCanvas("ci", 0, 0);
  const centre = { x: 300, y: 200 };
  const size = stepSizeOfKind("check");
  const overlap = (a: BoardArea, b: BoardArea) =>
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

  it.each([
    ["in its Sub-canvas", ci.id],
    ["outside every Sub-canvas", null],
  ])(
    "R24: %s it does not land on a step another client added while it was written",
    (_where, into) => {
      const board = { ...EMPTY_BOARD, subCanvases: into === null ? [] : [ci] };
      const whenAsked = newStepPlace(board, "check", centre, into);
      const meanwhile = {
        ...check("meanwhile", whenAsked.at.x, whenAsked.at.y),
        subCanvasId: into,
      };

      const whenSaved = newStepPlace({ ...board, steps: [meanwhile] }, "check", centre, into);

      expect(whenSaved.subCanvasId).toBe(into);
      expect(overlap({ ...whenSaved.at, ...size }, stepArea(meanwhile))).toBe(false);
    },
  );

  it("R24: with its Sub-canvas gone it goes outside the others and is part of none", () => {
    const others = { ...EMPTY_BOARD, subCanvases: [subCanvas("docs", 0, 0)] };

    const place = newStepPlace(others, "check", centre, ci.id);

    expect(place.subCanvasId).toBeNull();
    expect(place.before).toEqual([]);
    expect(subCanvasUnder(others.subCanvases, { ...place.at, ...size })).toBeNull();
  });

  it("R24: a Sub-canvas with room stays as it is, and a full one first grows to hold the step", () => {
    const empty = { ...EMPTY_BOARD, subCanvases: [ci] };
    const low = { ...ci, height: 60 };
    const full = { ...EMPTY_BOARD, subCanvases: [low, subCanvas("below", 0, 100)] };

    const { at, before } = newStepPlace(full, "check", centre, low.id);
    const [grown, below] = before.reduce<Board>(
      (board, operation) => applyBoardOperation(board, operation),
      full,
    ).subCanvases;

    expect(newStepPlace(empty, "check", centre, ci.id).before).toEqual([]);
    expect(at.y + size.height).toBeLessThan(grown!.y + grown!.height);
    expect(below!.y).toBeGreaterThan(grown!.y + grown!.height);
  });
});

describe("dropping a Trigger", () => {
  const ci = subCanvas("ci", 0, 0);
  const board = {
    subCanvases: [ci],
    boxes: [box("other", 1300, 100)],
    steps: [trigger("nightly", 900, 100)],
  };
  const droppedAt = (x: number, y: number) =>
    moveStepOperations(board, BoardStepId.make("nightly"), x - 900, y - 100, true);

  it("R24: it rests inside the Sub-canvas its centre is on, and becomes part of it", () => {
    // Its right half would stand out of the Sub-canvas, which ends at 600.
    expect(droppedAt(450, 100)).toEqual([
      { type: "step.update", id: "nightly", x: 308, y: 100, subCanvasId: "ci" },
    ]);
  });

  it("R24: it is refused partly on a Sub-canvas, and within the design's gap of 6 from it", () => {
    expect(droppedAt(500, 100)).toBeNull();
    expect(droppedAt(605, 100)).toBeNull();
    expect(droppedAt(606, 100)).toEqual([{ type: "step.update", id: "nightly", x: 606, y: 100 }]);
  });

  it("R24: it is refused on a step, and within the design's gap of 6 from it", () => {
    expect(droppedAt(1310, 110)).toBeNull();
    // A Trigger is 280 wide, so at 1015 its right edge is 5 from the Box at 1300.
    expect(droppedAt(1015, 100)).toBeNull();
    expect(droppedAt(1014, 100)).toEqual([{ type: "step.update", id: "nightly", x: 1014, y: 100 }]);
  });
});

describe("adding a step to a Sub-canvas", () => {
  const ci = subCanvas("ci", 100, 100);
  const size = { width: 200, height: 62 };

  it("R24: a second Trigger does not fit beside the first, so it goes below it", () => {
    const triggerSize = stepSizeOfKind("trigger");

    const first = freePlaceInSubCanvas(ci, triggerSize, []);
    const second = freePlaceInSubCanvas(ci, triggerSize, [{ ...first, ...triggerSize }]);

    expect(first).toEqual({ x: 120, y: 158, height: 400 });
    expect(second).toEqual({ x: 120, y: 254, height: 400 });
  });

  it("R24: a Sub-canvas with no room for a Trigger grows until it holds one", () => {
    const low = { ...ci, height: 60 };

    const place = freePlaceInSubCanvas(low, stepSizeOfKind("trigger"), []);

    // The design's `freeIn` (poc.html) makes it taller by the Trigger's 62 and 34 more, and puts
    // the Trigger 16 above the new bottom.
    expect(place).toEqual({ x: 120, y: 100 + 156 - 62 - 16, height: 60 + 62 + 34 });
  });

  it.each(["box", "check", "humanApproval", "start", "trigger"] as const)(
    "R24: a %s a full Sub-canvas grows for is 16 above the new bottom and clear of what was there",
    (kind) => {
      const { height } = stepSizeOfKind(kind);
      const everywhere = { x: 100, y: 100, width: 600, height: 400 };

      const place = freePlaceInSubCanvas(ci, stepSizeOfKind(kind), [everywhere]);

      expect(ci.y + place.height - (place.y + height)).toBe(16);
      expect(place.y - (everywhere.y + everywhere.height)).toBe(18);
    },
  );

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

  it("a Sub-canvas is where its Boxes are: each location once, and none for a Box without one", () => {
    const at = (id: string, location: string | null, subCanvasId = ci.id) => ({
      ...box(id, 0, 0),
      subCanvasId,
      location: location === null ? null : ProjectId.make(location),
    });
    const boxes = [
      at("one", "board"),
      at("two", "gamma"),
      at("three", "board"),
      at("four", null),
      { ...at("elsewhere", "other"), subCanvasId: null },
    ];

    expect(subCanvasLocations({ subCanvases: [ci], boxes }, ci.id)).toEqual(["board", "gamma"]);
  });

  it("R32: a Sub-canvas is where the project picked for it is, then where its Boxes are", () => {
    const picked = { ...ci, location: ProjectId.make("board") };
    const empty = { ...box("one", 0, 0), subCanvasId: ci.id, location: null };
    const placed = { ...empty, id: BoardBoxId.make("two"), location: ProjectId.make("gamma") };

    expect(subCanvasLocations({ subCanvases: [picked], boxes: [empty] }, ci.id)).toEqual(["board"]);
    expect(subCanvasLocations({ subCanvases: [picked], boxes: [empty, placed] }, ci.id)).toEqual([
      "board",
      "gamma",
    ]);
    expect(subCanvasLocations({ subCanvases: [ci], boxes: [empty] }, ci.id)).toEqual([]);
  });

  it("R32: the selected project is the one project the Sub-canvas and every Box of it are in", () => {
    const board = ProjectId.make("board");
    const picked = { ...ci, location: board };
    const there = { ...box("one", 0, 0), subCanvasId: ci.id, location: board };
    const nowhere = { ...there, id: BoardBoxId.make("two"), location: null };
    const elsewhere = { ...there, id: BoardBoxId.make("three"), location: ProjectId.make("gamma") };
    const selected = (subCanvases: ReadonlyArray<BoardSubCanvas>, boxes: ReadonlyArray<BoardBox>) =>
      subCanvasSelectedProject({ subCanvases, boxes }, ci.id);

    expect(selected([picked], [there])).toBe(board);
    expect(selected([picked], [])).toBe(board);
    // A Sub-canvas stored before a project was picked for it is where its Boxes are.
    expect(selected([ci], [there])).toBe(board);
    // Not everything is there, so no project is the selected one and picking it still applies.
    expect(selected([picked], [there, nowhere])).toBeNull();
    expect(selected([picked], [there, elsewhere])).toBeNull();
    expect(selected([ci], [])).toBeNull();
  });

  it("a Sub-canvas that grows moves what is below it down, and nothing else", () => {
    const below = subCanvas("below", 100, 500);
    const beside = subCanvas("beside", 800, 100);
    const board = {
      subCanvases: [ci, below, beside],
      boxes: [
        { ...box("in-below", 120, 560), subCanvasId: below.id },
        { ...box("in-beside", 820, 160), subCanvasId: beside.id },
        box("loose-below", 100, 1000),
        box("loose-above", 100, 0),
      ],
      steps: [],
    };

    expect(growSubCanvasOperations(board, ci.id, 500)).toEqual([
      { type: "subCanvas.update", id: "ci", height: 500 },
      { type: "subCanvas.update", id: "below", x: 100, y: 600 },
      { type: "box.update", id: "in-below", x: 120, y: 660 },
      { type: "box.update", id: "loose-below", x: 100, y: 1100 },
    ]);
    expect(growSubCanvasOperations(board, ci.id, ci.height)).toEqual([]);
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
