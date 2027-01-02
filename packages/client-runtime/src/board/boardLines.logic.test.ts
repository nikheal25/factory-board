import {
  type Board,
  type BoardBox,
  BoardDeliveryId,
  type BoardLine,
  BoardLineId,
  type BoardStep,
  BoardStepId,
  BoardSubCanvasId,
  type BoardTrigger,
} from "@t3tools/contracts/board";
import { applyBoardOperations, EMPTY_BOARD, isBoardBox } from "@t3tools/shared/board";
import { describe, expect, it } from "vite-plus/test";

import {
  flipLineOperations,
  lineBetween,
  lineRoute,
  linesBack,
  runCannotAsk,
  stepDeliveries,
  stepName,
} from "./boardLines.logic.ts";

const id = (value: string) => BoardStepId.make(value);
const lineId = (value: string) => BoardLineId.make(value);
const box = (name: string, x = 0, y = 0): BoardBox => ({
  id: id(name),
  x,
  y,
  subCanvasId: null,
  prompt: `${name} prompt\nsecond line`,
  location: null,
  model: null,
  threadId: null,
});
const check = (name: string): BoardStep => ({
  kind: "check",
  id: id(name),
  x: 0,
  y: 0,
  subCanvasId: null,
  question: "Vuln present?",
  model: null,
});
const start = (name: string): BoardStep => ({
  kind: "start",
  id: id(name),
  x: 0,
  y: 0,
  subCanvasId: null,
});
const trigger = (name: string): BoardTrigger => ({
  kind: "trigger",
  id: id(name),
  x: 0,
  y: 0,
  subCanvasId: null,
  name: "New PR",
  on: { type: "custom" },
  location: null,
  paused: false,
});
const humanApproval = (name: string): BoardStep => ({
  kind: "humanApproval",
  id: id(name),
  x: 0,
  y: 0,
  subCanvasId: null,
  text: "Ship it?",
  approved: false,
});
const line = (name: string, from: string, to: string, branch?: "yes" | "no"): BoardLine => ({
  id: lineId(name),
  from: id(from),
  to: id(to),
  ...(branch === undefined ? {} : { branch }),
});
const board = (
  boxes: Array<BoardBox>,
  steps: Array<BoardStep>,
  lines: Array<BoardLine>,
): Board => ({ ...EMPTY_BOARD, boxes, steps, lines });

describe("a run that reaches a Human approval", () => {
  const approval: BoardStep = {
    kind: "humanApproval",
    id: id("approve"),
    x: 0,
    y: 0,
    subCanvasId: null,
    text: "Ship it?",
    approved: false,
  };

  it("R12: it cannot ask the owner while T3 Code's workflows are off, and says so before it runs", () => {
    expect(runCannotAsk([box("build"), approval], false)).toBe(true);
    expect(runCannotAsk([box("build"), approval], true)).toBe(false);
    expect(runCannotAsk([box("build"), check("valid")], false)).toBe(false);
  });
});

describe("drawing a Line", () => {
  const drawn = board([box("a"), box("b")], [check("check"), start("start")], []);

  it("R10: a drag from one Box to another makes a Line between them", () => {
    expect(lineBetween(drawn, id("a"), id("b"), lineId("l1"))).toEqual(line("l1", "a", "b"));
  });

  it("R11: the first Line drawn from a Check is its yes, and the next its no", () => {
    const yes = lineBetween(drawn, id("check"), id("a"), lineId("l1"));
    const withYes = board(drawn.boxes.slice(), drawn.steps.slice(), yes === null ? [] : [yes]);
    const no = lineBetween(withYes, id("check"), id("b"), lineId("l2"));
    const withBoth = board(drawn.boxes.slice(), drawn.steps.slice(), [
      line("l1", "check", "a", "yes"),
      line("l2", "check", "b", "no"),
    ]);

    expect(yes?.branch).toBe("yes");
    expect(no?.branch).toBe("no");
    expect(lineBetween(withBoth, id("check"), id("start"), lineId("l3"))).toBeNull();
  });

  it("no Line is made to the same step, to a Start, or where one already is", () => {
    const joined = board(drawn.boxes.slice(), drawn.steps.slice(), [line("l1", "a", "b")]);

    expect(lineBetween(drawn, id("a"), id("a"), lineId("l1"))).toBeNull();
    expect(lineBetween(drawn, id("a"), id("start"), lineId("l1"))).toBeNull();
    expect(lineBetween(joined, id("a"), id("b"), lineId("l2"))).toBeNull();
    expect(lineBetween(drawn, id("a"), id("gone"), lineId("l1"))).toBeNull();
  });

  it("every Line this makes is one the Board takes", () => {
    const made = lineBetween(drawn, id("check"), id("a"), lineId("l1"));
    const applied = applyBoardOperations(
      drawn,
      made === null ? [] : [{ type: "line.add", line: made }],
    );

    expect(applied.applied).toEqual([true]);
  });
});

describe("a Trigger's Lines", () => {
  const steps = {
    Box: box,
    Check: check,
    "Human approval": humanApproval,
    Start: start,
    Trigger: trigger,
  } as const;
  type Kind = keyof typeof steps;
  const kinds = Object.keys(steps) as ReadonlyArray<Kind>;
  const withSteps = (...placed: ReadonlyArray<BoardBox | BoardStep>) =>
    board(
      placed.filter(isBoardBox),
      placed.filter((step): step is BoardStep => !isBoardBox(step)),
      [],
    );
  const pairs = kinds.flatMap((from) => kinds.map((to) => [from, to] as const));

  it.each(pairs)(
    "R10, R39: the Board takes the Line drawn from a %s to a %s, or none is drawn",
    (from, to) => {
      const placed = withSteps(steps[from]("from"), steps[to]("to"));

      const made = lineBetween(placed, id("from"), id("to"), lineId("l1"));
      const asked = applyBoardOperations(placed, [
        { type: "line.add", line: made ?? line("l1", "from", "to") },
      ]);

      expect(made !== null).toBe(to !== "Start" && to !== "Trigger");
      expect(asked.board.lines).toEqual(made === null ? [] : [made]);
    },
  );

  it.each([
    ["of a Sub-canvas", "review"],
    ["of another Sub-canvas", "changelog"],
    ["of no Sub-canvas", "notify"],
  ])("R38: a Trigger that leads to two steps also leads to one %s", (_where, to) => {
    const inside = (name: string, subCanvas: string) => ({
      ...box(name),
      subCanvasId: BoardSubCanvasId.make(subCanvas),
    });
    const placed = [inside("review", "ci"), inside("changelog", "docs"), box("notify")];
    const joined = {
      ...withSteps(trigger("new-pr"), ...placed),
      lines: placed
        .filter((step) => step.id !== to)
        .map((step) => line(`to-${step.id}`, "new-pr", step.id)),
    };

    expect(joined.lines).toHaveLength(2);
    expect(lineBetween(joined, id("new-pr"), id(to), lineId("l3"))).toEqual(
      line("l3", "new-pr", to),
    );
  });

  it("R38: a step one Trigger leads to still takes the Line of another", () => {
    const joined = {
      ...withSteps(trigger("new-pr"), trigger("nightly"), box("review")),
      lines: [line("l1", "new-pr", "review")],
    };

    expect(lineBetween(joined, id("nightly"), id("review"), lineId("l2"))).toEqual(
      line("l2", "nightly", "review"),
    );
  });

  it.each([false, true])(
    "R36: a Trigger whose pause is %s is joined once to each step, and never to one that is gone",
    (paused) => {
      const joined = {
        ...withSteps({ ...trigger("nightly"), paused }, box("review"), box("post")),
        lines: [line("l1", "nightly", "review")],
      };
      const drawnTo = (to: string) => lineBetween(joined, id("nightly"), id(to), lineId("l2"));

      expect(drawnTo("post")).toEqual(line("l2", "nightly", "post"));
      expect(drawnTo("review")).toBeNull();
      expect(drawnTo("gone")).toBeNull();
      expect(drawnTo("nightly")).toBeNull();
      expect(lineBetween(joined, id("gone"), id("review"), lineId("l2"))).toBeNull();
    },
  );

  it("R10: in a loop a Trigger starts, the Line back is the loop's and not the Trigger's", () => {
    const loop = board(
      // The Trigger leads into the lower Box, so the loop is walked from there and not from the top.
      [box("fix", 0, 0), box("review", 0, 400)],
      [trigger("new-pr")],
      [
        line("fixed", "fix", "review"),
        line("again", "review", "fix"),
        line("starts", "new-pr", "review"),
      ],
    );

    expect([...linesBack(loop)]).toEqual(["fixed"]);
  });
});

describe("a Check's Lines", () => {
  it("R11: a click on a Line's answer switches it between yes and no", () => {
    const one = board([box("a")], [check("check")], [line("l1", "check", "a", "yes")]);

    const flipped = applyBoardOperations(one, flipLineOperations(one, lineId("l1"))).board;

    expect(flipped.lines).toEqual([line("l1", "check", "a", "no")]);
  });

  it("R11: when the Check has both Lines they change places, so it keeps one of each", () => {
    const both = board(
      [box("a"), box("b")],
      [check("check")],
      [line("l1", "check", "a", "yes"), line("l2", "check", "b", "no")],
    );

    const flipped = applyBoardOperations(both, flipLineOperations(both, lineId("l1"))).board;

    expect(flipped.lines).toEqual([
      line("l1", "check", "a", "no"),
      line("l2", "check", "b", "yes"),
    ]);
  });

  it("a Line that leaves a Box has no answer to switch", () => {
    const plain = board([box("a"), box("b")], [], [line("l1", "a", "b")]);

    expect(flipLineOperations(plain, lineId("l1"))).toEqual([]);
  });
});

describe("how a Line is drawn", () => {
  it("R10: a Line back is the Line that closes a loop", () => {
    const loop = board(
      [box("fix", 0, 0), box("review", 400, 0), box("ship", 800, 0)],
      [],
      [
        line("forward", "fix", "review"),
        line("back", "review", "fix"),
        line("on", "review", "ship"),
      ],
    );

    expect([...linesBack(loop)]).toEqual(["back"]);
  });

  it("a Line leaves the side of a step that faces the next one", () => {
    const a = { x: 0, y: 0, width: 300, height: 176 };
    const right = lineRoute(a, { x: 500, y: 0, width: 300, height: 176 }, false);
    const below = lineRoute(a, { x: 0, y: 400, width: 300, height: 176 }, false);

    expect(right.path.startsWith("M300 88C")).toBe(true);
    expect(right.path.endsWith(" 500 88")).toBe(true);
    expect(right.middle).toEqual({ x: 400, y: 88 });
    // The arrowhead's tip is where the Line arrives, and it points into the step.
    expect(right.arrow).toBe("500,88 491,92.5 491,83.5");
    expect(below.path.startsWith("M150 176C")).toBe(true);
    expect(below.path.endsWith(" 150 400")).toBe(true);
  });

  it("a Line back bows out around the steps it goes back past", () => {
    const later = { x: 500, y: 0, width: 300, height: 176 };
    const earlier = { x: 0, y: 0, width: 300, height: 176 };

    const back = lineRoute(later, earlier, true);

    // Out of the top of one step and into the top of the other, above both.
    expect(back.path.startsWith("M650 0C")).toBe(true);
    expect(back.path.endsWith(" 150 0")).toBe(true);
    expect(back.middle.y).toBeLessThan(0);
  });
});

describe("what a step shows", () => {
  it("R10: a step shows the OUTPUT it is taking and the last one T3 Code could not take", () => {
    const deliveries = [
      { id: BoardDeliveryId.make("d1"), to: id("a"), text: "one", from: null, failed: "No model" },
      { id: BoardDeliveryId.make("d2"), to: id("a"), text: "two", from: null },
      { id: BoardDeliveryId.make("d3"), to: id("b"), text: "three", from: null },
    ];

    expect(stepDeliveries(deliveries, id("a")).arriving?.id).toBe("d2");
    expect(stepDeliveries(deliveries, id("a")).failed?.failed).toBe("No model");
    expect(stepDeliveries(deliveries, id("c"))).toEqual({
      arriving: undefined,
      failed: undefined,
    });
  });

  it("a step is named by what it holds", () => {
    expect(stepName(box("build"))).toBe("build prompt");
    expect(stepName(check("check"))).toBe("Vuln present?");
    expect(stepName(start("start"))).toBe("");
    expect(stepName(trigger("new-pr"))).toBe("New PR");
  });
});
