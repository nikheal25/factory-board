import type { Board, BoardBox, BoardOperation, BoardSubCanvas } from "@t3tools/contracts/board";

// The Board's one rule set for changing a Board. The server applies operations with it before it
// stores and sends them, and each client applies the operations it receives with the same code, so
// the stored Board and every client's Board cannot drift apart.

/** A Board with nothing on it: what a server has before anything is added. */
export const EMPTY_BOARD: Board = { revision: 0, subCanvases: [], boxes: [] };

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
      // Removing a Sub-canvas removes the area only. Its Boxes are separate entries and stay.
      const subCanvases = board.subCanvases.filter((subCanvas) => subCanvas.id !== operation.id);
      return subCanvases.length === board.subCanvases.length ? board : { ...board, subCanvases };
    }
    case "box.add":
      return board.boxes.some((box) => box.id === operation.box.id) ||
        chatIsAnotherBox(board, operation.box.threadId, null)
        ? board
        : { ...board, boxes: [...board.boxes, operation.box] };
    case "box.update": {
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
    case "box.remove": {
      // Only the Box goes. Its chat is a T3 thread and is not the Board's to remove.
      const boxes = board.boxes.filter((box) => box.id !== operation.id);
      return boxes.length === board.boxes.length ? board : { ...board, boxes };
    }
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
