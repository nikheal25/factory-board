import {
  type Board,
  type BoardBox,
  BoardBoxId,
  type BoardOperation,
} from "@t3tools/contracts/board";
import { applyBoardOperations } from "@t3tools/shared/board";
import { describe, expect, it } from "vite-plus/test";

import { shownBoard, unconfirmedBatches } from "./boardOverlay.logic.ts";
import { reduceBoardStream } from "./boardState.ts";

const box = (id: string, x: number): BoardBox => ({
  id: BoardBoxId.make(id),
  x,
  y: 0,
  prompt: "",
  skill: null,
  location: null,
  model: null,
  threadId: null,
});

const move = (id: string, x: number): BoardOperation => ({
  type: "box.update",
  id: BoardBoxId.make(id),
  x,
});

const server: Board = { revision: 3, subCanvases: [], boxes: [box("build", 0), box("test", 100)] };

describe("the Board a client shows", () => {
  it("R8: a move shows at once, before the server has answered", () => {
    const shown = shownBoard(server, [
      { id: "a", operations: [move("build", 40)], revision: undefined },
    ]);

    expect(shown.boxes[0]?.x).toBe(40);
    expect(shown.boxes[1]).toBe(server.boxes[1]);
  });

  it("R8: an answered move stays shown until the stream brings it, so the Box does not jump back", () => {
    const answered = [{ id: "a", operations: [move("build", 40)], revision: 4 }];

    expect(shownBoard(server, answered).boxes[0]?.x).toBe(40);

    const arrived = applyBoardOperations(server, [move("build", 40)]).board;
    expect(unconfirmedBatches(arrived, answered)).toEqual([]);
    expect(shownBoard(arrived, answered)).toBe(arrived);
  });

  it("R8: another client's newer change is not hidden when it arrives before the answer", () => {
    const beforeTheAnswer = [move("build", 40), move("build", 500)].reduce(
      (board, operation) => applyBoardOperations(board, [operation]).board,
      server,
    );
    const answered = [{ id: "a", operations: [move("build", 40)], revision: 4 }];

    expect(shownBoard(beforeTheAnswer, answered)).toBe(beforeTheAnswer);
    expect(beforeTheAnswer.boxes[0]?.x).toBe(500);
  });

  it("R19: with nothing of its own to add, a client shows the server's Board itself", () => {
    expect(shownBoard(server, [])).toBe(server);
  });
});

describe("the Board stream", () => {
  it("R8: a snapshot replaces the Board and operations change it", () => {
    const snapshot = reduceBoardStream(
      { revision: 0, subCanvases: [], boxes: [] },
      { type: "snapshot", board: server },
    );
    const changed = reduceBoardStream(snapshot, {
      type: "operations",
      operations: [move("test", 5)],
      revision: 4,
    });

    expect(snapshot).toBe(server);
    expect(changed.revision).toBe(4);
    expect(changed.boxes.map((entry) => entry.x)).toEqual([0, 5]);
    expect(changed.boxes[0]).toBe(server.boxes[0]);
  });

  it("R8: a batch the snapshot already holds is not applied a second time", () => {
    const older = reduceBoardStream(server, {
      type: "operations",
      operations: [move("build", 1)],
      revision: 3,
    });

    expect(older).toBe(server);
  });
});
