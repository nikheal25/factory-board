import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  type Board,
  type BoardBox,
  BoardBoxId,
  type BoardSubCanvas,
  BoardSubCanvasId,
} from "@t3tools/contracts/board";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { describe, expect, it } from "vite-plus/test";

import { applyBoardOperation, applyBoardOperations, EMPTY_BOARD } from "./board.ts";

const subCanvas = (id: string, overrides: Partial<BoardSubCanvas> = {}): BoardSubCanvas => ({
  id: BoardSubCanvasId.make(id),
  name: id,
  x: 0,
  y: 0,
  width: 400,
  height: 300,
  colour: null,
  ...overrides,
});

const box = (id: string, overrides: Partial<BoardBox> = {}): BoardBox => ({
  id: BoardBoxId.make(id),
  x: 0,
  y: 0,
  prompt: "",
  skill: null,
  location: null,
  model: null,
  threadId: null,
  ...overrides,
});

const boardOf = (subCanvases: Array<BoardSubCanvas>, boxes: Array<BoardBox>): Board => ({
  revision: 0,
  subCanvases,
  boxes,
});

const ready = {
  prompt: "set up git",
  skill: "setup",
  location: ProjectId.make("project-1"),
  model: { instanceId: ProviderInstanceId.make("claude"), model: "haiku" },
};

const claim = (threadId: string) =>
  ({
    type: "box.claimStart",
    id: BoardBoxId.make("build"),
    threadId: ThreadId.make(threadId),
    ...ready,
  }) as const;

describe("applyBoardOperation", () => {
  it("R3, R16: a Sub-canvas is added, named, moved, sized and given a colour", () => {
    const added = applyBoardOperation(EMPTY_BOARD, {
      type: "subCanvas.add",
      subCanvas: subCanvas("ci"),
    });
    const changed = applyBoardOperation(added, {
      type: "subCanvas.update",
      id: BoardSubCanvasId.make("ci"),
      name: "CI/CD",
      x: 40,
      y: 60,
      width: 500,
      height: 320,
      colour: "amber",
    });

    expect(changed.subCanvases).toEqual([
      subCanvas("ci", { name: "CI/CD", x: 40, y: 60, width: 500, height: 320, colour: "amber" }),
    ]);
  });

  it("R3: removing a Sub-canvas keeps the Boxes that were in it", () => {
    const board = boardOf([subCanvas("ci")], [box("build", { x: 20, y: 20 })]);

    const after = applyBoardOperation(board, {
      type: "subCanvas.remove",
      id: BoardSubCanvasId.make("ci"),
    });

    expect(after.subCanvases).toEqual([]);
    expect(after.boxes).toBe(board.boxes);
  });

  it("R4: a Box's prompt, skill, location and model are edited one at a time", () => {
    const board = boardOf([], [box("build", { prompt: "old", skill: "review" })]);

    const after = applyBoardOperation(board, {
      type: "box.update",
      id: BoardBoxId.make("build"),
      prompt: "line one\nline two",
      location: ProjectId.make("project-1"),
    });

    expect(after.boxes[0]).toEqual(
      box("build", {
        prompt: "line one\nline two",
        skill: "review",
        location: ProjectId.make("project-1"),
      }),
    );
  });

  it("R4: an update can clear a Box's skill", () => {
    const board = boardOf([], [box("build", { skill: "review" })]);

    const after = applyBoardOperation(board, {
      type: "box.update",
      id: BoardBoxId.make("build"),
      skill: null,
    });

    expect(after.boxes[0]?.skill).toBeNull();
  });

  it("R5: removing a Box removes only the Box, never a chat", () => {
    const board = boardOf([], [box("build", { threadId: ThreadId.make("thread-1") }), box("test")]);

    const after = applyBoardOperation(board, { type: "box.remove", id: BoardBoxId.make("build") });

    expect(after.boxes).toEqual([box("test")]);
  });

  it("R4: two clients that start the same Box at once ask for one chat between them", () => {
    const board = boardOf([], [box("build", ready)]);

    const result = applyBoardOperations(board, [claim("thread-1"), claim("thread-2")]);

    expect(result.applied).toEqual([true, false]);
    expect(result.board.boxes[0]).toEqual(
      box("build", { ...ready, startingThreadId: ThreadId.make("thread-1") }),
    );
  });

  it("R4: a start is refused when the Box no longer holds what the chat would start with", () => {
    const board = boardOf([], [box("build", { ...ready, prompt: "edited on another client" })]);

    const result = applyBoardOperations(board, [claim("thread-1")]);

    expect(result.applied).toEqual([false]);
    expect(result.board).toBe(board);
  });

  it("R4: a Box that asked to start as one thread does not become another", () => {
    const board = boardOf([], [box("build", { startingThreadId: ThreadId.make("thread-1") })]);

    const after = applyBoardOperation(board, {
      type: "box.setThread",
      id: BoardBoxId.make("build"),
      threadId: ThreadId.make("thread-2"),
    });

    expect(after).toBe(board);
  });

  it("R4: a start that made the chat makes the Box that chat", () => {
    const threadId = ThreadId.make("thread-1");
    const board = boardOf([], [box("build", { startingThreadId: threadId })]);

    const after = applyBoardOperation(board, {
      type: "box.setThread",
      id: BoardBoxId.make("build"),
      threadId,
    });

    expect(after.boxes[0]).toEqual(box("build", { threadId }));
  });

  it("R4: a start that made no chat is taken back, and only by the start that asked", () => {
    const board = boardOf([], [box("build", { startingThreadId: ThreadId.make("thread-1") })]);
    const release = (threadId: string) =>
      ({
        type: "box.releaseStart",
        id: BoardBoxId.make("build"),
        threadId: ThreadId.make(threadId),
      }) as const;

    const result = applyBoardOperations(board, [release("thread-2"), release("thread-1")]);

    expect(result.applied).toEqual([false, true]);
    expect(result.board.boxes[0]).toEqual(box("build"));
  });

  it("R4: a Box that has its chat, or was asked to start, keeps what the chat started with", () => {
    const board = boardOf(
      [],
      [
        box("started", { prompt: "first", threadId: ThreadId.make("thread-1") }),
        box("starting", { prompt: "first", startingThreadId: ThreadId.make("thread-2") }),
      ],
    );

    const result = applyBoardOperations(board, [
      { type: "box.update", id: BoardBoxId.make("started"), prompt: "later", x: 7 },
      { type: "box.update", id: BoardBoxId.make("starting"), prompt: "later", skill: "review" },
    ]);

    expect(result.applied).toEqual([true, false]);
    expect(result.board.boxes[0]).toMatchObject({ prompt: "first", x: 7 });
    expect(result.board.boxes[1]).toBe(board.boxes[1]);
  });

  it("R15: a chat that is a Box, or that a Box asked to start, does not become another Box", () => {
    const threadId = ThreadId.make("thread-1");
    const starting = ThreadId.make("thread-2");
    const board = boardOf(
      [],
      [
        box("first", { threadId }),
        box("second", { startingThreadId: starting }),
        box("third", ready),
      ],
    );

    const result = applyBoardOperations(board, [
      { type: "box.add", box: box("fourth", { threadId }) },
      { type: "box.add", box: box("fifth", { threadId: starting }) },
      { type: "box.setThread", id: BoardBoxId.make("third"), threadId },
      { ...claim("thread-2"), id: BoardBoxId.make("third") },
    ]);

    expect(result.applied).toEqual([false, false, false, false]);
    expect(result.board).toBe(board);
  });

  it("R8: a batch that changes the Board raises its revision by one, and no other does", () => {
    const board = boardOf([], [box("build")]);

    const changed = applyBoardOperations(board, [
      { type: "box.update", id: BoardBoxId.make("build"), x: 1 },
      { type: "box.update", id: BoardBoxId.make("build"), y: 2 },
    ]);
    const unchanged = applyBoardOperations(changed.board, [
      { type: "box.update", id: BoardBoxId.make("build"), x: 1 },
    ]);

    expect(changed.board.revision).toBe(1);
    expect(unchanged.board).toBe(changed.board);
  });

  it("R8: an operation whose target is gone changes nothing", () => {
    const board = boardOf([subCanvas("ci")], [box("build")]);

    const result = applyBoardOperations(board, [
      { type: "subCanvas.update", id: BoardSubCanvasId.make("gone"), name: "x" },
      { type: "subCanvas.remove", id: BoardSubCanvasId.make("gone") },
      { type: "box.update", id: BoardBoxId.make("gone"), x: 1 },
      { type: "box.remove", id: BoardBoxId.make("gone") },
      { type: "subCanvas.add", subCanvas: subCanvas("ci", { name: "again" }) },
      { type: "box.add", box: box("build", { prompt: "again" }) },
    ]);

    expect(result.applied).toEqual([false, false, false, false, false, false]);
    expect(result.board).toBe(board);
  });

  it("R19: entries an operation does not touch keep their identity", () => {
    const board = boardOf([subCanvas("ci")], [box("build"), box("test")]);

    const after = applyBoardOperation(board, {
      type: "box.update",
      id: BoardBoxId.make("test"),
      x: 9,
    });

    expect(after.subCanvases).toBe(board.subCanvases);
    expect(after.boxes[0]).toBe(board.boxes[0]);
    expect(after.boxes[1]).not.toBe(board.boxes[1]);
  });

  it("R19: setting the values a Box already has is not a change", () => {
    const model = { instanceId: ProviderInstanceId.make("claude"), model: "haiku" };
    const board = boardOf([], [box("build", { x: 5, model })]);

    const after = applyBoardOperation(board, {
      type: "box.update",
      id: BoardBoxId.make("build"),
      x: 5,
      model: { ...model },
    });

    expect(after).toBe(board);
  });
});
