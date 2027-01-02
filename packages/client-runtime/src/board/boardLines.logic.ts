import type {
  Board,
  BoardBox,
  BoardDelivery,
  BoardEditOperation,
  BoardLine,
  BoardLineId,
  BoardStep,
  BoardStepId,
} from "@t3tools/contracts/board";
import { beginsFlow, boardStep, isBoardBox } from "@t3tools/shared/board";

import { type BoardArea, type BoardPoint, boardSteps } from "./boardCanvas.logic.ts";

// How Lines are drawn and made. The rules the Board holds a Line to are the reducer's
// (packages/shared/src/board.ts); these are the design's choices on top of them
// (docs/factory-board/poc.html, `connect`, `route` and `backSet`).

/**
 * R12: whether a run that reaches `steps` reaches a Human approval that cannot ask the owner,
 * because T3 Code's workflows, which it asks with, are off on the Board's server.
 */
export function runCannotAsk(
  steps: ReadonlyArray<BoardBox | BoardStep>,
  workflowsEnabled: boolean,
): boolean {
  return (
    !workflowsEnabled && steps.some((step) => !isBoardBox(step) && step.kind === "humanApproval")
  );
}

/**
 * The Line a drag from one step to another makes, as the design's `connect` does: the first Line
 * from a Check is its yes, the next its no. Null when the Board takes no such Line: the same
 * step, two steps already joined that way, a Start or a Trigger as the end, or a Check that has
 * both Lines.
 */
export function lineBetween(
  board: Pick<Board, "boxes" | "steps" | "lines">,
  from: BoardStepId,
  to: BoardStepId,
  id: BoardLineId,
): BoardLine | null {
  const source = boardStep(board, from);
  const target = boardStep(board, to);
  if (source === undefined || target === undefined || from === to) return null;
  if (beginsFlow(target)) return null;
  const leaving = board.lines.filter((line) => line.from === from);
  if (leaving.some((line) => line.to === to)) return null;
  if (isBoardBox(source) || source.kind !== "check") return { id, from, to };
  const branch = (["yes", "no"] as const).find(
    (candidate) => !leaving.some((line) => line.branch === candidate),
  );
  return branch === undefined ? null : { id, from, to, branch };
}

/**
 * The operations that switch a Check's Line between yes and no, as a click on its label does in
 * the design. When the Check has a Line for the other answer, the two change places, so the
 * Check keeps one Line for each.
 */
export function flipLineOperations(
  board: Pick<Board, "lines">,
  id: BoardLineId,
): ReadonlyArray<BoardEditOperation> {
  const line = board.lines.find((candidate) => candidate.id === id);
  if (line?.branch === undefined) return [];
  const flipped = line.branch === "yes" ? "no" : "yes";
  const other = board.lines.find(
    (candidate) => candidate.from === line.from && candidate.branch === flipped,
  );
  return [
    { type: "line.remove", id: line.id },
    ...(other === undefined ? [] : [{ type: "line.remove" as const, id: other.id }]),
    { type: "line.add", line: { ...line, branch: flipped } },
    ...(other === undefined
      ? []
      : [{ type: "line.add" as const, line: { ...other, branch: line.branch } }]),
  ];
}

/**
 * The Lines that close a loop: each is a Line back (R10), which the design draws dashed and
 * routes around the steps. A walk from the steps no Line points to, then from the rest top to
 * bottom, marks every Line that returns to a step the walk is still inside.
 */
export function linesBack(
  board: Pick<Board, "boxes" | "steps" | "lines">,
): ReadonlySet<BoardLineId> {
  const back = new Set<BoardLineId>();
  const state = new Map<BoardStepId, "open" | "done">();
  const visit = (id: BoardStepId) => {
    state.set(id, "open");
    for (const line of board.lines) {
      if (line.from !== id) continue;
      const seen = state.get(line.to);
      if (seen === "open") back.add(line.id);
      else if (seen === undefined) visit(line.to);
    }
    state.set(id, "done");
  };
  const steps = boardSteps(board);
  const pointedTo = new Set(board.lines.map((line) => line.to));
  for (const step of steps) {
    if (!pointedTo.has(step.id) && !state.has(step.id)) visit(step.id);
  }
  for (const step of [...steps].sort((a, b) => a.y - b.y || a.x - b.x)) {
    if (!state.has(step.id)) visit(step.id);
  }
  return back;
}

/**
 * A Line as it is drawn, in Board coordinates: an SVG path, the points of the arrowhead at its
 * end, and the point its label sits at.
 */
export interface BoardLineRoute {
  readonly path: string;
  readonly arrow: string;
  readonly middle: BoardPoint;
}

// The arrowhead's length and half its width, in Board units.
const ARROW_LENGTH = 9;
const ARROW_HALF_WIDTH = 4.5;

/** The arrowhead whose tip is at `tip`, pointing the way `heading` (a unit vector) goes. */
function arrowAt(tip: BoardPoint, heading: BoardPoint): string {
  const base = { x: tip.x - heading.x * ARROW_LENGTH, y: tip.y - heading.y * ARROW_LENGTH };
  const across = { x: -heading.y * ARROW_HALF_WIDTH, y: heading.x * ARROW_HALF_WIDTH };
  return `${tip.x},${tip.y} ${base.x + across.x},${base.y + across.y} ${base.x - across.x},${base.y - across.y}`;
}

/**
 * The curve of a Line between two steps, as the design routes it: out of the side that faces the
 * other step and into the side that faces back. A Line back leaves and arrives on the same side
 * and bows out around the steps between.
 */
export function lineRoute(from: BoardArea, to: BoardArea, back: boolean): BoardLineRoute {
  const a = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
  const b = { x: to.x + to.width / 2, y: to.y + to.height / 2 };
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const curve = (p: BoardPoint, c1: BoardPoint, c2: BoardPoint, q: BoardPoint) =>
    `M${p.x} ${p.y}C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${q.x} ${q.y}`;
  if (back) {
    if (Math.abs(dy) >= Math.abs(dx) * 0.6) {
      const p = { x: from.x + from.width, y: a.y };
      const q = { x: to.x + to.width, y: b.y };
      const bow = 60 + Math.abs(dy) * 0.22;
      return {
        path: curve(p, { x: p.x + bow, y: p.y }, { x: q.x + bow, y: q.y }, q),
        arrow: arrowAt(q, { x: -1, y: 0 }),
        middle: { x: (p.x + q.x) / 2 + bow * 0.75, y: (p.y + q.y) / 2 },
      };
    }
    const p = { x: a.x, y: from.y };
    const q = { x: b.x, y: to.y };
    const bow = 60 + Math.abs(dx) * 0.22;
    return {
      path: curve(p, { x: p.x, y: p.y - bow }, { x: q.x, y: q.y - bow }, q),
      arrow: arrowAt(q, { x: 0, y: 1 }),
      middle: { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 - bow * 0.75 },
    };
  }
  if (Math.abs(dx) >= Math.abs(dy) * 0.9) {
    const side = dx >= 0 ? 1 : -1;
    const p = { x: a.x + (side * from.width) / 2, y: a.y };
    const q = { x: b.x - (side * to.width) / 2, y: b.y };
    const bow = Math.max(30, Math.abs(q.x - p.x) / 2);
    return {
      path: curve(p, { x: p.x + side * bow, y: p.y }, { x: q.x - side * bow, y: q.y }, q),
      arrow: arrowAt(q, { x: side, y: 0 }),
      middle: { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 },
    };
  }
  const side = dy >= 0 ? 1 : -1;
  const p = { x: a.x, y: a.y + (side * from.height) / 2 };
  const q = { x: b.x, y: b.y - (side * to.height) / 2 };
  const bow = Math.max(30, Math.abs(q.y - p.y) / 2);
  return {
    path: curve(p, { x: p.x, y: p.y + side * bow }, { x: q.x, y: q.y - side * bow }, q),
    arrow: arrowAt(q, { x: 0, y: side }),
    middle: { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 },
  };
}

/**
 * What is on its way to a step, for the step to show: the OUTPUT it is taking now, and the
 * reason T3 Code gave when it could not take one. Both are undefined when nothing is.
 */
export function stepDeliveries(
  deliveries: ReadonlyArray<BoardDelivery>,
  id: BoardStepId,
): { readonly arriving: BoardDelivery | undefined; readonly failed: BoardDelivery | undefined } {
  const mine = deliveries.filter((delivery) => delivery.to === id);
  return {
    arriving: mine.find((delivery) => delivery.failed === undefined),
    failed: mine.findLast((delivery) => delivery.failed !== undefined),
  };
}

/** What a step is called where another step refers to it: a Line's end, or a list to pick from. */
export function stepName(step: BoardBox | BoardStep): string {
  if (isBoardBox(step)) {
    return (
      step.prompt
        .split("\n")
        .map((line) => line.trim())
        .find((line) => line !== "") ?? ""
    );
  }
  if (step.kind === "check") return step.question;
  if (step.kind === "humanApproval") return step.text;
  return step.kind === "trigger" ? step.name : "";
}
