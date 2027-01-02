import { ProjectId, RunId, ScheduledTaskId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  type Board,
  type BoardBox,
  BoardBoxId,
  type BoardCheck,
  BoardDeliveryId,
  type BoardHook,
  type BoardHumanApproval,
  type BoardLine,
  BoardLineId,
  type BoardStep,
  BoardStepId,
  type BoardSubCanvas,
  BoardSubCanvasId,
} from "@t3tools/contracts/board";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { describe, expect, it } from "vite-plus/test";

import {
  applyBoardOperation,
  applyBoardOperations,
  EMPTY_BOARD,
  BOARD_THREAD_GROUP,
  boardHookIsWatched,
  boardHookOfTask,
  boardHookRuns,
  boardHookTaskId,
  boxChatIsKept,
  exportSubCanvas,
  importSubCanvasOperations,
  isBoardGroup,
  readSubCanvasFile,
  boardRunGroup,
  stepsRunReaches,
  subCanvasProject,
  withHistoryOfBoxes,
} from "./board.ts";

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
  location: null,
  model: null,
  threadId: null,
  subCanvasId: null,
  ...overrides,
});

const boardOf = (subCanvases: Array<BoardSubCanvas>, boxes: Array<BoardBox>): Board => ({
  ...EMPTY_BOARD,
  subCanvases,
  boxes,
});

const ready = {
  prompt: "set up git",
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

  it("R3: removing a Sub-canvas keeps the Boxes that are not part of it", () => {
    const board = boardOf([subCanvas("ci")], [box("build", { x: 20, y: 20 })]);

    const after = applyBoardOperation(board, {
      type: "subCanvas.remove",
      id: BoardSubCanvasId.make("ci"),
    });

    expect(after.subCanvases).toEqual([]);
    expect(after.boxes).toEqual(board.boxes);
  });

  it("R4: a Box's prompt, location and model are edited one at a time", () => {
    const board = boardOf([], [box("build", { prompt: "old", model: ready.model })]);

    const after = applyBoardOperation(board, {
      type: "box.update",
      id: BoardBoxId.make("build"),
      prompt: "line one\nline two",
      location: ProjectId.make("project-1"),
    });

    expect(after.boxes[0]).toEqual(
      box("build", {
        prompt: "line one\nline two",
        location: ProjectId.make("project-1"),
        model: ready.model,
      }),
    );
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
      { type: "box.update", id: BoardBoxId.make("starting"), prompt: "later", model: null },
    ]);

    expect(result.applied).toEqual([true, false]);
    expect(result.board.boxes[0]).toMatchObject({ prompt: "first", x: 7 });
    expect(result.board.boxes[1]).toBe(board.boxes[1]);
  });

  it("R7: a Box keeps the access it was given, and a Box that has its chat keeps what it started with", () => {
    const board = boardOf(
      [],
      [box("build"), box("started", { threadId: ThreadId.make("thread-1") })],
    );

    const result = applyBoardOperations(board, [
      { type: "box.update", id: BoardBoxId.make("build"), runtimeMode: "approval-required" },
      { type: "box.update", id: BoardBoxId.make("started"), runtimeMode: "approval-required" },
    ]);

    expect(result.applied).toEqual([true, false]);
    expect(result.board.boxes[0]?.runtimeMode).toBe("approval-required");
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

const runId = (id: string) => RunId.make(id);
const stepId = (id: string) => BoardStepId.make(id);
const line = (id: string, from: string, to: string, branch?: "yes" | "no"): BoardLine => ({
  id: BoardLineId.make(id),
  from: stepId(from),
  to: stepId(to),
  ...(branch === undefined ? {} : { branch }),
});
const check = (id: string, subCanvasId: BoardSubCanvas["id"] | null = null): BoardCheck => ({
  kind: "check",
  id: stepId(id),
  x: 0,
  y: 0,
  subCanvasId,
  question: "Vuln present?",
  model: null,
});
const humanApproval = (id: string): BoardHumanApproval => ({
  kind: "humanApproval",
  id: stepId(id),
  x: 0,
  y: 0,
  subCanvasId: null,
  text: "Open the pull request?",
  approved: false,
});
const start = (id: string, subCanvasId: BoardSubCanvas["id"] | null = null): BoardStep => ({
  kind: "start",
  id: stepId(id),
  x: 0,
  y: 0,
  subCanvasId,
});
const hook = (id: string, overrides: Partial<BoardHook> = {}): BoardHook => ({
  kind: "hook",
  id: stepId(id),
  x: 0,
  y: 0,
  subCanvasId: null,
  name: id,
  trigger: { type: "command" },
  location: null,
  paused: false,
  ...overrides,
});
const flow = (
  boxes: Array<BoardBox>,
  steps: Array<BoardStep>,
  lines: Array<BoardLine>,
  subCanvases: Array<BoardSubCanvas> = [],
): Board => ({ ...EMPTY_BOARD, subCanvases, boxes, steps, lines });
const finish = (board: Board, id: string, run: string, text: string) =>
  applyBoardOperation(board, { type: "box.setOutput", id: stepId(id), runId: runId(run), text });
const sentTo = (board: Board) => board.deliveries.map((delivery) => [delivery.to, delivery.text]);

describe("How R9 and R10 are applied", () => {
  it("R9: every finished turn of a Box produces an OUTPUT: its final response", () => {
    const first = finish(flow([box("build")], [], []), "build", "run-1", "Built.");
    const second = finish(first, "build", "run-2", "Built again.");

    expect(first.boxes[0]?.output).toEqual({ runId: "run-1", text: "Built." });
    expect(second.boxes[0]?.output).toEqual({ runId: "run-2", text: "Built again." });
    // The same turn reported twice is one OUTPUT.
    expect(finish(second, "build", "run-2", "Built again.")).toBe(second);
  });

  it("R10: the OUTPUT goes along every Line that leaves that Box", () => {
    const board = flow(
      [box("build"), box("test"), box("deploy"), box("other")],
      [],
      [line("l1", "build", "test"), line("l2", "build", "deploy"), line("l3", "other", "build")],
    );

    const finished = finish(board, "build", "run-1", "Built.");

    expect(sentTo(finished)).toEqual([
      ["test", "Built."],
      ["deploy", "Built."],
    ]);
    expect(finished.deliveries.every((delivery) => delivery.from === "build")).toBe(true);
  });

  it("R10: a second turn of the same Box sends its OUTPUT along the same Line again", () => {
    const board = flow([box("build"), box("test")], [], [line("l1", "build", "test")]);

    const twice = finish(finish(board, "build", "run-1", "one"), "build", "run-2", "two");

    expect(sentTo(twice)).toEqual([
      ["test", "one"],
      ["test", "two"],
    ]);
  });

  it("R10: a Line back to a Box that ran before carries the OUTPUT to that Box", () => {
    const board = flow(
      [box("fix"), box("review")],
      [],
      [line("forward", "fix", "review"), line("back", "review", "fix")],
    );

    const reviewed = finish(board, "review", "run-9", "Two problems left.");

    expect(sentTo(reviewed)).toEqual([["fix", "Two problems left."]]);
  });

  it("R8: a Line drawn from a Box that already finished carries its OUTPUT at once", () => {
    const finished = finish(flow([box("build"), box("test")], [], []), "build", "run-1", "Built.");

    const carried = applyBoardOperation(finished, {
      type: "line.add",
      line: line("l1", "build", "test"),
      carry: true,
    });
    const notCarried = applyBoardOperation(finished, {
      type: "line.add",
      line: line("l1", "build", "test"),
    });

    expect(sentTo(carried)).toEqual([["test", "Built."]]);
    expect(notCarried.lines).toHaveLength(1);
    expect(notCarried.deliveries).toEqual([]);
  });

  it("R10: a step that took a delivery no longer has it, so it is never taken twice", () => {
    const finished = finish(
      flow([box("build"), box("test")], [], [line("l1", "build", "test")]),
      "build",
      "run-1",
      "Built.",
    );
    const id = finished.deliveries[0]?.id ?? BoardDeliveryId.make("none");

    const taken = applyBoardOperation(finished, { type: "delivery.done", id });

    expect(taken.deliveries).toEqual([]);
    expect(applyBoardOperation(taken, { type: "delivery.done", id })).toBe(taken);
    // The turn that was already sent along the Line is not sent again.
    expect(finish(taken, "build", "run-1", "Built.")).toBe(taken);
  });

  it("R10: a delivery T3 Code could not take stays on the Board with the reason", () => {
    const finished = finish(
      flow([box("build"), box("test")], [], [line("l1", "build", "test")]),
      "build",
      "run-1",
      "Built.",
    );
    const id = finished.deliveries[0]?.id ?? BoardDeliveryId.make("none");

    const failed = applyBoardOperation(finished, {
      type: "delivery.fail",
      id,
      reason: "The Box needs a prompt, a location and a model to start.",
    });

    expect(failed.deliveries[0]?.failed).toBe(
      "The Box needs a prompt, a location and a model to start.",
    );
  });
});

describe("Lines", () => {
  const board = flow([box("a"), box("b")], [check("check"), start("start")], []);
  const add = (from: Board, added: BoardLine) =>
    applyBoardOperation(from, { type: "line.add", line: added });

  it("R10: a Line is drawn from one step to another, and removed", () => {
    const joined = add(board, line("l1", "a", "b"));

    expect(joined.lines).toEqual([line("l1", "a", "b")]);
    expect(
      applyBoardOperation(joined, { type: "line.remove", id: BoardLineId.make("l1") }).lines,
    ).toEqual([]);
  });

  it("R10: a Line needs two different steps that are on the Board, and joins them once", () => {
    const joined = add(board, line("l1", "a", "b"));

    expect(add(board, line("l2", "a", "a"))).toBe(board);
    expect(add(board, line("l2", "a", "gone"))).toBe(board);
    expect(add(joined, line("l2", "a", "b"))).toBe(joined);
    expect(add(joined, line("l1", "b", "a"))).toBe(joined);
    // The other direction is another Line: the Line back.
    expect(add(joined, line("l2", "b", "a")).lines).toHaveLength(2);
  });

  it("R11: a Check has one Line for yes and one for no, and no other step has either", () => {
    const yes = add(board, line("yes", "check", "a", "yes"));

    expect(add(board, line("l1", "check", "a"))).toBe(board);
    expect(add(board, line("l1", "a", "b", "yes"))).toBe(board);
    expect(add(yes, line("yes2", "check", "b", "yes"))).toBe(yes);
    expect(add(yes, line("no", "check", "b", "no")).lines).toHaveLength(2);
  });

  it("no Line points to a Start", () => {
    expect(add(board, line("l1", "a", "start"))).toBe(board);
    expect(add(board, line("l1", "start", "a")).lines).toHaveLength(1);
  });

  it("R8: removing a step removes its Lines and what was on its way to it", () => {
    const flowing = finish(
      flow(
        [box("a"), box("b")],
        [check("check")],
        [line("l1", "a", "b"), line("l2", "a", "check")],
      ),
      "a",
      "run-1",
      "done",
    );

    const withoutBox = applyBoardOperation(flowing, { type: "box.remove", id: stepId("b") });
    const withoutCheck = applyBoardOperation(withoutBox, {
      type: "step.remove",
      id: stepId("check"),
    });

    expect(withoutBox.lines).toEqual([line("l2", "a", "check")]);
    expect(sentTo(withoutBox)).toEqual([["check", "done"]]);
    expect(withoutCheck.lines).toEqual([]);
    expect(withoutCheck.deliveries).toEqual([]);
  });
});

describe("Check", () => {
  const board = flow(
    [box("scan"), box("fix"), box("report")],
    [check("check")],
    [
      line("in", "scan", "check"),
      line("yes", "check", "fix", "yes"),
      line("no", "check", "report", "no"),
    ],
  );
  const reached = finish(board, "scan", "run-1", "CVE-2026-1 in lodash");
  const delivery = reached.deliveries[0]?.id ?? BoardDeliveryId.make("none");
  const settle = (answer: "yes" | "no" | "failed", reason: string) =>
    applyBoardOperation(reached, { type: "check.settle", id: delivery, answer, reason });
  const lastOf = (settled: Board) =>
    settled.steps.flatMap((step) => (step.kind === "check" ? [step.last] : []));

  it("R11: an OUTPUT that reaches a Check waits there for the LLM call", () => {
    expect(sentTo(reached)).toEqual([["check", "CVE-2026-1 in lodash"]]);
  });

  it("R11: yes sends the OUTPUT along the Line for yes, with the reason the call gave", () => {
    const settled = settle("yes", "The OUTPUT names a CVE.");

    expect(sentTo(settled)).toEqual([["fix", "CVE-2026-1 in lodash"]]);
    expect(settled.deliveries[0]?.from).toBe("scan");
    expect(lastOf(settled)).toEqual([{ answer: "yes", reason: "The OUTPUT names a CVE." }]);
  });

  it("R11: no sends the OUTPUT along the Line for no", () => {
    expect(sentTo(settle("no", "Nothing found."))).toEqual([["report", "CVE-2026-1 in lodash"]]);
  });

  it("R11: a failed call is shown as failed and is never turned into a yes or a no", () => {
    const settled = settle("failed", "The provider did not answer.");

    expect(settled.deliveries).toEqual([]);
    expect(lastOf(settled)).toEqual([{ answer: "failed", reason: "The provider did not answer." }]);
  });

  it("R11: an answer is only ever one the call gave, never one sent in with the step", () => {
    const forged: BoardStep = {
      kind: "check",
      id: stepId("forged"),
      x: 0,
      y: 0,
      subCanvasId: null,
      question: "Ok?",
      model: null,
      last: { answer: "yes", reason: "preset" },
    };

    const added = applyBoardOperation(EMPTY_BOARD, { type: "step.add", step: forged });

    expect(added.steps[0]).not.toHaveProperty("last");
  });
});

describe("Human approval", () => {
  const board = flow(
    [box("validate"), box("pr")],
    [humanApproval("human")],
    [line("in", "validate", "human"), line("out", "human", "pr")],
  );
  const waiting = finish(board, "validate", "run-1", "All checks pass.");
  const delivery = waiting.deliveries[0]?.id ?? BoardDeliveryId.make("none");
  const approvedOf = (from: Board) =>
    from.steps.flatMap((step) => (step.kind === "humanApproval" ? [step.approved] : []));

  it("R12: an OUTPUT that reaches a Human approval waits there for the owner", () => {
    const asked = applyBoardOperation(waiting, {
      type: "delivery.ask",
      id: delivery,
      workflowRunId: "wf-1",
    });

    expect(sentTo(asked)).toEqual([["human", "All checks pass."]]);
    expect(asked.deliveries[0]?.workflowRunId).toBe("wf-1");
    expect(approvedOf(asked)).toEqual([false]);
  });

  it("R12: a Human approval that takes an OUTPUT no longer shows the ones it could not take", () => {
    const failed = applyBoardOperation(waiting, {
      type: "delivery.fail",
      id: delivery,
      reason: "Workflows are off on this server.",
    });
    const again = finish(failed, "validate", "run-2", "Second time.");
    const next = again.deliveries.find((candidate) => candidate.failed === undefined);
    const asked = applyBoardOperation(again, {
      type: "delivery.ask",
      id: next?.id ?? BoardDeliveryId.make("none"),
      workflowRunId: "wf-2",
    });

    expect(sentTo(asked)).toEqual([["human", "Second time."]]);
  });

  it("R12: when the owner approves, the OUTPUT goes along the step's Lines", () => {
    const approved = applyBoardOperation(waiting, {
      type: "humanApproval.approve",
      id: delivery,
    });

    expect(sentTo(approved)).toEqual([["pr", "All checks pass."]]);
    expect(approvedOf(approved)).toEqual([true]);
    // One approval sends one OUTPUT, however often it is reported.
    expect(applyBoardOperation(approved, { type: "humanApproval.approve", id: delivery })).toBe(
      approved,
    );
  });

  it("R12: an approved step waits again when the next OUTPUT reaches it", () => {
    const approved = applyBoardOperation(waiting, {
      type: "humanApproval.approve",
      id: delivery,
    });

    expect(approvedOf(finish(approved, "validate", "run-2", "Again."))).toEqual([false]);
  });

  it("R12: a step is never added as already approved", () => {
    const added = applyBoardOperation(EMPTY_BOARD, {
      type: "step.add",
      step: { ...humanApproval("human"), approved: true },
    });

    expect(approvedOf(added)).toEqual([false]);
  });

  it("R28: when the owner answers No, the OUTPUT stops at the step and the step says No", () => {
    const no = applyBoardOperation(waiting, { type: "humanApproval.no", id: delivery });

    expect(no.deliveries).toEqual([]);
    expect(no.steps[0]).toEqual({ ...humanApproval("human"), no: true });
    expect(applyBoardOperation(no, { type: "humanApproval.no", id: delivery })).toBe(no);
  });

  it("R28: a step that said No waits again when the next OUTPUT reaches it", () => {
    const no = applyBoardOperation(waiting, { type: "humanApproval.no", id: delivery });

    const again = finish(no, "validate", "run-2", "Again.");

    expect(again.steps[0]).toEqual(humanApproval("human"));
    expect(sentTo(again)).toEqual([["human", "Again."]]);
  });

  it("R28: a step is never added as already answered No", () => {
    const added = applyBoardOperation(EMPTY_BOARD, {
      type: "step.add",
      step: { ...humanApproval("human"), no: true },
    });

    expect(added.steps[0]).toEqual(humanApproval("human"));
  });
});

describe("running", () => {
  const ci = subCanvas("ci");
  const inCi = { subCanvasId: ci.id };
  const board = flow(
    [box("build", inCi), box("test", inCi), box("loose")],
    [start("start", ci.id)],
    [line("l1", "build", "test"), line("l2", "start", "build")],
    [ci],
  );

  it("R20: running a Sub-canvas runs its steps that no Line points to", () => {
    const run = applyBoardOperation(board, {
      type: "subCanvas.run",
      id: ci.id,
      runId: "run-a",
    });

    // The Start is the one step no Line points to, and it sends along its Line.
    expect(sentTo(run)).toEqual([["build", ""]]);
    expect(run.deliveries[0]?.from).toBeNull();
  });

  it("R20: a Sub-canvas with no Start runs its first Boxes", () => {
    const noStart = flow(
      [box("build", inCi), box("test", inCi), box("lint", inCi)],
      [],
      [line("l1", "build", "test")],
      [ci],
    );

    const run = applyBoardOperation(noStart, { type: "subCanvas.run", id: ci.id, runId: "r" });

    expect(sentTo(run)).toEqual([
      ["build", ""],
      ["lint", ""],
    ]);
  });

  it("R3: two Sub-canvases run at the same time, each with its own deliveries", () => {
    const docs = subCanvas("docs");
    const both = flow(
      [box("build", inCi), box("write", { subCanvasId: docs.id })],
      [],
      [],
      [ci, docs],
    );

    const run = applyBoardOperations(both, [
      { type: "subCanvas.run", id: ci.id, runId: "r1" },
      { type: "subCanvas.run", id: docs.id, runId: "r2" },
    ]).board;

    expect(sentTo(run)).toEqual([
      ["build", ""],
      ["write", ""],
    ]);
  });

  it("R20: running the same Sub-canvas again is a new run", () => {
    const once = applyBoardOperation(board, { type: "subCanvas.run", id: ci.id, runId: "a" });
    const twice = applyBoardOperation(once, { type: "subCanvas.run", id: ci.id, runId: "b" });

    // The new run takes the place of the one before: what that one still had on its way is gone.
    expect(twice.deliveries.map((delivery) => delivery.id)).toEqual(["run:b>l2"]);
    expect(applyBoardOperation(twice, { type: "subCanvas.run", id: ci.id, runId: "b" })).toBe(
      twice,
    );
  });

  it("R7: one step is run by itself", () => {
    const run = applyBoardOperation(board, { type: "step.run", id: stepId("loose"), runId: "r" });

    expect(sentTo(run)).toEqual([["loose", ""]]);
  });

  describe("R26: a run starts new chats", () => {
    const ofRun = boardRunGroup({ runId: "r", subCanvasName: ci.name, at: undefined });
    const chat = (id: string) => ({
      threadId: ThreadId.make(`thread-${id}`),
      output: { runId: runId(`turn-${id}`), text: `OUTPUT of ${id}` },
    });
    const ran = flow(
      [
        box("build", { ...inCi, ...chat("build") }),
        box("test", { ...inCi, ...chat("test") }),
        box("loose", chat("loose")),
      ],
      [
        start("start", ci.id),
        { ...check("check", ci.id), last: { answer: "yes", reason: "It passed." } },
        { ...humanApproval("human"), approved: true },
      ],
      [
        line("l1", "start", "build"),
        line("l2", "build", "test"),
        line("l3", "test", "check"),
        line("l4", "check", "human", "yes"),
      ],
      [ci],
    );

    it("every Box the run reaches lets go of its chat and OUTPUT, and the others keep theirs", () => {
      const run = applyBoardOperation(ran, { type: "subCanvas.run", id: ci.id, runId: "r" });

      expect(run.boxes).toEqual([
        box("build", { ...inCi, run: ofRun }),
        box("test", { ...inCi, run: ofRun }),
        ran.boxes[2],
      ]);
      expect(run.boxes[2]).toBe(ran.boxes[2]);
      expect(sentTo(run)).toEqual([["build", ""]]);
    });

    it("a Check and a Human approval the run reaches lose the answer of the run before", () => {
      const run = applyBoardOperation(ran, { type: "subCanvas.run", id: ci.id, runId: "r" });

      expect(run.steps).toEqual([
        start("start", ci.id),
        check("check", ci.id),
        humanApproval("human"),
      ]);
    });

    it("what an earlier run still had on its way to those steps is dropped", () => {
      const earlier = finish(ran, "build", "turn-2", "Late OUTPUT of the run before.");
      expect(sentTo(earlier)).toEqual([["test", "Late OUTPUT of the run before."]]);

      const run = applyBoardOperation(earlier, { type: "subCanvas.run", id: ci.id, runId: "r" });

      expect(sentTo(run)).toEqual([["build", ""]]);
    });

    it("a Box that is run by itself starts a new chat, and so does every Box after it", () => {
      const run = applyBoardOperation(ran, { type: "step.run", id: stepId("build"), runId: "r" });

      expect(run.boxes).toEqual([
        box("build", { ...inCi, run: ofRun }),
        box("test", { ...inCi, run: ofRun }),
        ran.boxes[2],
      ]);
      expect(sentTo(run)).toEqual([["build", ""]]);
    });

    it("a Box that waits for a start of the run before no longer becomes that chat", () => {
      const starting = flow(
        [box("build", { startingThreadId: ThreadId.make("thread-old") })],
        [],
        [],
      );

      const run = applyBoardOperations(starting, [
        { type: "step.run", id: stepId("build"), runId: "r" },
        {
          type: "box.setThread",
          id: BoardBoxId.make("build"),
          threadId: ThreadId.make("thread-old"),
        },
      ]);

      expect(run.applied).toEqual([true, false]);
      expect(run.board.boxes).toEqual([box("build")]);
    });

    it("the steps a run reaches are where it starts and every step a Line leads to from there", () => {
      const ids = (run: Parameters<typeof stepsRunReaches>[1]) =>
        stepsRunReaches(ran, run).map((step) => step.id);

      expect(ids({ type: "subCanvas.run", id: ci.id })).toEqual([
        "build",
        "test",
        "start",
        "check",
        "human",
      ]);
      expect(ids({ type: "step.run", id: stepId("test") })).toEqual(["test", "check", "human"]);
      expect(ids({ type: "step.run", id: stepId("loose") })).toEqual(["loose"]);
    });
  });

  describe("R30: every run of a Sub-canvas is kept, as a T3 Code thread group", () => {
    const named = subCanvas("ci", { name: "Release train" });
    const other = subCanvas("docs", { name: "Docs" });
    const onBoard = flow(
      [box("build", inCi), box("notes", { subCanvasId: other.id }), box("loose")],
      [start("start", ci.id)],
      [line("l1", "start", "build"), line("l2", "build", "notes")],
      [named, other],
    );
    const groupOf = (board: Board, id: string) => board.boxes.find((entry) => entry.id === id)?.run;

    it("the Board's own group and a run's group are the Board's, and no other group is", () => {
      const ofRun = boardRunGroup({ runId: "one", subCanvasName: "Docs", at: "1 Jan 14:05" });

      expect(isBoardGroup(BOARD_THREAD_GROUP)).toBe(true);
      expect(isBoardGroup(ofRun)).toBe(true);
      expect(isBoardGroup({ id: "factory-boards" })).toBe(false);
      expect(isBoardGroup(null)).toBe(false);
      expect(isBoardGroup(undefined)).toBe(false);
    });

    it("a run is named by its Sub-canvas and when it started, and has its own group", () => {
      const first = boardRunGroup({
        runId: "a",
        subCanvasName: "Release train",
        at: "1 Jan 14:05",
      });
      const second = boardRunGroup({
        runId: "b",
        subCanvasName: "Release train",
        at: "1 Jan 15:40",
      });

      expect(first).toEqual({ id: "factory-board-run-a", name: "Release train · run 1 Jan 14:05" });
      expect(second.id).not.toBe(first.id);
    });

    it("the group is one T3 Code accepts, whatever the run's id and the Sub-canvas's name are", () => {
      const group = boardRunGroup({
        runId: `run 1/${"x".repeat(80)}`,
        subCanvasName: `  ${"Long name ".repeat(12)}\n`,
        at: "1 Jan 14:05",
      });

      expect(group.id).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
      expect(group.name.length).toBeLessThanOrEqual(80);
      expect(group.name.endsWith(" · run 1 Jan 14:05")).toBe(true);
      expect(boardRunGroup({ runId: "r", subCanvasName: " ", at: undefined }).name).toBe(
        "Sub-canvas · run",
      );
    });

    it("every Box the run reaches is of that run, also one in another Sub-canvas", () => {
      const run = applyBoardOperation(onBoard, {
        type: "subCanvas.run",
        id: ci.id,
        runId: "r",
        at: "1 Jan 14:05",
      });
      const group = { id: "factory-board-run-r", name: "Release train · run 1 Jan 14:05" };

      expect(groupOf(run, "build")).toEqual(group);
      expect(groupOf(run, "notes")).toEqual(group);
      expect(groupOf(run, "loose")).toBeUndefined();
    });

    it("the next run is a new group, and a Box it does not reach stays of the run before", () => {
      const first = applyBoardOperation(onBoard, { type: "subCanvas.run", id: ci.id, runId: "a" });
      const second = applyBoardOperation(first, {
        type: "step.run",
        id: stepId("notes"),
        runId: "b",
      });

      expect(groupOf(second, "build")?.id).toBe("factory-board-run-a");
      expect(groupOf(second, "notes")).toEqual({ id: "factory-board-run-b", name: "Docs · run" });
    });

    it("a run of a step that is part of no Sub-canvas is of no Sub-canvas", () => {
      const reached = flow(
        [box("loose", { run: { id: "factory-board-run-a", name: "Docs · run" } })],
        [],
        [],
      );

      const run = applyBoardOperation(reached, {
        type: "step.run",
        id: stepId("loose"),
        runId: "b",
      });

      expect(run.boxes).toEqual([box("loose")]);
    });

    it("a Box joined by a Line after the run started is of that run once its OUTPUT reaches it", () => {
      const group = { id: "factory-board-run-r", name: "Release train · run 1 Jan 14:05" };
      const running = applyBoardOperations(onBoard, [
        { type: "subCanvas.run", id: ci.id, runId: "r", at: "1 Jan 14:05" },
        { type: "box.add", box: box("late", inCi) },
        { type: "line.add", line: line("l3", "build", "late") },
      ]).board;
      expect(groupOf(running, "late")).toBeUndefined();

      const finished = applyBoardOperation(running, {
        type: "box.setOutput",
        id: BoardBoxId.make("build"),
        runId: RunId.make("turn-1"),
        text: "Built.",
      });

      expect(groupOf(finished, "late")).toEqual(group);
      expect(finished.deliveries.find((delivery) => delivery.to === "late")?.run).toEqual(group);
    });

    it("an OUTPUT of no run takes a Box with no chat out of the run that reached it before", () => {
      const earlier = { id: "factory-board-run-a", name: "Docs · run" };
      const board = flow(
        [box("loose"), box("notes", { subCanvasId: other.id, run: earlier })],
        [],
        [line("l1", "loose", "notes")],
        [named, other],
      );

      const sent = applyBoardOperation(board, {
        type: "box.setOutput",
        id: BoardBoxId.make("loose"),
        runId: RunId.make("turn-1"),
        text: "Done.",
      });

      expect(groupOf(sent, "notes")).toBeUndefined();
    });

    it("an OUTPUT that reaches a Box with a chat leaves that Box of the run it is of", () => {
      const earlier = { id: "factory-board-run-a", name: "Docs · run" };
      const board = flow(
        [
          box("loose"),
          box("notes", { subCanvasId: other.id, run: earlier, threadId: ThreadId.make("t-1") }),
        ],
        [],
        [line("l1", "loose", "notes")],
        [named, other],
      );

      const sent = applyBoardOperation(board, {
        type: "box.setOutput",
        id: BoardBoxId.make("loose"),
        runId: RunId.make("turn-1"),
        text: "Done.",
      });

      expect(groupOf(sent, "notes")).toEqual(earlier);
    });

    it("a Box that is added is of no run, whatever was sent in", () => {
      const added = applyBoardOperation(boardOf([], []), {
        type: "box.add",
        box: box("new", { run: { id: "factory-board-run-a", name: "Docs · run" } }),
      });

      expect(added.boxes).toEqual([box("new")]);
    });
  });

  describe("R32: the project of a Sub-canvas is picked for the Sub-canvas", () => {
    const alpha = ProjectId.make("alpha");
    const beta = ProjectId.make("beta");
    const pick = (onBoard: Board, location: ProjectId) =>
      applyBoardOperation(onBoard, { type: "subCanvas.update", id: ci.id, location });
    const locationOf = (onBoard: Board, id: string) =>
      onBoard.boxes.find((entry) => entry.id === id)?.location;

    it("R32: picking a project puts the Sub-canvas and every Box of it there, and no other Box", () => {
      const mixed = flow(
        [
          box("build", { ...inCi, location: alpha }),
          box("test", inCi),
          box("loose", { location: alpha }),
        ],
        [],
        [],
        [ci],
      );

      const picked = pick(mixed, beta);

      expect(picked.subCanvases).toEqual([{ ...ci, location: beta }]);
      expect(locationOf(picked, "build")).toBe(beta);
      expect(locationOf(picked, "test")).toBe(beta);
      expect(locationOf(picked, "loose")).toBe(alpha);
    });

    it("R32: a Box that has its chat is put there too, for the chat it starts next", () => {
      const ran = flow(
        [box("build", { ...inCi, location: alpha, threadId: ThreadId.make("thread-1") })],
        [],
        [],
        [ci],
      );

      expect(locationOf(pick(ran, beta), "build")).toBe(beta);
    });

    it("R32: a Box whose start is asked for keeps the location it was asked with", () => {
      const starting = flow(
        [box("build", { ...inCi, location: alpha, startingThreadId: ThreadId.make("thread-1") })],
        [],
        [],
        [ci],
      );

      expect(locationOf(pick(starting, beta), "build")).toBe(alpha);
    });

    it("R32: picking the project the Sub-canvas has still puts a Box of another project there", () => {
      const own = flow(
        [box("build", { ...inCi, location: alpha })],
        [],
        [],
        [{ ...ci, location: beta }],
      );

      const picked = pick(own, beta);

      expect(locationOf(picked, "build")).toBe(beta);
      expect(pick(picked, beta)).toBe(picked);
    });

    it("R32: a Box added with no location takes the project of its Sub-canvas", () => {
      const own = flow([], [], [], [{ ...ci, location: beta }]);
      const add = (entry: BoardBox) => applyBoardOperation(own, { type: "box.add", box: entry });

      expect(add(box("new", inCi)).boxes).toEqual([box("new", { ...inCi, location: beta })]);
      expect(add(box("new", { ...inCi, location: alpha })).boxes[0]?.location).toBe(alpha);
      expect(add(box("new")).boxes[0]?.location).toBeNull();
    });

    it("R32: the project of a Sub-canvas is the one picked for it, else the one its Boxes are in", () => {
      const inAlpha = box("build", { ...inCi, location: alpha });
      const picked = flow([inAlpha], [], [], [{ ...ci, location: beta }]);
      const stored = flow([inAlpha, box("test", inCi)], [], [], [ci]);
      const several = flow([inAlpha, box("test", { ...inCi, location: beta })], [], [], [ci]);

      expect(subCanvasProject(picked, ci.id)).toBe(beta);
      expect(subCanvasProject(stored, ci.id)).toBe(alpha);
      expect(subCanvasProject(several, ci.id)).toBeNull();
      expect(subCanvasProject(flow([], [], [], [ci]), ci.id)).toBeNull();
      expect(subCanvasProject(picked, null)).toBeNull();
    });

    it("R32: a Box added to a Sub-canvas with no project of its own takes the one its Boxes are in", () => {
      const stored = flow([box("build", { ...inCi, location: alpha })], [], [], [ci]);

      const added = applyBoardOperation(stored, { type: "box.add", box: box("new", inCi) });

      expect(added.boxes[1]?.location).toBe(alpha);
    });
  });

  describe("R33: each Sub-canvas keeps its history, one entry for each run", () => {
    const named = subCanvas("ci", { name: "Release train" });
    const onBoard = flow(
      [box("build", { ...inCi, ...ready }), box("test", { ...inCi, ...ready })],
      [start("start", ci.id)],
      [line("l1", "start", "build"), line("l2", "build", "test")],
      [named],
    );
    const runOf = (on: Board, run: string) =>
      applyBoardOperation(on, { type: "subCanvas.run", id: ci.id, runId: run, at: "1 Jan 14:05" });
    const group = (run: string) => ({
      id: `factory-board-run-${run}`,
      name: "Release train · run 1 Jan 14:05",
    });
    const started = (on: Board, id: string, thread: string) =>
      applyBoardOperations(on, [
        {
          type: "box.claimStart",
          id: BoardBoxId.make(id),
          threadId: ThreadId.make(thread),
          ...ready,
        },
        { type: "box.setThread", id: BoardBoxId.make(id), threadId: ThreadId.make(thread) },
      ]).board;
    const chat = (id: string, thread: string) => ({
      boxId: BoardBoxId.make(id),
      threadId: ThreadId.make(thread),
    });

    it("R33: a run is one entry of its Sub-canvas from when it starts, and only one", () => {
      const run = runOf(onBoard, "a");

      expect(run.runs).toEqual([{ group: group("a"), subCanvasId: ci.id, chats: [] }]);
      // The same run asked again once what it sent has been taken: still its one entry.
      expect(runOf({ ...run, deliveries: [] }, "a").runs).toBe(run.runs);
    });

    it("R33: a chat the run starts is in the run's entry, once, under the Box it is the chat of", () => {
      const first = started(runOf(onBoard, "a"), "build", "thread-1");
      const both = started(first, "test", "thread-2");

      expect(both.runs).toEqual([
        {
          group: group("a"),
          subCanvasId: ci.id,
          chats: [chat("build", "thread-1"), chat("test", "thread-2")],
        },
      ]);
    });

    it("R33: older runs stay, oldest first, each with its own chats", () => {
      const first = started(runOf(onBoard, "a"), "build", "thread-1");
      const second = started(runOf(first, "b"), "build", "thread-2");

      expect(second.runs.map((entry) => [entry.group.id, entry.chats])).toEqual([
        ["factory-board-run-a", [chat("build", "thread-1")]],
        ["factory-board-run-b", [chat("build", "thread-2")]],
      ]);
    });

    it("R33: a chat of a Box in another Sub-canvas is in the entry of the run that reached it", () => {
      const docs = subCanvas("docs");
      const across = flow(
        [box("build", { ...inCi, ...ready }), box("notes", { subCanvasId: docs.id, ...ready })],
        [start("start", ci.id)],
        [line("l1", "start", "build"), line("l2", "build", "notes")],
        [named, docs],
      );

      const ran = started(runOf(across, "a"), "notes", "thread-9");

      expect(ran.runs).toEqual([
        { group: group("a"), subCanvasId: ci.id, chats: [chat("notes", "thread-9")] },
      ]);
    });

    it("R33: a chat no run started is kept with its Sub-canvas when a run makes its Box let go", () => {
      const byHand = started(onBoard, "build", "thread-0");
      expect(byHand.runs).toEqual([]);

      const run = runOf(byHand, "a");

      expect(run.runs).toEqual([
        { group: BOARD_THREAD_GROUP, subCanvasId: ci.id, chats: [chat("build", "thread-0")] },
        { group: group("a"), subCanvasId: ci.id, chats: [] },
      ]);
    });

    it("R33: a start that made no chat is in no history", () => {
      const asked = applyBoardOperation(runOf(onBoard, "a"), {
        type: "box.claimStart",
        id: BoardBoxId.make("build"),
        threadId: ThreadId.make("thread-1"),
        ...ready,
      });
      const next = runOf(asked, "b");
      expect(next.runs[0]?.chats).toEqual([chat("build", "thread-1")]);

      const released = applyBoardOperation(next, {
        type: "box.releaseStart",
        id: BoardBoxId.make("build"),
        threadId: ThreadId.make("thread-1"),
      });

      expect(released.runs.map((entry) => entry.chats)).toEqual([[], []]);
    });

    it("R33: one chat is in one entry, also when it is dropped back onto a Box and run again", () => {
      const first = started(runOf(onBoard, "a"), "build", "thread-1");
      const second = started(runOf(first, "b"), "build", "thread-2");
      const droppedBack = applyBoardOperation(second, {
        type: "box.add",
        box: box("again", { ...inCi, ...ready, threadId: ThreadId.make("thread-1") }),
      });

      const third = runOf(droppedBack, "c");

      expect(third.runs.map((entry) => [entry.group.id, entry.chats])).toEqual([
        ["factory-board-run-a", [chat("build", "thread-1")]],
        ["factory-board-run-b", [chat("build", "thread-2")]],
        ["factory-board-run-c", []],
      ]);
    });

    it("R33: the chats no run started have an entry only while there is one of them", () => {
      const asked = applyBoardOperation(onBoard, {
        type: "box.claimStart",
        id: BoardBoxId.make("build"),
        threadId: ThreadId.make("thread-0"),
        ...ready,
      });
      const run = runOf(asked, "a");
      expect(run.runs.map((entry) => entry.group.id)).toEqual([
        BOARD_THREAD_GROUP.id,
        "factory-board-run-a",
      ]);

      const released = applyBoardOperation(run, {
        type: "box.releaseStart",
        id: BoardBoxId.make("build"),
        threadId: ThreadId.make("thread-0"),
      });

      expect(released.runs).toEqual([{ group: group("a"), subCanvasId: ci.id, chats: [] }]);
    });

    it("R33: a start a run asked for stays in the run's entry when its Box is removed", () => {
      const asked = applyBoardOperation(runOf(onBoard, "a"), {
        type: "box.claimStart",
        id: BoardBoxId.make("build"),
        threadId: ThreadId.make("thread-1"),
        ...ready,
      });

      const removed = applyBoardOperation(asked, {
        type: "box.remove",
        id: BoardBoxId.make("build"),
      });

      expect(removed.runs[0]?.chats).toEqual([chat("build", "thread-1")]);
      // T3 Code refused that start: no chat was made, so none is listed.
      const released = applyBoardOperation(removed, {
        type: "box.releaseStart",
        id: BoardBoxId.make("build"),
        threadId: ThreadId.make("thread-1"),
      });
      expect(released.runs[0]?.chats).toEqual([]);
    });

    it("R33: a chat has a history to be in when its Box is in a Sub-canvas or its run has an entry", () => {
      const run = runOf(onBoard, "a");

      expect(boxChatIsKept([], box("build", inCi))).toBe(true);
      expect(boxChatIsKept(run.runs, box("loose"))).toBe(false);
      expect(boxChatIsKept(run.runs, box("loose", { run: group("a") }))).toBe(true);
      expect(boxChatIsKept(run.runs, box("loose", { run: group("z") }))).toBe(false);
    });

    it("R33: the history of a Sub-canvas goes when the Sub-canvas is removed, and no other", () => {
      const docs = subCanvas("docs");
      const kept = { group: group("z"), subCanvasId: docs.id, chats: [] };
      const ran = { ...runOf({ ...onBoard, subCanvases: [named, docs] }, "a"), runs: [kept] };
      const both = runOf(ran, "a");

      const removed = applyBoardOperation(both, { type: "subCanvas.remove", id: ci.id });

      expect(removed.runs).toEqual([kept]);
    });

    it("R33: a Board stored before its history was kept gets the runs its Boxes are of", () => {
      const before = flow(
        [
          box("build", { ...inCi, run: group("a"), threadId: ThreadId.make("thread-1") }),
          box("test", { ...inCi, run: group("a"), threadId: ThreadId.make("thread-2") }),
          box("idle", { ...inCi, run: group("a") }),
          box("loose", { threadId: ThreadId.make("thread-3") }),
        ],
        [],
        [],
        [named],
      );

      const read = withHistoryOfBoxes(before);

      expect(read.runs).toEqual([
        {
          group: group("a"),
          subCanvasId: ci.id,
          chats: [chat("build", "thread-1"), chat("test", "thread-2")],
        },
      ]);
      expect(withHistoryOfBoxes(read)).toBe(read);
    });
  });

  describe("R34: every live run stays on the Board", () => {
    const onBoard = flow(
      [box("build", { ...inCi, ...ready })],
      [start("start", ci.id)],
      [line("l1", "start", "build")],
      [ci],
    );
    const runOf = (on: Board, run: string) =>
      applyBoardOperation(on, { type: "subCanvas.run", id: ci.id, runId: run });
    const started = (on: Board, thread: string) =>
      applyBoardOperations(on, [
        {
          type: "box.claimStart",
          id: BoardBoxId.make("build"),
          threadId: ThreadId.make(thread),
          ...ready,
        },
        { type: "box.setThread", id: BoardBoxId.make("build"), threadId: ThreadId.make(thread) },
      ]).board;

    it("R34: a second run leaves the chat of the first run on the Board, in the first run's entry", () => {
      const first = started(runOf(onBoard, "a"), "thread-1");
      const second = started(runOf(first, "b"), "thread-2");

      expect(second.boxes[0]?.threadId).toBe("thread-2");
      expect(second.runs.map((entry) => entry.chats.map((chat) => chat.threadId))).toEqual([
        ["thread-1"],
        ["thread-2"],
      ]);
    });

    it("R34: a chat whose start was still asked for when the next run began is kept too", () => {
      const asked = applyBoardOperation(runOf(onBoard, "a"), {
        type: "box.claimStart",
        id: BoardBoxId.make("build"),
        threadId: ThreadId.make("thread-1"),
        ...ready,
      });

      const second = runOf(asked, "b");

      expect(second.runs.map((entry) => entry.chats.map((chat) => chat.threadId))).toEqual([
        ["thread-1"],
        [],
      ]);
    });
  });
});

describe("a Sub-canvas and its steps", () => {
  const ci = subCanvas("ci");

  it("a step dropped into a Sub-canvas is part of it, and one taken out is not", () => {
    const board = flow([box("build")], [check("check")], [], [ci]);

    const inside = applyBoardOperations(board, [
      { type: "box.update", id: stepId("build"), subCanvasId: ci.id },
      { type: "step.update", id: stepId("check"), subCanvasId: ci.id },
    ]).board;
    const outside = applyBoardOperation(inside, {
      type: "box.update",
      id: stepId("build"),
      subCanvasId: null,
    });

    expect(inside.boxes[0]?.subCanvasId).toBe(ci.id);
    expect(inside.steps[0]?.subCanvasId).toBe(ci.id);
    expect(outside.boxes[0]?.subCanvasId).toBeNull();
  });

  it("a step cannot be part of a Sub-canvas that is not on the Board", () => {
    const board = flow([box("build")], [], [], [ci]);

    expect(
      applyBoardOperation(board, {
        type: "box.update",
        id: stepId("build"),
        subCanvasId: BoardSubCanvasId.make("gone"),
      }),
    ).toBe(board);
    expect(
      applyBoardOperation(board, {
        type: "box.add",
        box: box("test", { subCanvasId: BoardSubCanvasId.make("gone") }),
      }),
    ).toBe(board);
  });

  it("R27: removing a Sub-canvas removes everything in it", () => {
    const board = finish(
      flow(
        [box("build", { subCanvasId: ci.id }), box("loose"), box("after")],
        [check("check", ci.id)],
        [
          line("inside", "build", "check"),
          line("out", "check", "after", "yes"),
          line("in", "loose", "build"),
          line("apart", "loose", "after"),
        ],
        [ci],
      ),
      "loose",
      "run-1",
      "On its way.",
    );

    const removed = applyBoardOperation(board, { type: "subCanvas.remove", id: ci.id });

    expect(removed.subCanvases).toEqual([]);
    expect(removed.boxes.map((entry) => entry.id)).toEqual(["loose", "after"]);
    expect(removed.steps).toEqual([]);
    // The Lines and deliveries of what stays are untouched.
    expect(removed.lines).toEqual([line("apart", "loose", "after")]);
    expect(sentTo(removed)).toEqual([["after", "On its way."]]);
  });

  it("no two steps share an id, whatever their kinds", () => {
    const board = flow([box("build")], [check("check")], []);

    expect(applyBoardOperation(board, { type: "step.add", step: check("build") })).toBe(board);
    expect(applyBoardOperation(board, { type: "box.add", box: box("check") })).toBe(board);
  });

  it("R9: a Box is never added with an OUTPUT of its own", () => {
    const added = applyBoardOperation(EMPTY_BOARD, {
      type: "box.add",
      box: box("build", { output: { runId: runId("run-1"), text: "preset" } }),
    });

    expect(added.boxes[0]).not.toHaveProperty("output");
  });
});

describe("export and import", () => {
  const ci = subCanvas("ci", { name: "CI/CD", x: 100, y: 200, colour: "amber" });
  const model = { instanceId: ProviderInstanceId.make("claude"), model: "haiku" };
  const ran = finish(
    flow(
      [
        box("code", {
          subCanvasId: ci.id,
          x: 120,
          y: 260,
          prompt: "Make the change",
          location: ProjectId.make("project-1"),
          model,
          threadId: ThreadId.make("thread-1"),
        }),
        box("pr", { subCanvasId: ci.id, x: 500, y: 260, prompt: "Open the pull request" }),
        box("elsewhere"),
      ],
      [
        { ...check("valid", ci.id), x: 300, y: 260, last: { answer: "yes", reason: "ok" } },
        { ...humanApproval("human"), subCanvasId: ci.id, approved: true },
        start("start", ci.id),
      ],
      [
        line("l0", "start", "code"),
        line("l1", "code", "valid"),
        line("l2", "valid", "human", "yes"),
        line("l3", "valid", "code", "no"),
        line("l4", "human", "pr"),
        line("out", "pr", "elsewhere"),
      ],
      [ci],
    ),
    "code",
    "run-1",
    "secret final response",
  );
  const file = exportSubCanvas(ran, ci.id);
  let next = 0;
  const imported = (location: string | null) => {
    next = 0;
    if (file === null) return EMPTY_BOARD;
    return applyBoardOperations(
      EMPTY_BOARD,
      importSubCanvasOperations(file, {
        subCanvasId: BoardSubCanvasId.make("copy"),
        at: { x: 1000, y: 0 },
        location: location === null ? null : ProjectId.make(location),
        newId: () => `new-${next++}`,
      }),
    ).board;
  };

  it("R14: an exported file holds what recreates the Sub-canvas, and nothing of a run", () => {
    const text = JSON.stringify(file);

    expect(file?.boxes).toEqual([
      { id: "code", x: 20, y: 60, prompt: "Make the change", model },
      { id: "pr", x: 400, y: 60, prompt: "Open the pull request", model: null },
    ]);
    expect(file?.steps.map((step) => step.kind)).toEqual(["check", "humanApproval", "start"]);
    // The Line that leaves the Sub-canvas is not part of it.
    expect(file?.lines.map((entry) => entry.id)).toEqual(["l0", "l1", "l2", "l3", "l4"]);
    for (const absent of ["thread-1", "secret final response", "project-1", "run-1", "approved"]) {
      expect(text).not.toContain(absent);
    }
    expect(exportSubCanvas(ran, BoardSubCanvasId.make("gone"))).toBeNull();
  });

  it("R14: importing recreates every Box, Check, Human approval, Start and Line", () => {
    const board = imported("project-2");

    expect(board.subCanvases).toEqual([
      { ...ci, id: "copy", x: 1000, y: 0, location: "project-2" },
    ]);
    expect(board.boxes.map((entry) => [entry.prompt, entry.x, entry.y, entry.subCanvasId])).toEqual(
      [
        ["Make the change", 1020, 60, "copy"],
        ["Open the pull request", 1400, 60, "copy"],
      ],
    );
    expect(board.steps.map((step) => step.kind)).toEqual(["check", "humanApproval", "start"]);
    expect(board.lines).toHaveLength(5);
    expect(board.lines.filter((entry) => entry.branch !== undefined)).toHaveLength(2);
    // The Line back still closes the loop in the copy.
    const code = board.boxes[0]?.id;
    expect(board.lines.some((entry) => entry.to === code && entry.branch === "no")).toBe(true);
  });

  it("R14: used at another location, the copy has that location and nothing in it has run", () => {
    const board = imported("project-2");

    expect(board.boxes.every((entry) => entry.location === "project-2")).toBe(true);
    expect(board.boxes.every((entry) => entry.threadId === null)).toBe(true);
    expect(board.boxes.some((entry) => "output" in entry)).toBe(false);
    expect(board.steps.some((step) => step.kind === "check" && step.last !== undefined)).toBe(
      false,
    );
    expect(board.steps.some((step) => step.kind === "humanApproval" && step.approved)).toBe(false);
    expect(board.deliveries).toEqual([]);
  });

  it("R32: imported with no location, the Sub-canvas and its Boxes have none until one is picked", () => {
    const board = imported(null);

    expect(board.subCanvases).toEqual([{ ...ci, id: "copy", x: 1000, y: 0 }]);
    expect(board.boxes.every((entry) => entry.location === null)).toBe(true);

    const picked = applyBoardOperation(board, {
      type: "subCanvas.update",
      id: BoardSubCanvasId.make("copy"),
      location: ProjectId.make("project-3"),
    });

    expect(picked.boxes.every((entry) => entry.location === "project-3")).toBe(true);
  });

  it("R14: a file that was exported is read back as the same Sub-canvas", () => {
    expect(readSubCanvasFile(JSON.stringify(file))).toEqual({ file });
  });

  it("R14: a damaged file is refused, with what is wrong", () => {
    const broken = { ...file, lines: [line("l9", "code", "missing")] };
    const twice = { ...file, boxes: [...(file?.boxes ?? []), ...(file?.boxes ?? [])] };

    expect(readSubCanvasFile("{ not json")).toEqual({ problem: "notJson" });
    expect(readSubCanvasFile(JSON.stringify({ name: "x" }))).toEqual({
      problem: "notASubCanvas",
    });
    expect(readSubCanvasFile(JSON.stringify({ ...file, boxes: "none" }))).toEqual({
      problem: "notASubCanvas",
    });
    expect(readSubCanvasFile(JSON.stringify(broken))).toEqual({ problem: "brokenLines" });
    expect(readSubCanvasFile(JSON.stringify(twice))).toEqual({ problem: "brokenLines" });
  });

  it("R14: a file with a Line the Board does not take is refused whole", () => {
    const toItself = { ...file, lines: [...(file?.lines ?? []), line("l9", "code", "code")] };
    const lines = file?.lines ?? [];
    const drawnTwice = {
      ...file,
      lines: [...lines, ...lines.map((l) => ({ ...l, id: `${l.id}-2` }))],
    };

    expect(readSubCanvasFile(JSON.stringify(toItself))).toEqual({ problem: "brokenLines" });
    expect(readSubCanvasFile(JSON.stringify(drawnTwice))).toEqual({ problem: "brokenLines" });
  });
});

describe("Hooks that start a Sub-canvas by themselves", () => {
  const ci = subCanvas("ci", { name: "CI/CD" });
  const docs = subCanvas("docs", { name: "Docs" });
  const inCi = { subCanvasId: ci.id };
  const inDocs = { subCanvasId: docs.id };
  const fire = (on: Board, id: string, run: string) =>
    applyBoardOperation(on, { type: "hook.fire", id: stepId(id), runId: run, at: "2 Jan 09:00" });
  const onBoard = flow(
    [box("review", inCi), box("post", inCi)],
    [hook("new-pr")],
    [line("l1", "new-pr", "review"), line("l2", "review", "post")],
    [ci],
  );

  it("R39: a Hook is added on its own, outside every Sub-canvas, and joined by a Line afterwards", () => {
    const added = applyBoardOperation(flow([box("review", inCi)], [], [], [ci]), {
      type: "step.add",
      step: hook("new-pr"),
    });
    const joined = applyBoardOperation(added, {
      type: "line.add",
      line: line("l1", "new-pr", "review"),
    });

    expect(added.steps).toEqual([hook("new-pr")]);
    expect(added.lines).toEqual([]);
    expect(joined.lines).toEqual([line("l1", "new-pr", "review")]);
  });

  it("R39: no Line points to a Hook", () => {
    const after = applyBoardOperation(onBoard, {
      type: "line.add",
      line: line("back", "post", "new-pr"),
    });

    expect(after).toBe(onBoard);
  });

  it("R36: when what the Hook waits for happens, what its Lines lead to starts", () => {
    const fired = fire(onBoard, "new-pr", "a");

    expect(sentTo(fired)).toEqual([["review", ""]]);
  });

  it("R36: a run a Hook started is a run like any other: of its Sub-canvas, and in its history", () => {
    const fired = fire(onBoard, "new-pr", "a");
    const group = { id: "factory-board-run-a", name: "CI/CD · run 2 Jan 09:00" };

    expect(fired.runs).toEqual([{ group, subCanvasId: ci.id, chats: [] }]);
    // Every Box the run reaches is of it, so each chat starts in the run's group (R30).
    expect(fired.boxes.map((each) => each.run)).toEqual([group, group]);
    expect(fired.deliveries[0]?.run).toEqual(group);
  });

  it("R36: the same happening asked twice is one run", () => {
    const fired = fire(onBoard, "new-pr", "a");

    expect(fire(fired, "new-pr", "a")).toBe(fired);
    expect(fire(fired, "new-pr", "b").runs).toHaveLength(2);
  });

  it("R36: a paused Hook starts nothing by itself, and still runs when the owner runs it", () => {
    const paused = applyBoardOperation(onBoard, {
      type: "step.update",
      id: stepId("new-pr"),
      paused: true,
    });
    const byHand = applyBoardOperation(paused, {
      type: "step.run",
      id: stepId("new-pr"),
      runId: "a",
    });

    expect(fire(paused, "new-pr", "a")).toBe(paused);
    expect(sentTo(byHand)).toEqual([["review", ""]]);
  });

  it("R36: only a Hook is started this way, and one with no Line starts nothing", () => {
    const alone = flow([box("review")], [hook("new-pr"), start("start")], []);

    expect(fire(alone, "new-pr", "a")).toBe(alone);
    expect(fire(alone, "start", "a")).toBe(alone);
    expect(fire(alone, "review", "a")).toBe(alone);
  });

  describe("R38: many Hooks for one Sub-canvas, and one Hook for several", () => {
    const three = flow(
      [box("review", inCi)],
      [hook("new-pr"), hook("nightly", inCi), hook("ci-failed")],
      [
        line("l1", "new-pr", "review"),
        line("l2", "nightly", "review"),
        line("l3", "ci-failed", "review"),
      ],
      [ci],
    );
    const several = flow(
      [box("review", inCi), box("changelog", inDocs), box("notify")],
      [hook("new-pr")],
      [
        line("l1", "new-pr", "review"),
        line("l2", "new-pr", "changelog"),
        line("l3", "new-pr", "notify"),
      ],
      [ci, docs],
    );

    it("R38: each of three Hooks starts the one Sub-canvas, wherever the Hook stands", () => {
      for (const id of ["new-pr", "nightly", "ci-failed"]) {
        expect(sentTo(fire(three, id, "a"))).toEqual([["review", ""]]);
      }
    });

    it("R38: pausing one Hook leaves the other two working", () => {
      const paused = applyBoardOperation(three, {
        type: "step.update",
        id: stepId("nightly"),
        paused: true,
      });

      expect(fire(paused, "nightly", "a")).toBe(paused);
      expect(sentTo(fire(paused, "new-pr", "a"))).toEqual([["review", ""]]);
      expect(sentTo(fire(paused, "ci-failed", "a"))).toEqual([["review", ""]]);
      expect(paused.steps.filter((each) => each.kind === "hook" && each.paused)).toHaveLength(1);
    });

    it("R38: changing or removing one Hook does not touch the others", () => {
      const changed = applyBoardOperation(three, {
        type: "step.update",
        id: stepId("nightly"),
        name: "Every night",
        trigger: { type: "fixed_time", timeOfDay: "02:00" },
      });
      const removed = applyBoardOperation(changed, { type: "step.remove", id: stepId("nightly") });

      expect(changed.steps[0]).toBe(three.steps[0]);
      expect(changed.steps[2]).toBe(three.steps[2]);
      expect(removed.steps).toEqual([three.steps[0], three.steps[2]]);
      expect(removed.lines.map((each) => each.id)).toEqual(["l1", "l3"]);
    });

    it("R38: one happening starts each Sub-canvas the Hook leads into, each in a run of its own", () => {
      const fired = fire(several, "new-pr", "a");
      const ofCi = { id: "factory-board-run-a", name: "CI/CD · run 2 Jan 09:00" };
      const ofDocs = { id: "factory-board-run-2-a", name: "Docs · run 2 Jan 09:00" };
      const ofNone = { id: "factory-board-run-3-a", name: "new-pr · run 2 Jan 09:00" };

      expect(sentTo(fired)).toEqual([
        ["review", ""],
        ["changelog", ""],
        ["notify", ""],
      ]);
      // R33: the run is in the history of each Sub-canvas it started, and of no other.
      expect(fired.runs).toEqual([
        { group: ofCi, subCanvasId: ci.id, chats: [] },
        { group: ofDocs, subCanvasId: docs.id, chats: [] },
      ]);
      expect(fired.boxes.map((each) => each.run)).toEqual([ofCi, ofDocs, ofNone]);
      expect(boardHookRuns(several, { id: stepId("new-pr"), runId: "a" })).toHaveLength(3);
    });
  });

  it("R20: a Sub-canvas whose first step a Hook starts still runs when the owner runs it", () => {
    const run = { type: "subCanvas.run", id: ci.id } as const;
    const started = applyBoardOperation(onBoard, { ...run, runId: "by-hand" });

    expect(stepsRunReaches(onBoard, run).map((each) => each.id)).toEqual(["review", "post"]);
    expect(sentTo(started)).toEqual([["review", ""]]);
    // A Hook inside the Sub-canvas is not where a run by hand starts.
    const inside = flow(
      [box("review", inCi)],
      [hook("nightly", inCi)],
      [line("l1", "nightly", "review")],
      [ci],
    );
    expect(sentTo(applyBoardOperation(inside, { ...run, runId: "by-hand" }))).toEqual([
      ["review", ""],
    ]);
  });

  it("R37: what a Hook waits for, its name, its script and its pause are changed, and only a Hook's", () => {
    const board = flow([], [hook("nightly"), check("valid")], []);
    const change = {
      name: "Every night",
      trigger: { type: "interval", everyMs: 600_000 },
      gateScript: "test -f ready",
      location: ProjectId.make("project-1"),
      paused: true,
    } as const;

    const changed = applyBoardOperation(board, {
      type: "step.update",
      id: stepId("nightly"),
      ...change,
    });
    const withoutScript = applyBoardOperation(changed, {
      type: "step.update",
      id: stepId("nightly"),
      gateScript: null,
    });

    expect(changed.steps[0]).toEqual(hook("nightly", change));
    const { gateScript: _gateScript, ...noScript } = change;
    expect(withoutScript.steps[0]).toEqual(hook("nightly", noScript));
    expect("gateScript" in (withoutScript.steps[0] ?? {})).toBe(false);
    expect(
      applyBoardOperation(board, { type: "step.update", id: stepId("valid"), ...change }),
    ).toBe(board);
    // Setting what the Hook already has is not a change.
    expect(
      applyBoardOperation(changed, { type: "step.update", id: stepId("nightly"), ...change }),
    ).toBe(changed);
  });

  it("R32: a Hook with no project takes its Sub-canvas's, and one with a project keeps its own", () => {
    const project = ProjectId.make("project-1");
    const other = ProjectId.make("project-2");
    const placed = subCanvas("ci", { location: project });
    const added = applyBoardOperations(flow([], [], [], [placed, docs]), [
      { type: "step.add", step: hook("nightly", inCi) },
      { type: "step.add", step: hook("watch-other", { ...inCi, location: other }) },
      { type: "step.add", step: hook("from-file", inDocs) },
    ]).board;
    const picked = applyBoardOperation(added, {
      type: "subCanvas.update",
      id: docs.id,
      location: other,
    });

    expect(added.steps.map((each) => (each.kind === "hook" ? each.location : ""))).toEqual([
      project,
      other,
      null,
    ]);
    expect(picked.steps[2]).toEqual(hook("from-file", { ...inDocs, location: other }));
    expect(
      applyBoardOperation(picked, { type: "subCanvas.update", id: ci.id, location: other })
        .steps[0],
    ).toBe(picked.steps[0]);
  });

  it("R1: T3 Code watches for a Hook with one task, named after the Hook", () => {
    const watched = hook("nightly", {
      trigger: { type: "interval", everyMs: 600_000 },
      location: ProjectId.make("project-1"),
    });

    expect(boardHookTaskId(stepId("nightly"))).toBe("board-hook:nightly");
    expect(boardHookOfTask(boardHookTaskId(stepId("nightly")))).toBe("nightly");
    expect(boardHookOfTask(ScheduledTaskId.make("daily-digest"))).toBeNull();
    expect(boardHookIsWatched(watched)).toBe(true);
    // What people write themselves starts the Hook, and a task needs a project.
    expect(boardHookIsWatched(hook("by-script"))).toBe(false);
    expect(boardHookIsWatched({ ...watched, location: null })).toBe(false);
  });

  it("R14: a Hook of a Sub-canvas goes into its file and comes back, with no project and nothing of a run", () => {
    const nightly = hook("nightly", {
      ...inCi,
      x: 40,
      y: 80,
      trigger: { type: "fixed_time", timeOfDay: "02:00", weekdays: [1, 2, 3, 4, 5] },
      gateScript: "test -f ready",
      location: ProjectId.make("project-1"),
      paused: true,
    });
    const board = flow([box("review", inCi)], [nightly], [line("l1", "nightly", "review")], [ci]);
    const file = exportSubCanvas(fire(board, "nightly", "a"), ci.id);
    let next = 0;
    const imported =
      file === null
        ? EMPTY_BOARD
        : applyBoardOperations(
            EMPTY_BOARD,
            importSubCanvasOperations(file, {
              subCanvasId: BoardSubCanvasId.make("copy"),
              at: { x: 1000, y: 0 },
              location: null,
              newId: () => `new-${next++}`,
            }),
          ).board;
    const copy = imported.steps[0];

    expect(JSON.stringify(file)).not.toContain("project-1");
    expect(readSubCanvasFile(JSON.stringify(file))).toEqual({ file });
    expect(copy).toEqual({
      ...nightly,
      id: copy?.id,
      x: 1040,
      subCanvasId: "copy",
      location: null,
    });
    expect(imported.lines).toHaveLength(1);
    expect(imported.lines[0]?.from).toBe(copy?.id);
  });
});
