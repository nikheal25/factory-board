import { CommandId, MessageId, ProjectId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  type Board,
  type BoardBox,
  type BoardDelivery,
  BoardDeliveryId,
  type BoardEditOperation,
  type BoardLine,
  BoardLineId,
  type BoardOperation,
  type BoardStep,
  BoardStepId,
  type BoardSubCanvas,
  BoardSubCanvasFile,
  BoardSubCanvasId,
} from "@t3tools/contracts/board";
import type { ThreadGroup } from "@t3tools/contracts/orchestrationV2";
import * as Schema from "effect/Schema";

// The Board's one rule set for changing a Board. The server applies operations with it before it
// stores and sends them, and each client applies the operations it receives with the same code, so
// the stored Board and every client's Board cannot drift apart.

/** A Board with nothing on it: what a server has before anything is added. */
export const EMPTY_BOARD: Board = {
  revision: 0,
  subCanvases: [],
  boxes: [],
  steps: [],
  lines: [],
  deliveries: [],
};

/**
 * The message a Box's chat starts with. R18: a Box can be driven by a skill, and T3 Code invokes a
 * skill by `$name` in the message text, which is what its composer inserts when a skill is picked
 * (apps/web/src/components/chat/ChatComposer.tsx).
 */
export function boxStartMessage(box: Pick<BoardBox, "prompt" | "skill">): string {
  return box.skill === null ? box.prompt : `$${box.skill} ${box.prompt}`;
}

/**
 * R4: the ids a start of a Box sends to T3 Code, all made from the thread it asks for. T3 Code
 * answers a launch it has seen before with the thread that launch made (`ThreadLaunchService` in
 * apps/server/src/orchestration-v2/ThreadLaunchService.ts), so asking again never makes a second
 * chat.
 */
export function boxStartIds(threadId: ThreadId): {
  readonly commandId: CommandId;
  readonly messageId: MessageId;
} {
  return {
    commandId: CommandId.make(`board-start:${threadId}`),
    messageId: MessageId.make(`board-start:${threadId}`),
  };
}

/**
 * R5: the Board's relation to its chats is shown with T3 Code's thread groups. Every Box's chat is
 * in this one group, so the left-hand list shows which chats are on the Board. The name is the
 * spec's term and is stored with the thread, so it is the same for every client and language.
 */
export const BOARD_THREAD_GROUP: ThreadGroup = { id: "factory-board", name: "Board" };

/**
 * R12: the names by which a Human approval is asked and answered with T3 Code's own workflow
 * question (`ask` in apps/server/src/workflows/Workflows.ts). The server asks with them and a
 * client answers with them, through T3 Code's `workflows.answer`.
 */
export const BOARD_HUMAN_APPROVAL = { question: "human-approval", choice: "Approve" } as const;

/** The Box or other step with this id, or undefined when the Board has none. */
export function boardStep(
  board: Pick<Board, "boxes" | "steps">,
  id: BoardStepId,
): BoardBox | BoardStep | undefined {
  return board.boxes.find((box) => box.id === id) ?? board.steps.find((step) => step.id === id);
}

/** Whether a step is a Box: the one kind of step that has a chat. */
export function isBoardBox(step: BoardBox | BoardStep): step is BoardBox {
  return !("kind" in step);
}

/** Copies the keys that are present in `patch` over `target`, or returns `target` when none differs. */
function patched<T extends object>(target: T, patch: Partial<T>): T {
  let next: T | null = null;
  for (const key of Object.keys(patch) as Array<keyof T>) {
    const value = patch[key];
    if (value === undefined || sameValue(target[key], value)) continue;
    next ??= { ...target };
    next[key] = value as T[keyof T];
  }
  return next ?? target;
}

// A model selection is the one property that is an object, and a client sends a new object for the
// same choice, so identity alone would report a change that is not one.
function sameValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (typeof left !== "object" || typeof right !== "object" || left === null || right === null) {
    return false;
  }
  return JSON.stringify(left) === JSON.stringify(right);
}

function replaceAt<T>(items: ReadonlyArray<T>, index: number, item: T): ReadonlyArray<T> {
  const next = items.slice();
  next[index] = item;
  return next;
}

function updateSubCanvas(
  board: Board,
  operation: Extract<BoardOperation, { type: "subCanvas.update" }>,
): Board {
  const index = board.subCanvases.findIndex((subCanvas) => subCanvas.id === operation.id);
  const current = board.subCanvases[index];
  if (current === undefined) return board;
  const { type: _type, id: _id, ...patch } = operation;
  const next: BoardSubCanvas = patched(current, patch);
  return next === current
    ? board
    : { ...board, subCanvases: replaceAt(board.subCanvases, index, next) };
}

function updateBox(board: Board, id: BoardBox["id"], update: (box: BoardBox) => BoardBox): Board {
  const index = board.boxes.findIndex((box) => box.id === id);
  const current = board.boxes[index];
  if (current === undefined) return board;
  const next = update(current);
  return next === current ? board : { ...board, boxes: replaceAt(board.boxes, index, next) };
}

function updateStep(board: Board, id: BoardStepId, update: (step: BoardStep) => BoardStep): Board {
  const index = board.steps.findIndex((step) => step.id === id);
  const current = board.steps[index];
  if (current === undefined) return board;
  const next = update(current);
  return next === current ? board : { ...board, steps: replaceAt(board.steps, index, next) };
}

// spec.md section 2: a Box is one T3 thread. A chat that is a Box, or that a Box has asked T3 Code
// to start, cannot become another Box.
function chatIsAnotherBox(
  board: Board,
  threadId: BoardBox["threadId"],
  boxId: BoardBox["id"] | null,
): boolean {
  return (
    threadId !== null &&
    board.boxes.some(
      (box) => box.id !== boxId && (box.threadId === threadId || box.startingThreadId === threadId),
    )
  );
}

// R4: a Box is its chat. Once the chat exists, or T3 Code was asked to start it, the prompt, skill,
// location and model are what that chat started with and no longer change.
function boxContentIsSet(box: BoardBox): boolean {
  return box.threadId !== null || box.startingThreadId !== undefined;
}

// Owner's words, section 11: a step is part of a Sub-canvas that is on the Board, or of none.
function membershipIsKnown(board: Board, subCanvasId: BoardSubCanvasId | null | undefined) {
  return subCanvasId == null || board.subCanvases.some((subCanvas) => subCanvas.id === subCanvasId);
}

// R10: an OUTPUT on its way along each of `lines`. `cause` is what sent it, so the same cause and
// Line always make the same delivery.
function along(
  lines: ReadonlyArray<BoardLine>,
  cause: string,
  text: string,
  from: BoardStepId | null,
): ReadonlyArray<BoardDelivery> {
  return lines.map((line) => ({
    id: BoardDeliveryId.make(`${cause}>${line.id}`),
    to: line.to,
    text,
    from,
  }));
}

// Puts deliveries on the Board. R12: an OUTPUT that reaches a Human approval makes it wait again.
function send(board: Board, deliveries: ReadonlyArray<BoardDelivery>): Board {
  const fresh = deliveries.filter(
    (delivery) => !board.deliveries.some((existing) => existing.id === delivery.id),
  );
  if (fresh.length === 0) return board;
  const reached = new Set(fresh.map((delivery) => delivery.to));
  const steps = board.steps.some(
    (step) => step.kind === "humanApproval" && step.approved && reached.has(step.id),
  )
    ? board.steps.map((step) =>
        step.kind === "humanApproval" && step.approved && reached.has(step.id)
          ? { ...step, approved: false }
          : step,
      )
    : board.steps;
  return { ...board, steps, deliveries: [...board.deliveries, ...fresh] };
}

function withoutDelivery(board: Board, id: BoardDeliveryId): Board {
  return { ...board, deliveries: board.deliveries.filter((delivery) => delivery.id !== id) };
}

// Runs one step (R20). A Start has no work of its own, so it sends along its Lines at once.
function run(board: Board, id: BoardStepId, runId: string): Board {
  const step = boardStep(board, id);
  if (step === undefined) return board;
  const cause = `run:${runId}`;
  if (!isBoardBox(step) && step.kind === "start") {
    return send(
      board,
      along(
        board.lines.filter((line) => line.from === id),
        cause,
        "",
        null,
      ),
    );
  }
  return send(board, [
    { id: BoardDeliveryId.make(`${cause}>${id}`), to: id, text: "", from: null },
  ]);
}

function addLine(board: Board, line: BoardLine, carry: boolean): Board {
  const from = boardStep(board, line.from);
  const to = boardStep(board, line.to);
  if (from === undefined || to === undefined || line.from === line.to) return board;
  // The design: no Line points to a Start, and two steps are joined once in each direction.
  if (!isBoardBox(to) && to.kind === "start") return board;
  const leaving = board.lines.filter((existing) => existing.from === line.from);
  if (board.lines.some((existing) => existing.id === line.id)) return board;
  if (leaving.some((existing) => existing.to === line.to)) return board;
  const fromCheck = !isBoardBox(from) && from.kind === "check";
  // R11, ticket 03: a Check has one Line for yes and one for no, and no other step has either.
  if (fromCheck !== (line.branch !== undefined)) return board;
  if (fromCheck && leaving.some((existing) => existing.branch === line.branch)) return board;
  const joined = { ...board, lines: [...board.lines, line] };
  // R8, R10: a Line from a Box that already finished carries that Box's OUTPUT now.
  return carry && isBoardBox(from) && from.output !== undefined
    ? send(joined, along([line], from.output.runId, from.output.text, from.id))
    : joined;
}

// A step that goes takes its Lines and what was on its way to it. Null when the Board has no such step.
function withoutStep(board: Board, id: BoardStepId): Board | null {
  const boxes = board.boxes.filter((box) => box.id !== id);
  const steps = board.steps.filter((step) => step.id !== id);
  if (boxes.length === board.boxes.length && steps.length === board.steps.length) return null;
  return {
    ...board,
    boxes,
    steps,
    lines: board.lines.filter((line) => line.from !== id && line.to !== id),
    deliveries: board.deliveries.filter((delivery) => delivery.to !== id),
  };
}

/**
 * Applies one operation and returns the Board after it. The same `board` object comes back when
 * the operation changes nothing: its target is gone, already has those values or is not in the
 * state the operation needs, or its id or chat is taken. Callers compare by identity to see a
 * change. Entries it does not touch keep their identity, so a client redraws only what changed.
 */
export function applyBoardOperation(board: Board, operation: BoardOperation): Board {
  switch (operation.type) {
    case "subCanvas.add":
      return board.subCanvases.some((subCanvas) => subCanvas.id === operation.subCanvas.id)
        ? board
        : { ...board, subCanvases: [...board.subCanvases, operation.subCanvas] };
    case "subCanvas.update":
      return updateSubCanvas(board, operation);
    case "subCanvas.remove": {
      // Removing a Sub-canvas removes the group only. Its steps stay, as loose steps.
      const subCanvases = board.subCanvases.filter((subCanvas) => subCanvas.id !== operation.id);
      if (subCanvases.length === board.subCanvases.length) return board;
      // Lists with no member of it keep their identity, so nothing in them redraws.
      const loose = <T extends BoardBox | BoardStep>(steps: ReadonlyArray<T>) =>
        steps.some((step) => step.subCanvasId === operation.id)
          ? steps.map((step) =>
              step.subCanvasId === operation.id ? { ...step, subCanvasId: null } : step,
            )
          : steps;
      return { ...board, subCanvases, boxes: loose(board.boxes), steps: loose(board.steps) };
    }
    case "subCanvas.run": {
      // R20: running a Sub-canvas starts its steps that no Line points to.
      let next = board;
      for (const step of [...board.boxes, ...board.steps]) {
        if (step.subCanvasId !== operation.id) continue;
        if (board.lines.some((line) => line.to === step.id)) continue;
        next = run(next, step.id, operation.runId);
      }
      return next;
    }
    case "box.add": {
      // R9: an OUTPUT is only ever what a turn of the Box's chat produced, never what was sent in.
      const { output: _output, ...box } = operation.box;
      return boardStep(board, box.id) !== undefined ||
        chatIsAnotherBox(board, box.threadId, null) ||
        !membershipIsKnown(board, box.subCanvasId)
        ? board
        : { ...board, boxes: [...board.boxes, box] };
    }
    case "box.update": {
      if (!membershipIsKnown(board, operation.subCanvasId)) return board;
      const {
        type: _type,
        id,
        prompt: _prompt,
        skill: _skill,
        location: _location,
        model: _model,
        ...place
      } = operation;
      const { type: _sameType, id: _sameId, ...patch } = operation;
      return updateBox(board, id, (box) => patched(box, boxContentIsSet(box) ? place : patch));
    }
    case "box.remove":
      // Only the Box goes. Its chat is a T3 thread and is not the Board's to remove.
      return board.boxes.some((box) => box.id === operation.id)
        ? (withoutStep(board, operation.id) ?? board)
        : board;
    case "box.claimStart": {
      const { type: _type, id, threadId, ...content } = operation;
      return chatIsAnotherBox(board, threadId, id)
        ? board
        : updateBox(board, id, (box) =>
            boxContentIsSet(box) || patched(box, content) !== box
              ? box
              : { ...box, startingThreadId: threadId },
          );
    }
    case "box.releaseStart":
      return updateBox(board, operation.id, (box) => {
        if (box.startingThreadId !== operation.threadId) return box;
        const { startingThreadId: _startingThreadId, ...released } = box;
        return released;
      });
    case "box.setThread":
      return chatIsAnotherBox(board, operation.threadId, operation.id)
        ? board
        : updateBox(board, operation.id, (box) => {
            const { startingThreadId, ...started } = box;
            const startedElsewhere =
              startingThreadId !== undefined && startingThreadId !== operation.threadId;
            if (box.threadId !== null || startedElsewhere) return box;
            return { ...started, threadId: operation.threadId };
          });
    case "box.setOutput": {
      const box = board.boxes.find((candidate) => candidate.id === operation.id);
      if (box === undefined || box.output?.runId === operation.runId) return board;
      const output = { runId: operation.runId, text: operation.text };
      // R9, R10: the final response is the Box's OUTPUT, and it goes along every Line that leaves.
      return send(
        updateBox(board, box.id, (current) => ({ ...current, output })),
        along(
          board.lines.filter((line) => line.from === box.id),
          operation.runId,
          operation.text,
          box.id,
        ),
      );
    }
    case "step.add": {
      const step = operation.step;
      if (boardStep(board, step.id) !== undefined || !membershipIsKnown(board, step.subCanvasId)) {
        return board;
      }
      // R11, R12: a Check's answer or a Human approval is only ever one T3 Code produced.
      const fresh: BoardStep =
        step.kind === "humanApproval"
          ? { ...step, approved: false }
          : step.kind === "check"
            ? {
                kind: step.kind,
                id: step.id,
                x: step.x,
                y: step.y,
                subCanvasId: step.subCanvasId,
                question: step.question,
                model: step.model,
              }
            : step;
      return { ...board, steps: [...board.steps, fresh] };
    }
    case "step.update": {
      if (!membershipIsKnown(board, operation.subCanvasId)) return board;
      const { type: _type, id, question, model, text, ...place } = operation;
      return updateStep(board, id, (step) => {
        if (step.kind === "check") {
          return patched(step, {
            ...place,
            ...(question === undefined ? {} : { question }),
            ...(model === undefined ? {} : { model }),
          });
        }
        if (step.kind === "humanApproval") {
          return patched(step, { ...place, ...(text === undefined ? {} : { text }) });
        }
        return patched(step, place);
      });
    }
    case "step.remove":
      return board.steps.some((step) => step.id === operation.id)
        ? (withoutStep(board, operation.id) ?? board)
        : board;
    case "step.run":
      return run(board, operation.id, operation.runId);
    case "line.add":
      return addLine(board, operation.line, operation.carry === true);
    case "line.remove": {
      const lines = board.lines.filter((line) => line.id !== operation.id);
      return lines.length === board.lines.length ? board : { ...board, lines };
    }
    case "delivery.done": {
      const delivery = board.deliveries.find((candidate) => candidate.id === operation.id);
      if (delivery === undefined) return board;
      // A step that took an OUTPUT no longer shows the ones it could not take before.
      return {
        ...board,
        deliveries: board.deliveries.filter(
          (candidate) =>
            candidate.id !== delivery.id &&
            !(candidate.to === delivery.to && candidate.failed !== undefined),
        ),
      };
    }
    case "delivery.fail": {
      const index = board.deliveries.findIndex((candidate) => candidate.id === operation.id);
      const delivery = board.deliveries[index];
      if (delivery === undefined || delivery.failed !== undefined) return board;
      return {
        ...board,
        deliveries: replaceAt(board.deliveries, index, { ...delivery, failed: operation.reason }),
      };
    }
    case "delivery.ask": {
      const index = board.deliveries.findIndex((candidate) => candidate.id === operation.id);
      const delivery = board.deliveries[index];
      if (delivery === undefined || delivery.workflowRunId !== undefined) return board;
      const asked = { ...delivery, workflowRunId: operation.workflowRunId };
      // A step that took an OUTPUT no longer shows the ones it could not take before.
      return {
        ...board,
        deliveries: replaceAt(board.deliveries, index, asked).filter(
          (candidate) => !(candidate.to === delivery.to && candidate.failed !== undefined),
        ),
      };
    }
    case "check.settle": {
      const delivery = board.deliveries.find((candidate) => candidate.id === operation.id);
      const check = delivery === undefined ? undefined : boardStep(board, delivery.to);
      if (delivery === undefined || check === undefined || isBoardBox(check)) return board;
      if (check.kind !== "check") return board;
      const last = { answer: operation.answer, reason: operation.reason };
      const settled = withoutDelivery(
        updateStep(board, check.id, (step) => ({ ...step, last })),
        delivery.id,
      );
      // R11: a failed call is never turned into a yes or a no, so its OUTPUT goes nowhere.
      return send(
        settled,
        along(
          board.lines.filter((line) => line.from === check.id && line.branch === operation.answer),
          delivery.id,
          delivery.text,
          delivery.from,
        ),
      );
    }
    case "humanApproval.approve": {
      const delivery = board.deliveries.find((candidate) => candidate.id === operation.id);
      const step = delivery === undefined ? undefined : boardStep(board, delivery.to);
      if (delivery === undefined || step === undefined || isBoardBox(step)) return board;
      if (step.kind !== "humanApproval") return board;
      const approved = withoutDelivery(
        updateStep(board, step.id, (current) => ({ ...current, approved: true })),
        delivery.id,
      );
      // R12: when the owner approves, the OUTPUT goes along the step's Lines.
      return send(
        approved,
        along(
          board.lines.filter((line) => line.from === step.id),
          delivery.id,
          delivery.text,
          delivery.from,
        ),
      );
    }
  }
}

/**
 * Applies operations in order. `applied[i]` says whether `operations[i]` changed the Board. A batch
 * that changes the Board raises its revision by one.
 */
export function applyBoardOperations(
  board: Board,
  operations: ReadonlyArray<BoardOperation>,
): { readonly board: Board; readonly applied: ReadonlyArray<boolean> } {
  const applied: Array<boolean> = [];
  let current = board;
  for (const operation of operations) {
    const next = applyBoardOperation(current, operation);
    applied.push(next !== current);
    current = next;
  }
  return {
    board: current === board ? board : { ...current, revision: board.revision + 1 },
    applied,
  };
}

/**
 * R14: a Sub-canvas as a file: its Boxes, Checks, Human approvals, Starts and the Lines between
 * them. No chat, OUTPUT, answer or location goes into it. Null when the Board has no such
 * Sub-canvas.
 */
export function exportSubCanvas(board: Board, id: BoardSubCanvasId): BoardSubCanvasFile | null {
  const subCanvas = board.subCanvases.find((candidate) => candidate.id === id);
  if (subCanvas === undefined) return null;
  const place = (step: BoardBox | BoardStep) => ({
    id: step.id,
    x: step.x - subCanvas.x,
    y: step.y - subCanvas.y,
  });
  const boxes = board.boxes.filter((box) => box.subCanvasId === id);
  const steps = board.steps.filter((step) => step.subCanvasId === id);
  const inside = new Set<BoardStepId>([...boxes, ...steps].map((step) => step.id));
  return {
    factoryBoardSubCanvas: 1,
    name: subCanvas.name,
    width: subCanvas.width,
    height: subCanvas.height,
    colour: subCanvas.colour,
    boxes: boxes.map((box) => ({
      ...place(box),
      prompt: box.prompt,
      skill: box.skill,
      model: box.model,
    })),
    steps: steps.map((step) =>
      step.kind === "check"
        ? { kind: step.kind, ...place(step), question: step.question, model: step.model }
        : step.kind === "humanApproval"
          ? { kind: step.kind, ...place(step), text: step.text }
          : { kind: step.kind, ...place(step) },
    ),
    lines: board.lines.filter((line) => inside.has(line.from) && inside.has(line.to)),
  };
}

/** Why a file is not a Sub-canvas file, or the Sub-canvas it holds. */
export type BoardSubCanvasFileRead =
  | { readonly file: BoardSubCanvasFile }
  | {
      /** `notJson`: not JSON at all. `notASubCanvas`: JSON of another shape. `brokenLines`: a Line the Board does not take, or an id used twice. */
      readonly problem: "notJson" | "notASubCanvas" | "brokenLines";
    };

const decodeSubCanvasFile = Schema.decodeUnknownOption(BoardSubCanvasFile);

/**
 * R14: reads an exported file. A file that is damaged is refused whole, with what is wrong, so
 * importing never leaves part of a Sub-canvas on the Board.
 */
export function readSubCanvasFile(contents: string): BoardSubCanvasFileRead {
  let json: unknown;
  try {
    json = JSON.parse(contents);
  } catch {
    return { problem: "notJson" };
  }
  const decoded = decodeSubCanvasFile(json);
  if (decoded._tag === "None") return { problem: "notASubCanvas" };
  const file = decoded.value;
  const ids = [...file.boxes, ...file.steps].map((step) => step.id);
  const known = new Set(ids);
  const lineIds = new Set(file.lines.map((line) => line.id));
  const whole =
    known.size === ids.length &&
    lineIds.size === file.lines.length &&
    file.lines.every((line) => known.has(line.from) && known.has(line.to)) &&
    canBeImported(file);
  return whole ? { file } : { problem: "brokenLines" };
}

// The Board takes a Line only under its rules, so a file with a Line that breaks one would be
// imported in part. It is tried on an empty Board first.
function canBeImported(file: BoardSubCanvasFile): boolean {
  let made = 0;
  const operations = importSubCanvasOperations(file, {
    subCanvasId: BoardSubCanvasId.make("file"),
    at: { x: 0, y: 0 },
    location: ProjectId.make("file"),
    newId: () => `file-${made++}`,
  });
  return applyBoardOperations(EMPTY_BOARD, operations).applied.every((applied) => applied);
}

/**
 * R14: the operations that put a Sub-canvas file on the Board as a new Sub-canvas at `at`, with
 * `location` set on its Boxes. Every id is made anew with `newId`, so the same file can be
 * imported many times, and nothing in the result has run.
 */
export function importSubCanvasOperations(
  file: BoardSubCanvasFile,
  options: {
    readonly subCanvasId: BoardSubCanvasId;
    readonly at: { readonly x: number; readonly y: number };
    readonly location: ProjectId;
    readonly newId: () => string;
  },
): ReadonlyArray<BoardEditOperation> {
  const { subCanvasId, at, location } = options;
  const ids = new Map<BoardStepId, BoardStepId>();
  const renamed = (id: BoardStepId): BoardStepId => {
    const known = ids.get(id) ?? BoardStepId.make(options.newId());
    ids.set(id, known);
    return known;
  };
  const place = (step: { readonly id: BoardStepId; readonly x: number; readonly y: number }) => ({
    id: renamed(step.id),
    x: at.x + step.x,
    y: at.y + step.y,
    subCanvasId,
  });
  return [
    {
      type: "subCanvas.add",
      subCanvas: {
        id: subCanvasId,
        name: file.name,
        x: at.x,
        y: at.y,
        width: file.width,
        height: file.height,
        colour: file.colour,
      },
    },
    ...file.boxes.map((box): BoardEditOperation => ({
      type: "box.add",
      box: {
        ...place(box),
        prompt: box.prompt,
        skill: box.skill,
        location,
        model: box.model,
        threadId: null,
      },
    })),
    ...file.steps.map((step): BoardEditOperation => ({
      type: "step.add",
      step:
        step.kind === "check"
          ? { kind: step.kind, ...place(step), question: step.question, model: step.model }
          : step.kind === "humanApproval"
            ? { kind: step.kind, ...place(step), text: step.text, approved: false }
            : { kind: step.kind, ...place(step) },
    })),
    ...file.lines.map((line): BoardEditOperation => ({
      type: "line.add",
      line: {
        id: BoardLineId.make(options.newId()),
        from: renamed(line.from),
        to: renamed(line.to),
        ...(line.branch === undefined ? {} : { branch: line.branch }),
      },
    })),
  ];
}
