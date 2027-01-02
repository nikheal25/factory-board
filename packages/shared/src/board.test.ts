import { ProjectId, RunId, ScheduledTaskId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  Board,
  BoardApplyInput,
  type BoardBox,
  BoardBoxId,
  type BoardCheck,
  type BoardCommandLine,
  BoardDeliveryId,
  type BoardHumanApproval,
  type BoardLine,
  BoardLineId,
  type BoardStep,
  BoardStepId,
  type BoardSubCanvas,
  BoardSubCanvasId,
  type BoardSubCanvasFile,
  type BoardTrigger,
  type BoardTriggerOn,
  type BoardTriggerType,
} from "@t3tools/contracts/board";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { MAX_WEBHOOK_FILTERS } from "@t3tools/contracts/scheduledTask";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  applyBoardOperation,
  applyBoardOperations,
  EMPTY_BOARD,
  BOARD_THREAD_GROUP,
  BOARD_TRIGGER_RUN_ID_LENGTH,
  boardTriggerHasTask,
  boardTriggerIsWatched,
  boardTriggerOfTask,
  boardTriggerOwnWorkflowFile,
  boardTriggerOwnWorkflowName,
  boardTriggerOwnWorkflowSource,
  boardTriggerRuns,
  boardTriggerTaskId,
  boardTriggerWorkflowFile,
  boardTriggerWorkflowName,
  boardTriggerWorkflowSource,
  boardWroteWorkflowFile,
  boxChatIsKept,
  exportSubCanvas,
  importSubCanvasOperations,
  isBoardGroup,
  isBoardRunGroupId,
  namesTriggerValue,
  readSubCanvasFile,
  boardRunGroup,
  stepsRunReaches,
  subCanvasProject,
  withHistoryOfBoxes,
} from "./board.ts";

const decodeApplyInput = Schema.decodeUnknownOption(BoardApplyInput);
const StoredBoard = Schema.fromJsonString(Board);
const encodeStoredBoard = Schema.encodeSync(StoredBoard);
const decodeStoredBoard = Schema.decodeUnknownOption(StoredBoard);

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
const trigger = (id: string, overrides: Partial<BoardTrigger> = {}): BoardTrigger => ({
  kind: "trigger",
  id: stepId(id),
  x: 0,
  y: 0,
  subCanvasId: null,
  name: id,
  on: { type: "custom" },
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

  it("R20: a `runId` a run of the Sub-canvas had starts nothing when a step of it is run with it", () => {
    const ran = applyBoardOperation(board, { type: "subCanvas.run", id: ci.id, runId: "a" });
    const working = { ...ran, deliveries: [] };
    const step = { type: "step.run", id: stepId("test") } as const;

    expect(applyBoardOperation(working, { ...step, runId: "a" })).toBe(working);
    expect(sentTo(applyBoardOperation(working, { ...step, runId: "b" }))).toEqual([["test", ""]]);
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

    it("R26: a start for an OUTPUT is taken only while that OUTPUT is on the Board", () => {
      const sent = finish(
        flow([box("plan"), box("build", ready)], [], [line("l1", "plan", "build")]),
        "plan",
        "turn-1",
        "The plan.",
      );
      const startFor = (delivery: string) =>
        applyBoardOperations(sent, [
          { ...claim("thread-1"), delivery: BoardDeliveryId.make(delivery) },
        ]);

      const taken = startFor(sent.deliveries[0]?.id ?? "none");
      const refused = startFor("turn-0>l1");

      expect(taken.applied).toEqual([true]);
      expect(taken.board.boxes[1]).toStrictEqual(
        box("build", { ...ready, startingThreadId: ThreadId.make("thread-1") }),
      );
      expect(refused.applied).toEqual([false]);
      expect(refused.board).toBe(sent);
    });

    it("R26: a start of a Box for an OUTPUT on its way to another Box is refused", () => {
      const sent = finish(
        flow(
          [box("plan"), box("build", ready), box("test", ready)],
          [],
          [line("l1", "plan", "build"), line("l2", "plan", "test")],
        ),
        "plan",
        "turn-1",
        "The plan.",
      );
      const [toBuild, toTest] = sent.deliveries.map(({ id }) =>
        applyBoardOperations(sent, [{ ...claim("thread-1"), delivery: id }]),
      );

      expect(sent.deliveries.map(({ to }) => to)).toEqual(["build", "test"]);
      expect(toBuild?.applied).toEqual([true]);
      expect(toTest?.applied).toEqual([false]);
      expect(toTest?.board).toBe(sent);
    });

    it("R26: a start for an OUTPUT of the run before is refused once the next run reached the Box", () => {
      const startable = flow(
        [box("build", { ...inCi, ...ready })],
        [start("start", ci.id)],
        [line("l1", "start", "build")],
        [ci],
      );
      const runOf = (on: Board, run: string) =>
        applyBoardOperation(on, { type: "subCanvas.run", id: ci.id, runId: run });
      const startFor = (on: Board, of: Board) =>
        applyBoardOperations(on, [
          { ...claim("thread-1"), delivery: of.deliveries[0]?.id ?? BoardDeliveryId.make("none") },
        ]);
      const first = runOf(startable, "one");
      const second = runOf(first, "two");

      const late = startFor(second, first);

      expect(late.applied).toEqual([false]);
      expect(late.board).toBe(second);
      expect(second.boxes[0]?.run).toEqual(
        boardRunGroup({ runId: "two", subCanvasName: ci.name, at: undefined }),
      );
      expect(second.boxes[0]).not.toHaveProperty("startingThreadId");
      expect(startFor(second, second).applied).toEqual([true]);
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

describe("Triggers that start a Sub-canvas by themselves", () => {
  const ci = subCanvas("ci", { name: "CI/CD" });
  const docs = subCanvas("docs", { name: "Docs" });
  const inCi = { subCanvasId: ci.id };
  const inDocs = { subCanvasId: docs.id };
  const project = ProjectId.make("project-1");
  const other = ProjectId.make("project-2");
  const waitsFor = {
    webhook: {
      type: "webhook",
      filters: [{ path: "body.action", op: "equals", value: "opened" }],
    },
    schedule: {
      type: "schedule",
      schedule: { type: "fixed_time", timeOfDay: "02:00", weekdays: [1, 2, 3, 4, 5] },
      gateScript: "test -f ready",
    },
    workflow: { type: "workflow", event: "issues", labels: ["bug"], query: "crash" },
    custom: { type: "custom" },
  } as const satisfies Record<BoardTriggerType, BoardTriggerOn>;
  const fire = (on: Board, id: string, run: string) =>
    applyBoardOperation(on, {
      type: "trigger.fire",
      id: stepId(id),
      runId: run,
      at: "2 Jan 09:00",
    });
  const pause = (on: Board, id: string) =>
    applyBoardOperation(on, { type: "step.update", id: stepId(id), paused: true });
  const taken = (fired: Board) =>
    applyBoardOperations(
      fired,
      fired.deliveries.map(({ id }) => ({ type: "delivery.done", id })),
    ).board;
  const draw = (on: Board, ...lines: Array<BoardLine>) =>
    applyBoardOperations(
      on,
      lines.map((added) => ({ type: "line.add", line: added })),
    );
  const onBoard = flow(
    [box("review", inCi), box("post", inCi)],
    [trigger("new-pr")],
    [line("l1", "new-pr", "review"), line("l2", "review", "post")],
    [ci],
  );
  const [runOfCi] = boardTriggerRuns(onBoard, {
    id: stepId("new-pr"),
    runId: "a",
    at: "2 Jan 09:00",
  });
  if (runOfCi === undefined) throw new Error("The Trigger leads into no Sub-canvas.");
  const ofCi = runOfCi.group;

  describe("adding a Trigger", () => {
    it("R39, R46: a Trigger of each of the four types is added as it was sent, in a Sub-canvas or in none", () => {
      const sent = [
        trigger("new-comment", { on: waitsFor.webhook, location: project }),
        trigger("nightly", { ...inCi, on: waitsFor.schedule, location: project, x: 40, y: 80 }),
        trigger("new-issue", { ...inDocs, on: waitsFor.workflow, location: other, paused: true }),
        trigger("by-script", { on: waitsFor.custom }),
      ];

      const result = applyBoardOperations(
        flow([], [], [], [ci, docs]),
        sent.map((step) => ({ type: "step.add", step })),
      );

      expect(result.applied).toEqual([true, true, true, true]);
      expect(result.board.steps).toStrictEqual(sent);
    });

    it("R39: a Trigger is not added with the id of another step, and no step takes a Trigger's id", () => {
      const board = flow(
        [box("review")],
        [check("valid"), humanApproval("human"), start("start"), trigger("new-pr")],
        [],
      );

      const result = applyBoardOperations(board, [
        { type: "step.add", step: trigger("review") },
        { type: "step.add", step: trigger("valid") },
        { type: "step.add", step: trigger("human") },
        { type: "step.add", step: trigger("start") },
        { type: "step.add", step: trigger("new-pr", { name: "Second" }) },
        { type: "step.add", step: check("new-pr") },
        { type: "box.add", box: box("new-pr") },
      ]);

      expect(result.applied).toEqual([false, false, false, false, false, false, false]);
      expect(result.board).toBe(board);
    });

    it("R23: a Trigger is neither added to nor moved into a Sub-canvas that is not on the Board", () => {
      const gone = BoardSubCanvasId.make("gone");

      const result = applyBoardOperations(onBoard, [
        { type: "step.add", step: trigger("nightly", { subCanvasId: gone }) },
        { type: "step.update", id: stepId("new-pr"), subCanvasId: gone, paused: true },
      ]);

      expect(result.applied).toEqual([false, false]);
      expect(result.board).toBe(onBoard);
    });

    it("R32: a Trigger with no project takes its Sub-canvas's when it is added there, and not when it is moved there", () => {
      const withProject = flow(
        [],
        [trigger("nightly")],
        [],
        [subCanvas("ci", { location: project })],
      );

      const result = applyBoardOperations(withProject, [
        { type: "step.add", step: trigger("new-pr", inCi) },
        { type: "step.update", id: stepId("nightly"), ...inCi },
      ]);

      expect(result.applied).toEqual([true, true]);
      expect(result.board.steps).toEqual([
        trigger("nightly", inCi),
        trigger("new-pr", { ...inCi, location: project }),
      ]);
    });

    it("R25: an agent adds a Trigger, joins it, starts it and pauses it in one batch", () => {
      const fired = { type: "trigger.fire", id: stepId("new-pr") } as const;

      const result = applyBoardOperations(flow([box("review", inCi)], [], [], [ci]), [
        { ...fired, runId: "too-early" },
        { type: "step.add", step: trigger("new-pr") },
        { ...fired, runId: "no-line-yet" },
        { type: "line.add", line: line("l1", "new-pr", "review") },
        { ...fired, runId: "a" },
        { type: "step.update", id: stepId("new-pr"), paused: true },
        { ...fired, runId: "paused" },
      ]);

      expect(result.applied).toEqual([false, true, false, true, true, true, false]);
      expect(result.board.runs.map((entry) => entry.group.id)).toEqual([ofCi.id]);
      expect(result.board.revision).toBe(1);
    });
  });

  describe("the Lines of a Trigger", () => {
    const apart = flow(
      [box("review", inCi), box("changelog", inDocs)],
      [
        trigger("new-pr"),
        trigger("nightly"),
        check("valid"),
        humanApproval("human"),
        start("start"),
      ],
      [],
      [ci, docs],
    );

    it("R39: no Line points to a Trigger, whatever kind of step it comes from", () => {
      const result = draw(
        apart,
        line("l1", "review", "new-pr"),
        line("l2", "valid", "new-pr", "yes"),
        line("l3", "human", "new-pr"),
        line("l4", "start", "new-pr"),
        line("l5", "nightly", "new-pr"),
        line("l6", "new-pr", "new-pr"),
      );

      expect(result.applied).toEqual([false, false, false, false, false, false]);
      expect(result.board).toBe(apart);
    });

    it("R39: a Trigger leads to a Box, a Check or a Human approval, in any Sub-canvas or in none", () => {
      const lines = [
        line("l1", "new-pr", "review"),
        line("l2", "new-pr", "changelog"),
        line("l3", "new-pr", "valid"),
        line("l4", "new-pr", "human"),
      ];

      const result = draw(apart, ...lines);

      expect(result.applied).toEqual([true, true, true, true]);
      expect(result.board.lines).toEqual(lines);
    });

    it("R10, R11: a Line from a Trigger is not repeated, has no branch, and never points to a Start", () => {
      const joined = draw(apart, line("l1", "new-pr", "review")).board;

      const result = draw(
        joined,
        line("l2", "new-pr", "review"),
        line("l1", "new-pr", "changelog"),
        line("l3", "new-pr", "changelog", "yes"),
        line("l4", "new-pr", "changelog", "no"),
        line("l5", "new-pr", "start"),
        line("l6", "new-pr", "gone"),
        line("l7", "gone", "review"),
      );

      expect(result.applied).toEqual([false, false, false, false, false, false, false]);
      expect(result.board).toBe(joined);
    });

    it("R8: a Line drawn from a Trigger that has started carries nothing until it starts again", () => {
      const fired = fire(draw(apart, line("l1", "new-pr", "review")).board, "new-pr", "a");

      const joined = applyBoardOperation(fired, {
        type: "line.add",
        line: line("l2", "new-pr", "changelog"),
        carry: true,
      });

      expect(sentTo(joined)).toEqual([["review", ""]]);
      expect(sentTo(fire(joined, "new-pr", "b"))).toEqual([
        ["review", ""],
        ["changelog", ""],
      ]);
    });
  });

  describe("what a Trigger starts", () => {
    it("R30, R36: a run a Trigger started is a run of its Sub-canvas, and is in its history", () => {
      const fired = fire(onBoard, "new-pr", "a");

      expect(fired.deliveries).toMatchObject([{ to: "review", text: "", from: null, run: ofCi }]);
      expect(fired.runs).toEqual([{ group: ofCi, subCanvasId: ci.id, chats: [] }]);
      expect(fired.boxes.map((each) => each.run)).toEqual([ofCi, ofCi]);
    });

    it("R36: only a Trigger is started with `trigger.fire`, never another step that has a Line", () => {
      const board = flow(
        [box("review", inCi), box("post", inCi)],
        [start("start", ci.id), check("valid"), humanApproval("human")],
        [
          line("l1", "start", "review"),
          line("l2", "review", "post"),
          line("l3", "valid", "post", "yes"),
          line("l4", "human", "post"),
        ],
        [ci],
      );

      const result = applyBoardOperations(
        board,
        ["start", "review", "valid", "human", ci.id, "gone"].map((id) => ({
          type: "trigger.fire",
          id: stepId(id),
          runId: "a",
        })),
      );

      expect(result.applied).toEqual([false, false, false, false, false, false]);
      expect(result.board).toBe(board);
    });

    it("R36: a Trigger with no Line starts nothing, by itself or by hand", () => {
      const alone = flow([box("review", inCi)], [trigger("new-pr", inCi)], [], [ci]);

      const result = applyBoardOperations(alone, [
        { type: "trigger.fire", id: stepId("new-pr"), runId: "a" },
        { type: "step.run", id: stepId("new-pr"), runId: "b" },
      ]);

      expect(result.applied).toEqual([false, false]);
      expect(result.board).toBe(alone);
    });

    it("R36: a paused Trigger starts nothing by itself, and starts again once it is not paused", () => {
      const paused = pause(onBoard, "new-pr");
      const resumed = applyBoardOperation(paused, {
        type: "step.update",
        id: stepId("new-pr"),
        paused: false,
      });

      expect(fire(paused, "new-pr", "a")).toBe(paused);
      expect(sentTo(fire(resumed, "new-pr", "a"))).toEqual([["review", ""]]);
    });

    it("R20: the owner runs a Trigger by hand, also a paused one, and it starts what it starts by itself", () => {
      const paused = pause(onBoard, "new-pr");
      const run = { type: "step.run", id: stepId("new-pr") } as const;

      const byHand = applyBoardOperation(paused, { ...run, runId: "a", at: "2 Jan 09:00" });

      expect(byHand).toEqual({ ...fire(onBoard, "new-pr", "a"), steps: paused.steps });
      expect(stepsRunReaches(paused, run).map((each) => each.id)).toEqual([
        "review",
        "post",
        "new-pr",
      ]);
    });

    it("R36: the same `runId` sent again while its first deliveries are on the Board starts nothing", () => {
      const fired = fire(onBoard, "new-pr", "a");

      expect(fire(fired, "new-pr", "a")).toBe(fired);
    });

    it("R36: the same `runId` sent again once its deliveries were taken starts nothing", () => {
      const started = taken(fire(onBoard, "new-pr", "a"));

      expect(started.deliveries).toEqual([]);
      expect(fire(started, "new-pr", "a")).toBe(started);
    });

    it("R26, R36: the same `runId` sent again leaves the chat and the OUTPUT its run made", () => {
      const threadId = ThreadId.make("thread-review");
      const startable = {
        ...onBoard,
        boxes: [box("review", { ...inCi, ...ready }), box("post", inCi)],
      };
      const worked = applyBoardOperations(taken(fire(startable, "new-pr", "a")), [
        { ...claim("thread-review"), id: stepId("review") },
        { type: "box.setThread", id: stepId("review"), threadId },
        { type: "box.setOutput", id: stepId("review"), runId: runId("turn-1"), text: "Reviewed." },
      ]).board;

      expect(worked.boxes[0]).toMatchObject({ threadId, output: { text: "Reviewed." } });
      expect(sentTo(worked)).toEqual([["post", "Reviewed."]]);
      expect(fire(worked, "new-pr", "a")).toBe(worked);
      expect(
        applyBoardOperation(worked, { type: "step.run", id: stepId("new-pr"), runId: "a" }),
      ).toBe(worked);
    });

    it("R20, R36: a `runId` the owner's run of the Sub-canvas had is still new for a Trigger, and the other way round", () => {
      const runCi = (on: Board) =>
        applyBoardOperation(on, { type: "subCanvas.run", id: ci.id, runId: "a" });

      const byHand = boardRunGroup({ runId: "a", subCanvasName: ci.name, at: undefined });
      const handFirst = fire(taken(runCi(onBoard)), "new-pr", "a");
      const triggerFirst = runCi(taken(fire(onBoard, "new-pr", "a")));

      for (const both of [handFirst, triggerFirst]) {
        expect(sentTo(both)).toEqual([["review", ""]]);
        expect(new Set(both.runs.map((entry) => entry.group.id))).toEqual(
          new Set([byHand.id, ofCi.id]),
        );
        expect(fire(taken(both), "new-pr", "a").deliveries).toEqual([]);
        expect(runCi(taken(both)).deliveries).toEqual([]);
      }
    });

    it("R33: each start of a Trigger is an entry of its own, oldest first, and only the later one is still on its way", () => {
      const first = fire(onBoard, "new-pr", "a");
      const second = fire(onBoard, "new-pr", "b");

      const twice = fire(first, "new-pr", "b");

      expect(twice.runs).toEqual([...first.runs, ...second.runs]);
      expect(twice.runs[0]?.group.id).not.toBe(twice.runs[1]?.group.id);
      expect(twice.deliveries).toEqual(second.deliveries);
    });

    it("R26, R33: every step a Trigger reaches starts afresh, and the chats the Boxes let go of stay in the history", () => {
      const chat = (id: string) => ({
        threadId: ThreadId.make(`thread-${id}`),
        output: { runId: runId(`turn-${id}`), text: `OUTPUT of ${id}` },
      });
      const ran = flow(
        [
          box("review", { ...inCi, ...chat("review") }),
          box("post", { ...inCi, ...chat("post") }),
          box("apart", { ...inCi, ...chat("apart") }),
        ],
        [
          trigger("new-pr"),
          { ...check("valid", ci.id), last: { answer: "yes", reason: "It passed." } },
          { ...humanApproval("human"), approved: true },
        ],
        [
          line("l1", "new-pr", "review"),
          line("l2", "review", "valid"),
          line("l3", "valid", "human", "yes"),
          line("l4", "human", "post"),
        ],
        [ci],
      );

      const fired = fire(ran, "new-pr", "a");

      expect(fired.boxes).toEqual([
        box("review", { ...inCi, run: ofCi }),
        box("post", { ...inCi, run: ofCi }),
        ran.boxes[2],
      ]);
      expect(fired.steps).toEqual([
        trigger("new-pr"),
        check("valid", ci.id),
        humanApproval("human"),
      ]);
      expect(fired.runs).toEqual([
        {
          group: BOARD_THREAD_GROUP,
          subCanvasId: ci.id,
          chats: [
            { boxId: "review", threadId: "thread-review" },
            { boxId: "post", threadId: "thread-post" },
          ],
        },
        { group: ofCi, subCanvasId: ci.id, chats: [] },
      ]);
    });

    it("R11, R12: a Check and a Human approval a Trigger leads to wait for a new answer", () => {
      const answered = flow(
        [],
        [
          trigger("new-pr"),
          { ...check("valid"), last: { answer: "no", reason: "It failed." } },
          { ...humanApproval("human"), no: true },
        ],
        [line("l1", "new-pr", "valid"), line("l2", "new-pr", "human")],
      );

      const fired = fire(answered, "new-pr", "a");

      expect(fired.steps).toEqual([trigger("new-pr"), check("valid"), humanApproval("human")]);
      expect(sentTo(fired)).toEqual([
        ["valid", ""],
        ["human", ""],
      ]);
    });

    it("R41: the event a start carries is never on the Board, whatever JSON it is", () => {
      const withoutEvent = fire(onBoard, "new-pr", "a");

      for (const body of [null, "", "opened", 12, [], { pull_request: { number: 12 } }]) {
        const withEvent = applyBoardOperation(onBoard, {
          type: "trigger.fire",
          id: stepId("new-pr"),
          runId: "a",
          at: "2 Jan 09:00",
          body,
        });

        expect(withEvent).toEqual(withoutEvent);
      }
    });

    it("R36: a Trigger that is removed starts nothing more, and the run it started goes on", () => {
      const fired = fire(onBoard, "new-pr", "a");

      const removed = applyBoardOperation(fired, { type: "step.remove", id: stepId("new-pr") });

      expect(removed).toEqual({ ...fired, steps: [], lines: [line("l2", "review", "post")] });
      expect(fire(removed, "new-pr", "b")).toBe(removed);
    });
  });

  describe("R38: many Triggers for one Sub-canvas, and one Trigger for several", () => {
    const three = flow(
      [box("review", inCi)],
      [trigger("new-pr"), trigger("nightly", inCi), trigger("ci-failed")],
      [
        line("l1", "new-pr", "review"),
        line("l2", "nightly", "review"),
        line("l3", "ci-failed", "review"),
      ],
      [ci],
    );
    const several = flow(
      [box("review", inCi), box("changelog", inDocs), box("notify")],
      [trigger("new-pr")],
      [
        line("l1", "new-pr", "review"),
        line("l2", "new-pr", "changelog"),
        line("l3", "new-pr", "notify"),
      ],
      [ci, docs],
    );

    it("R38: each of three Triggers starts the one Sub-canvas, wherever the Trigger stands", () => {
      for (const id of ["new-pr", "nightly", "ci-failed"]) {
        const fired = fire(three, id, "a");

        expect(sentTo(fired)).toEqual([["review", ""]]);
        expect(fired.runs).toMatchObject([
          { group: { name: ofCi.name }, subCanvasId: ci.id, chats: [] },
        ]);
      }
    });

    it("R38: pausing one Trigger leaves the other two starting the Sub-canvas", () => {
      const paused = pause(three, "nightly");

      expect(fire(paused, "nightly", "a")).toBe(paused);
      expect(sentTo(fire(paused, "new-pr", "a"))).toEqual([["review", ""]]);
      expect(sentTo(fire(paused, "ci-failed", "a"))).toEqual([["review", ""]]);
    });

    it("R38: changing or removing one Trigger does not touch the others", () => {
      const changed = applyBoardOperation(three, {
        type: "step.update",
        id: stepId("nightly"),
        name: "Every night",
        on: { type: "schedule", schedule: { type: "fixed_time", timeOfDay: "02:00" } },
      });
      const removed = applyBoardOperation(changed, { type: "step.remove", id: stepId("nightly") });

      expect(changed.steps[0]).toBe(three.steps[0]);
      expect(changed.steps[2]).toBe(three.steps[2]);
      expect(removed.steps).toEqual([three.steps[0], three.steps[2]]);
      expect(removed.lines.map((each) => each.id)).toEqual(["l1", "l3"]);
    });

    it("R38: one start starts each Sub-canvas the Trigger leads into, and the steps of none, each in a run of its own", () => {
      const fired = fire(several, "new-pr", "a");
      const groups = boardTriggerRuns(several, {
        id: stepId("new-pr"),
        runId: "a",
        at: "2 Jan 09:00",
      }).map((each) => each.group);
      const [toCi, toDocs] = groups;

      expect(groups.map((group) => group.name)).toEqual([
        "CI/CD · run 2 Jan 09:00",
        "Docs · run 2 Jan 09:00",
        "new-pr · run 2 Jan 09:00",
      ]);
      expect(new Set(groups.map((group) => group.id)).size).toBe(3);
      expect(sentTo(fired)).toEqual([
        ["review", ""],
        ["changelog", ""],
        ["notify", ""],
      ]);
      expect(fired.deliveries.map((each) => each.run)).toEqual(groups);
      expect(fired.boxes.map((each) => each.run)).toEqual(groups);
      // The run of the steps of no Sub-canvas has no history to be in.
      expect(fired.runs).toEqual([
        { group: toCi, subCanvasId: ci.id, chats: [] },
        { group: toDocs, subCanvasId: docs.id, chats: [] },
      ]);
    });

    it("R38: two Lines into one Sub-canvas are one run of it, whatever was drawn between them", () => {
      const board = flow(
        [box("review", inCi), box("changelog", inDocs), box("lint", inCi)],
        [trigger("new-pr")],
        [
          line("l1", "new-pr", "review"),
          line("l2", "new-pr", "changelog"),
          line("l3", "new-pr", "lint"),
        ],
        [ci, docs],
      );

      const fired = fire(board, "new-pr", "a");

      expect(fired.runs.map((entry) => entry.subCanvasId)).toEqual([ci.id, docs.id]);
      expect(fired.boxes[0]?.run).toEqual(ofCi);
      expect(fired.boxes[2]?.run).toEqual(ofCi);
    });

    it("R33: a run is in the history of the Sub-canvas it starts, not of the one its Trigger stands in", () => {
      const board = flow(
        [box("changelog", inDocs)],
        [trigger("new-pr", inCi)],
        [line("l1", "new-pr", "changelog")],
        [ci, docs],
      );

      expect(fire(board, "new-pr", "a").runs.map((entry) => entry.subCanvasId)).toEqual([docs.id]);
    });

    it("R33: a start that reaches steps of no Sub-canvas only is in no history", () => {
      const board = flow(
        [box("notify")],
        [trigger("new-pr", inCi)],
        [line("l1", "new-pr", "notify")],
        [ci],
      );

      const fired = fire(board, "new-pr", "a");

      expect(sentTo(fired)).toEqual([["notify", ""]]);
      expect(fired.runs).toEqual([]);
    });

    it("R30: a Box is of the run that starts its chat, also when the other run of that start reaches it", () => {
      const [toReview, toChangelog] = [
        line("l1", "new-pr", "review"),
        line("l2", "new-pr", "changelog"),
      ];
      const across = line("l3", "review", "changelog");

      for (const lines of [
        [toReview, toChangelog, across],
        [toChangelog, toReview, across],
      ]) {
        const fired = fire({ ...several, lines }, "new-pr", "a");
        const delivery = fired.deliveries.find((each) => each.to === "changelog");

        expect(delivery?.run?.name).toBe("Docs · run 2 Jan 09:00");
        expect(fired.boxes[1]?.run).toEqual(delivery?.run);
      }
    });

    it("R30: the runs of one start stay apart when its `runId` is longer than a thread group's id", () => {
      const fired = fire(several, "new-pr", "x".repeat(200));
      const ids = fired.boxes.map((each) => each.run?.id ?? "");

      expect(new Set(ids).size).toBe(3);
      for (const id of ids) expect(id).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
    });

    it("R36: one start sent again starts none of its Sub-canvases again, also when only one took its delivery", () => {
      const fired = fire(several, "new-pr", "a");
      const toReview = fired.deliveries.find((each) => each.to === "review");
      const partly = applyBoardOperation(fired, {
        type: "delivery.done",
        id: BoardDeliveryId.make(toReview?.id ?? ""),
      });

      expect(sentTo(partly)).toEqual([
        ["changelog", ""],
        ["notify", ""],
      ]);
      expect(fire(partly, "new-pr", "a")).toBe(partly);
    });

    it("R38: a Line drawn into another Sub-canvas after a start is started by that start sent again, and the rest is not", () => {
      const first = flow(
        [box("review", inCi), box("changelog", inDocs)],
        [trigger("new-pr")],
        [line("l1", "new-pr", "review")],
        [ci, docs],
      );
      const started = draw(
        taken(fire(first, "new-pr", "a")),
        line("l2", "new-pr", "changelog"),
      ).board;

      const again = fire(started, "new-pr", "a");

      expect(sentTo(again)).toEqual([["changelog", ""]]);
      expect(again.runs.map((entry) => entry.subCanvasId)).toEqual([ci.id, docs.id]);
    });

    it("R27: removing a Sub-canvas takes the Triggers in it, and one outside keeps its other Lines", () => {
      const board = flow(
        [box("review", inCi), box("changelog", inDocs)],
        [trigger("nightly", inCi), trigger("new-pr")],
        [
          line("l1", "nightly", "review"),
          line("l2", "nightly", "changelog"),
          line("l3", "new-pr", "review"),
          line("l4", "new-pr", "changelog"),
        ],
        [ci, docs],
      );

      const removed = applyBoardOperation(board, { type: "subCanvas.remove", id: ci.id });

      expect(removed.steps).toEqual([trigger("new-pr")]);
      expect(removed.lines).toEqual([line("l4", "new-pr", "changelog")]);
      expect(fire(removed, "nightly", "a")).toBe(removed);
      expect(sentTo(fire(removed, "new-pr", "a"))).toEqual([["changelog", ""]]);
    });
  });

  describe("R30, R33: the chat of a Box that OUTPUTs of two runs wait at", () => {
    const startable = { ...inCi, ...ready };
    const board = flow(
      [
        box("review", startable),
        box("audit", startable),
        box("report", startable),
        box("publish", startable),
        box("loose"),
      ],
      [trigger("new-pr"), trigger("nightly")],
      [
        line("l1", "new-pr", "review"),
        line("l2", "nightly", "audit"),
        line("l3", "review", "report"),
        line("l4", "audit", "report"),
        line("l5", "report", "publish"),
        line("l6", "loose", "report"),
      ],
      [ci],
    );
    const start = (on: Board, id: string, delivery?: BoardDeliveryId) =>
      applyBoardOperations(on, [
        {
          ...claim(`thread-${id}`),
          id: stepId(id),
          ...(delivery === undefined ? {} : { delivery }),
        },
        { type: "box.setThread", id: stepId(id), threadId: ThreadId.make(`thread-${id}`) },
      ]).board;
    const outputOf = (on: Board, id: string) =>
      on.deliveries.find((each) => each.to === "report" && each.from === id)?.id ??
      BoardDeliveryId.make("none");
    const reportRun = (on: Board) => on.boxes.find((each) => each.id === "report")?.run;
    const chatsOfRuns = (on: Board) =>
      on.runs.map((entry) => entry.chats.map((chat) => chat.threadId));
    const bothWorking = start(
      fire(start(fire(board, "new-pr", "a"), "review"), "nightly", "b"),
      "audit",
    );
    const waiting = finish(
      finish(bothWorking, "review", "turn-1", "Reviewed."),
      "audit",
      "turn-2",
      "Audited.",
    );

    it.each([
      ["the earlier run", "review", 0, [["thread-review", "thread-report"], ["thread-audit"]]],
      ["the later run", "audit", 1, [["thread-review"], ["thread-audit", "thread-report"]]],
    ])(
      "R30, R33: a chat started for the OUTPUT of %s is in that run, and so is its own OUTPUT",
      (_which, from, index, chats) => {
        expect(reportRun(waiting)).toEqual(waiting.runs[1]?.group);

        const started = start(waiting, "report", outputOf(waiting, from));
        const finished = finish(started, "report", "turn-3", "Reported.");

        expect(chatsOfRuns(started)).toEqual(chats);
        expect(reportRun(started)).toEqual(started.runs[index]?.group);
        expect(finished.deliveries.find((each) => each.to === "publish")).toMatchObject({
          text: "Reported.",
          run: started.runs[index]?.group,
        });
      },
    );

    it("R30: a start for no OUTPUT leaves the Box of the run it is of", () => {
      const started = start(waiting, "report");

      expect(reportRun(started)).toEqual(waiting.runs[1]?.group);
      expect(chatsOfRuns(started)).toEqual([["thread-review"], ["thread-audit", "thread-report"]]);
    });

    it("R30: a start for an OUTPUT of no run leaves the Box of the run it is of", () => {
      const reached = finish(
        finish(bothWorking, "loose", "turn-1", "By hand."),
        "audit",
        "turn-2",
        "Audited.",
      );
      const byHand = outputOf(reached, "loose");

      const started = start(reached, "report", byHand);

      expect(reached.deliveries.find((each) => each.id === byHand)).not.toHaveProperty("run");
      expect(reportRun(started)).toEqual(reached.runs[1]?.group);
      expect(chatsOfRuns(started)).toEqual([["thread-review"], ["thread-audit", "thread-report"]]);
    });

    it("R26, R30: a start for an OUTPUT that is not on the Board changes neither the Box nor its run", () => {
      expect(start(waiting, "report", BoardDeliveryId.make("turn-0>l3"))).toBe(waiting);
    });
  });

  describe("R36: a `runId` counts for one Trigger and one Sub-canvas", () => {
    const board = flow(
      [box("review", inCi), box("lint", inCi), box("changelog", inDocs), box("notify")],
      [trigger("new-pr"), trigger("nightly")],
      [],
      [ci, docs],
    );
    const toReview = line("l1", "new-pr", "review");
    const toChangelog = line("l2", "new-pr", "changelog");
    const toNotify = line("l3", "new-pr", "notify");
    const groupOf = (runId: string) =>
      boardTriggerRuns(onBoard, { id: stepId("new-pr"), runId })[0]?.group.id ?? "";

    it.each([
      ["the same Box", "review", [["review", ""]], [ci.id, ci.id]],
      [
        "two Boxes of one Sub-canvas",
        "lint",
        [
          ["review", ""],
          ["lint", ""],
        ],
        [ci.id, ci.id],
      ],
      [
        "two Sub-canvases",
        "changelog",
        [
          ["review", ""],
          ["changelog", ""],
        ],
        [ci.id, docs.id],
      ],
    ])(
      "R36, R38: two Triggers started with one `runId` each start a run of their own, into %s",
      (_where, second, sent, subCanvases) => {
        const joined = draw(board, toReview, line("l2", "nightly", second)).board;

        const both = fire(fire(joined, "new-pr", "a"), "nightly", "a");

        expect(sentTo(both)).toEqual(sent);
        expect(both.runs.map((entry) => entry.subCanvasId)).toEqual(subCanvases);
        expect(new Set(both.runs.map((entry) => entry.group.id)).size).toBe(2);
        expect(fire(both, "new-pr", "a")).toBe(both);
        expect(fire(both, "nightly", "a")).toBe(both);
      },
    );

    it("R36: a Line added, removed or drawn in another order does not start again what the `runId` started", () => {
      const started = taken(
        fire(draw(board, toReview, toChangelog, toNotify).board, "new-pr", "a"),
      );

      for (const lines of [
        [toNotify, toChangelog, toReview],
        [toChangelog, toNotify],
        [toNotify],
        [line("l0", "new-pr", "lint"), toReview, toChangelog, toNotify],
      ]) {
        const changed = { ...started, lines };

        expect(fire(changed, "new-pr", "a")).toBe(changed);
      }
    });

    it("R36: for steps of no Sub-canvas a `runId` is used while a Box is of its run, and new again once none is", () => {
      const startable = { ...board, boxes: [box("notify", ready)] };
      const fired = fire(draw(startable, toNotify).board, "new-pr", "a");
      const working = applyBoardOperations(taken(fired), [
        { ...claim("thread-notify"), id: stepId("notify") },
        { type: "box.setThread", id: stepId("notify"), threadId: ThreadId.make("thread-notify") },
      ]).board;
      const runByHand = taken(
        applyBoardOperation(working, { type: "step.run", id: stepId("notify"), runId: "b" }),
      );

      for (const used of [fired, taken(fired), working]) {
        expect(fire(used, "new-pr", "a")).toBe(used);
      }
      expect(runByHand.boxes).toEqual([box("notify", ready)]);
      for (const ofAnotherRun of [runByHand, taken(fire(working, "new-pr", "b"))]) {
        expect(sentTo(fire(ofAnotherRun, "new-pr", "a"))).toEqual([["notify", ""]]);
      }
    });

    it("R33, R36: for steps of no Sub-canvas a `runId` stays used once its run is in a history, also when no Box is of it", () => {
      const across = flow(
        [box("notify"), box("review", { ...inCi, ...ready })],
        [trigger("new-pr")],
        [toNotify, line("l4", "notify", "review")],
        [ci],
      );
      const working = applyBoardOperations(taken(fire(across, "new-pr", "a")), [
        { ...claim("thread-review"), id: stepId("review") },
        { type: "box.setThread", id: stepId("review"), threadId: ThreadId.make("thread-review") },
      ]).board;
      const later = taken(
        applyBoardOperation(working, { type: "step.run", id: stepId("notify"), runId: "b" }),
      );

      expect(later.runs.map((entry) => entry.group)).toEqual([working.boxes[0]?.run]);
      expect(later.boxes.map((each) => each.run)).toEqual([undefined, undefined]);
      expect(fire(later, "new-pr", "a")).toBe(later);
      expect(sentTo(fire(later, "new-pr", "c"))).toEqual([["notify", ""]]);
    });

    it("R30: a plain `runId` of the longest length is whole in the id of its run's group", () => {
      const longest = "x".repeat(BOARD_TRIGGER_RUN_ID_LENGTH);

      expect(groupOf(longest)).toMatch(new RegExp(`^factory-board-run-${longest}-[0-9a-f]{16}$`));
      expect(groupOf(longest)).toHaveLength(64);
    });

    it("R30, R36: a longer `runId` is cut, and two that differ have groups of their own, each one T3 Code takes", () => {
      const longest = "x".repeat(BOARD_TRIGGER_RUN_ID_LENGTH);
      const runIds = [
        longest,
        `${longest}x`,
        `${longest}y`,
        "x".repeat(500),
        "run-1",
        "Run-1",
        "run 1",
        "run/1",
      ];

      const ids = runIds.map((runId) => groupOf(runId).toLowerCase());

      expect(new Set(ids).size).toBe(runIds.length);
      for (const id of ids) expect(id).toMatch(/^factory-board-run-[a-z0-9_-]{1,29}-[0-9a-f]{16}$/);
      expect(groupOf(`${longest}x`)).not.toContain(`${longest}x`);
    });
  });

  describe("R30, R41: the thread group of a run", () => {
    const groupOf = (runId: string) => boardRunGroup({ runId, subCanvasName: "CI", at: "" }).id;

    it("R30: a short run id of plain characters is kept as it is, so the group can be read", () => {
      for (const runId of [
        "a",
        "ci-run-1",
        "2-a",
        "0f3c9a7e51d24b6e8a1c2d3e4f5a6b7c",
        "x".repeat(46),
      ]) {
        expect(groupOf(runId)).toBe(`factory-board-run-${runId}`);
      }
    });

    it.each([
      [
        "past the length of a group's id",
        "pr-review-https-github-com-nikheal25-factory-board-pull-6",
        "pr-review-https-github-com-nikheal25-factory-board-pull-7",
      ],
      ["in a character a group's id does not hold", "run 1", "run-1"],
      ["in two such characters", "a/b", "a.b"],
      ["in their case", "E621E1F8-C36C-495A", "e621e1f8-c36c-495a"],
      ["in another script", "検査", "確認"],
      ["by one character at the length of a group's id", "x".repeat(46), "x".repeat(47)],
    ])("R41: run ids that differ only %s have groups of their own", (_where, one, other) => {
      expect(groupOf(one).toLowerCase()).not.toBe(groupOf(other).toLowerCase());
    });

    it("R30, R41: the group of any run id is one T3 Code takes and is safe as a file name", () => {
      const hostile = [
        "../../etc/passwd",
        "a\\b",
        "new\nline",
        "`$(id)`",
        "${x}",
        " ",
        "x".repeat(500),
      ];

      for (const runId of hostile) {
        const id = groupOf(runId);

        expect(id).toMatch(/^factory-board-run-[a-zA-Z0-9_-]+$/);
        expect(id.length).toBeLessThanOrEqual(64);
        expect(isBoardRunGroupId(id)).toBe(true);
        expect(groupOf(runId)).toBe(id);
      }
    });

    it("R41: only the group of a run is one, never the Board's own group, a name of no run or one with a path in it", () => {
      for (const id of [
        BOARD_THREAD_GROUP.id,
        "factory-board-run-",
        "factory-board-run-../board",
        "factory-board-run-a/b",
        "factory-board-run-a.json",
        "my-factory-board-run-a",
        "",
      ]) {
        expect(isBoardRunGroupId(id)).toBe(false);
      }
    });
  });

  describe("R20: a Sub-canvas that Triggers start is run by hand", () => {
    const run = { type: "subCanvas.run", id: ci.id } as const;

    it("R20: a run by hand starts the step that only a Trigger leads to, wherever the Trigger stands", () => {
      for (const membership of [inCi, {}]) {
        const board = { ...onBoard, steps: [trigger("new-pr", membership)] };
        const started = applyBoardOperation(board, { ...run, runId: "a" });

        expect(started.deliveries).toHaveLength(1);
        expect(sentTo(started)).toEqual([["review", ""]]);
        expect(stepsRunReaches(board, run).map((each) => each.id)).toEqual(["review", "post"]);
      }
    });

    it("R20: a run by hand never starts at a Trigger, so what it leads to elsewhere is not started", () => {
      const board = flow(
        [box("changelog", inDocs)],
        [trigger("new-pr", inCi)],
        [line("l1", "new-pr", "changelog")],
        [ci, docs],
      );

      expect(applyBoardOperation(board, { ...run, runId: "a" })).toBe(board);
      expect(stepsRunReaches(board, run)).toEqual([]);
    });

    it("R20: a step that a Start or a Box leads to as well is not where a run by hand starts", () => {
      const board = flow(
        [box("review", inCi), box("post", inCi)],
        [start("start", ci.id), trigger("new-pr")],
        [
          line("l1", "start", "review"),
          line("l2", "review", "post"),
          line("l3", "new-pr", "review"),
          line("l4", "new-pr", "post"),
        ],
        [ci],
      );

      const started = applyBoardOperation(board, { ...run, runId: "a" });

      expect(sentTo(started)).toEqual([["review", ""]]);
      expect(stepsRunReaches(board, run).map((each) => each.id)).toEqual([
        "review",
        "post",
        "start",
      ]);
    });

    const startedIn = (board: Board) =>
      sentTo(applyBoardOperation(board, { ...run, runId: "a" })).map(([to]) => to);
    const reachedIn = (board: Board) => stepsRunReaches(board, run).map((each) => each.id);
    const fix = [box("fix", inCi), check("valid", ci.id)] as const;
    const fixLoop = [line("l1", "fix", "valid"), line("l2", "valid", "fix", "no")];

    it("R20: a loop is started where a Trigger leads into it, wherever the Trigger stands", () => {
      for (const membership of [inCi, {}, inDocs]) {
        const board = flow(
          [fix[0]],
          [fix[1], trigger("new-pr", membership)],
          [...fixLoop, line("l3", "new-pr", "fix")],
          [ci, docs],
        );

        expect(startedIn(board)).toEqual(["fix"]);
        expect(reachedIn(board)).toEqual(["fix", "valid"]);
      }
    });

    it("R20: a loop that nothing leads into is not started, and the Board is unchanged", () => {
      const board = flow([fix[0]], [fix[1]], fixLoop, [ci]);

      expect(applyBoardOperation(board, { ...run, runId: "a" })).toBe(board);
      expect(reachedIn(board)).toEqual([]);
    });

    it("R20: a loop a Start leads into is started by the Start alone, also when a Trigger leads into it too", () => {
      const board = flow(
        [fix[0]],
        [start("start", ci.id), fix[1], trigger("new-pr")],
        [...fixLoop, line("l3", "start", "fix"), line("l4", "new-pr", "valid")],
        [ci],
      );

      expect(startedIn(board)).toEqual(["fix"]);
      expect(reachedIn(board)).toEqual(["fix", "start", "valid"]);
    });

    it("R20: a loop that a Box no Line points to leads into is started by that Box alone", () => {
      const board = flow(
        [fix[0], box("first", inCi)],
        [fix[1], trigger("new-pr")],
        [...fixLoop, line("l3", "first", "fix"), line("l4", "new-pr", "fix")],
        [ci],
      );

      expect(startedIn(board)).toEqual(["first"]);
      expect(reachedIn(board)).toEqual(["fix", "first", "valid"]);
    });

    it("R20: a loop two Triggers lead into is started once, at one of them", () => {
      const toFix = line("l3", "new-pr", "fix");
      const toValid = line("l4", "nightly", "valid");

      for (const lines of [
        [...fixLoop, toFix, toValid],
        [toValid, toFix, ...fixLoop],
      ]) {
        const board = flow([fix[0]], [fix[1], trigger("new-pr"), trigger("nightly")], lines, [ci]);

        expect(startedIn(board)).toEqual(["fix"]);
        expect(reachedIn(board)).toEqual(["fix", "valid"]);
      }
    });

    it("R20: a loop with a Trigger for each of its three steps is started once, at the first of them", () => {
      const board = flow(
        [box("plan", inCi), fix[0]],
        [fix[1], trigger("new-pr"), trigger("nightly"), trigger("ci-failed")],
        [
          line("l1", "plan", "fix"),
          line("l2", "fix", "valid"),
          line("l3", "valid", "plan", "no"),
          line("l4", "ci-failed", "valid"),
          line("l5", "nightly", "fix"),
          line("l6", "new-pr", "plan"),
        ],
        [ci],
      );

      expect(startedIn(board)).toEqual(["plan"]);
      expect(reachedIn(board)).toEqual(["plan", "fix", "valid"]);
    });

    it("R20: a step after a loop is not a second start, in whatever order the Board holds them", () => {
      const post = box("post", inCi);

      for (const boxes of [
        [fix[0], post],
        [post, fix[0]],
      ]) {
        const board = flow(
          boxes,
          [fix[1], trigger("nightly"), trigger("new-pr")],
          [
            ...fixLoop,
            line("l3", "valid", "post", "yes"),
            line("l4", "new-pr", "fix"),
            line("l5", "nightly", "post"),
          ],
          [ci],
        );

        expect(startedIn(board)).toEqual(["fix"]);
        expect(reachedIn(board).toSorted()).toEqual(["fix", "post", "valid"]);
      }
    });

    it("R20: of two loops that Triggers lead into, only the one that leads into the other is started", () => {
      const second = [box("write", inCi), box("read", inCi)];

      for (const boxes of [
        [fix[0], ...second],
        [...second, fix[0]],
      ]) {
        const board = flow(
          boxes,
          [fix[1], trigger("nightly"), trigger("new-pr")],
          [
            ...fixLoop,
            line("l3", "write", "read"),
            line("l4", "read", "write"),
            line("l5", "valid", "write", "yes"),
            line("l6", "new-pr", "fix"),
            line("l7", "nightly", "read"),
          ],
          [ci],
        );

        expect(startedIn(board)).toEqual(["fix"]);
        expect(reachedIn(board).toSorted()).toEqual(["fix", "read", "valid", "write"]);
      }
    });

    it("R20: two loops that Triggers lead into are both started, beside a Box that no Line points to", () => {
      const board = flow(
        [fix[0], box("write", inCi), box("read", inCi), box("first", inCi)],
        [fix[1], trigger("new-pr"), trigger("nightly")],
        [
          ...fixLoop,
          line("l3", "write", "read"),
          line("l4", "read", "write"),
          line("l5", "new-pr", "fix"),
          line("l6", "nightly", "write"),
        ],
        [ci],
      );

      expect(startedIn(board).toSorted()).toEqual(["first", "fix", "write"]);
      expect(reachedIn(board).toSorted()).toEqual(["first", "fix", "read", "valid", "write"]);
    });

    it("R20: a step a Trigger leads to is started although a Box of another Sub-canvas leads to it as well", () => {
      const board = flow(
        [box("review", inCi), box("changelog", inDocs)],
        [trigger("new-pr")],
        [line("l1", "changelog", "review"), line("l2", "new-pr", "review")],
        [ci, docs],
      );

      expect(startedIn(board)).toEqual(["review"]);
      expect(reachedIn(board)).toEqual(["review"]);
    });
  });

  describe("changing a Trigger", () => {
    const nightly = { ...inCi, name: "Nightly", on: waitsFor.schedule, location: project };
    const board = flow(
      [box("review")],
      [trigger("nightly", nightly), check("valid"), humanApproval("human"), start("start")],
      [],
      [ci, docs],
    );
    const update = { type: "step.update", id: stepId("nightly") } as const;

    it("R37: each property of a Trigger is changed alone, and its project can be taken away", () => {
      const changes: ReadonlyArray<Partial<Omit<BoardTrigger, "kind" | "id">>> = [
        { name: "Every night" },
        { on: waitsFor.webhook },
        { location: other },
        { location: null },
        { paused: true },
        { x: 12, y: 34 },
        { subCanvasId: docs.id },
        { subCanvasId: null },
      ];

      for (const change of changes) {
        const changed = applyBoardOperation(board, { ...update, ...change });

        expect(changed.steps[0]).toStrictEqual(trigger("nightly", { ...nightly, ...change }));
      }
    });

    it("R46: what a Trigger waits for is replaced whole, so nothing of its type before is left", () => {
      const ungated = { type: "schedule", schedule: waitsFor.schedule.schedule } as const;

      for (const on of [
        ungated,
        waitsFor.custom,
        waitsFor.workflow,
        { type: "webhook" } as const,
      ]) {
        const changed = applyBoardOperation(board, { ...update, on });

        expect(changed.steps[0]).toStrictEqual(trigger("nightly", { ...nightly, on }));
      }
    });

    it("R19: sending what a Trigger already has changes nothing", () => {
      const same = { ...nightly, on: structuredClone(nightly.on), paused: false };

      expect(applyBoardOperation(board, { ...update, ...same })).toBe(board);
    });

    it("R37: a Trigger takes none of what a Check or a Human approval has", () => {
      const ofOthers = { question: "Is it ready?", text: "Approve?", model: ready.model };

      const named = applyBoardOperation(board, { ...update, ...ofOthers, name: "Every night" });

      expect(applyBoardOperation(board, { ...update, ...ofOthers })).toBe(board);
      expect(named.steps[0]).toStrictEqual(trigger("nightly", { ...nightly, name: "Every night" }));
    });

    it("R37: no other step takes what a Trigger has", () => {
      const ofTrigger = {
        name: "Every night",
        on: waitsFor.custom,
        location: other,
        paused: true,
      };

      const result = applyBoardOperations(
        board,
        ["valid", "human", "start", "review", "gone"].map((id) => ({
          type: "step.update",
          id: stepId(id),
          ...ofTrigger,
        })),
      );

      expect(result.applied).toEqual([false, false, false, false, false]);
      expect(result.board).toBe(board);
    });

    it("R39: a Trigger has no chat, so nothing sent for a Box changes, starts or removes it", () => {
      const id = stepId("nightly");
      const threadId = ThreadId.make("thread-1");

      const result = applyBoardOperations(board, [
        { type: "box.update", id, x: 12, location: other },
        { ...claim("thread-1"), id },
        { type: "box.setThread", id, threadId },
        { type: "box.setOutput", id, runId: runId("turn-1"), text: "Done." },
        { type: "box.remove", id },
      ]);

      expect(result.applied).toEqual([false, false, false, false, false]);
      expect(result.board).toBe(board);
    });
  });

  describe("R32: the project of a Trigger", () => {
    const placed = subCanvas("ci", { location: project });
    const pick = (on: Board, location: ProjectId) =>
      applyBoardOperation(on, { type: "subCanvas.update", id: ci.id, location });
    const locationAfterAdd = (on: Board, step: BoardTrigger) =>
      applyBoardOperation(on, { type: "step.add", step }).steps.flatMap((added) =>
        added.kind === "trigger" ? [added.location] : [],
      );

    it("R32: a Trigger added with no project takes the one of its Sub-canvas, and keeps its own if it has one", () => {
      const board = flow([], [], [], [placed]);

      expect(locationAfterAdd(board, trigger("nightly", inCi))).toEqual([project]);
      expect(locationAfterAdd(board, trigger("nightly", { ...inCi, location: other }))).toEqual([
        other,
      ]);
      expect(locationAfterAdd(board, trigger("nightly"))).toEqual([null]);
    });

    it("R32: a Trigger of a Sub-canvas no project was picked for takes the one its Boxes are all in", () => {
      const inProject = box("review", { ...inCi, location: project });
      const inOther = box("post", { ...inCi, location: other });

      const added = trigger("nightly", inCi);

      expect(locationAfterAdd(flow([inProject], [], [], [ci]), added)).toEqual([project]);
      expect(locationAfterAdd(flow([inProject, inOther], [], [], [ci]), added)).toEqual([null]);
      expect(locationAfterAdd(flow([], [], [], [ci]), added)).toEqual([null]);
    });

    it("R32: picking a project gives it only to the Triggers of the Sub-canvas that have none", () => {
      const own = trigger("watches-other", { ...inCi, location: project });
      const outside = trigger("new-pr");
      const board = flow(
        [box("review", inCi)],
        [trigger("nightly", inCi), own, outside],
        [line("l1", "new-pr", "review")],
        [ci],
      );

      const picked = pick(board, other);

      expect(picked.steps).toEqual([
        trigger("nightly", { ...inCi, location: other }),
        own,
        outside,
      ]);
      expect(pick(picked, project).steps).toBe(picked.steps);
    });
  });

  describe("what watches for a Trigger", () => {
    it("R46, R47: T3 Code watches for a webhook, a schedule and a workflow that has a project, never for a custom one", () => {
      const watchedIn = (location: ProjectId | null) =>
        Object.values(waitsFor)
          .filter((on) => boardTriggerIsWatched(trigger("nightly", { on, location })))
          .map((on) => on.type);

      expect(watchedIn(project)).toEqual(["webhook", "schedule", "workflow"]);
      expect(watchedIn(null)).toEqual([]);
    });

    it("R1, R46: a webhook and a schedule are watched for with a scheduled task, a workflow and a custom one are not", () => {
      const withTask = Object.values(waitsFor).filter((on) => boardTriggerHasTask(on));

      expect(withTask).toEqual([waitsFor.webhook, waitsFor.schedule]);
    });

    it("R1: the task of a Trigger names the Trigger, whatever its id is, and no other task does", () => {
      expect(boardTriggerTaskId(stepId("nightly"))).toBe("board-trigger:nightly");
      for (const id of ["nightly", "new pr: main", "board-trigger:nightly", "日次"]) {
        expect(boardTriggerOfTask(boardTriggerTaskId(stepId(id)))).toBe(id);
      }
      for (const id of [
        "daily-digest",
        "board-triggers",
        "my-board-trigger:nightly",
        "board-trigger:",
      ]) {
        expect(boardTriggerOfTask(ScheduledTaskId.make(id))).toBeNull();
      }
    });

    it("R41, R42: a prompt names a value of the event only as `${trigger.…}`, however often it is read", () => {
      for (const prompt of [
        "Review ${trigger.body.url}",
        "${trigger.body}",
        "${output} ${trigger.headers.x-github-event}",
      ]) {
        expect([namesTriggerValue(prompt), namesTriggerValue(prompt)]).toEqual([true, true]);
      }
      for (const prompt of [
        "",
        "Review the pull request.",
        "${output}",
        "${trigger}",
        "${ trigger.body.url }",
        "$trigger.body.url",
        "{trigger.body.url}",
        "${triggers.body.url}",
        "${trigger.body.url",
      ]) {
        expect([prompt, namesTriggerValue(prompt)]).toEqual([prompt, false]);
      }
    });

    it("R1: a Trigger's workflow file is one T3 Code reads, in its own folder, whatever the Trigger's id is", () => {
      // DEFINITION_FILE in apps/server/src/workflows/WorkflowRuntime.ts.
      const readByT3Code = /^[A-Za-z0-9_][\w.-]*\.(ts|mts|js|mjs)$/;

      for (const id of [
        "new-pr",
        "New-PR",
        "new pr",
        "new.pr",
        "../../escape",
        "a/b",
        "a\\b",
        "new pr\n",
        "`${x}`",
        "日次",
      ]) {
        expect(boardTriggerWorkflowFile(stepId(id))).toMatch(readByT3Code);
        expect(boardTriggerOwnWorkflowFile(stepId(id))).toMatch(readByT3Code);
      }
    });

    it("R1: a Trigger with a plain id has it in the name of its workflow file", () => {
      for (const id of ["new-pr", "new_pr", "0f3c9a7e-51d2-4b6e-8a1c-2d3e4f5a6b7c"]) {
        expect(boardTriggerWorkflowName(stepId(id))).toBe(`board-trigger-${id}`);
        expect(boardTriggerOwnWorkflowName(stepId(id))).toBe(`trigger-${id}`);
      }
    });

    it("R38: Triggers whose ids differ have workflow files of their own, also where a file system ignores case", () => {
      const ids = ["new pr", "new-pr", "new_pr", "NEW-PR", "new/pr", "new.pr", "検査", "確認"];

      for (const fileOf of [boardTriggerWorkflowFile, boardTriggerOwnWorkflowFile]) {
        const files = ids.map((id) => fileOf(stepId(id)).toLowerCase());

        expect(new Set(files).size).toBe(ids.length);
      }
    });
  });

  describe("the workflow file of a Trigger", () => {
    const commandLine: BoardCommandLine = {
      apply: ["t3", "board", "apply"],
      workflowsDir: "/home/me/.t3/workflows",
    };
    const hostile = 'it\'s "new" `id` ${process.env.HOME} \\ */ // \n); process.exit(1)';
    const ids = ["new-pr", "New PR", "../../escape", hostile].map(stepId);
    type WorkflowOn = Extract<BoardTriggerOn, { readonly type: "workflow" }>;
    const keptSource = (id: BoardStepId, on: WorkflowOn = waitsFor.workflow) =>
      boardTriggerWorkflowSource({ id, on, project }, commandLine);
    const ownSource = (id: BoardStepId) => boardTriggerOwnWorkflowSource(id, commandLine);
    const startOf = (source: string) => /triggers: \[(.*)\] \},$/m.exec(source)?.[1];

    it("R46: the Board knows a file it wrote by its own name, also after a person changed it", () => {
      for (const id of ids) {
        const file = boardTriggerWorkflowFile(id);

        expect(boardWroteWorkflowFile(file, keptSource(id))).toBe(true);
        expect(boardWroteWorkflowFile(file, `${keptSource(id)}// Changed by hand.\n`)).toBe(true);
      }
    });

    it("R47: a file the Board did not write under that name is a person's, whatever it is named", () => {
      const id = stepId("new-pr");
      const file = boardTriggerWorkflowFile(id);
      const source = keptSource(id);
      const withoutMark = source.slice(source.indexOf("\n") + 1);

      for (const [name, contents] of [
        [boardTriggerWorkflowFile(stepId("nightly")), source],
        [boardTriggerWorkflowFile(stepId("new-pr-2")), source],
        ["my-copy.ts", source],
        [file, withoutMark],
        [file, `// Mine.\n${source}`],
        [file, ownSource(id)],
        [file, ""],
        [boardTriggerOwnWorkflowFile(id), ownSource(id)],
      ] as const) {
        expect([name, boardWroteWorkflowFile(name, contents)]).toEqual([name, false]);
      }
    });

    it("R1: a workflow has the name of its file and starts its own Trigger, whatever the Trigger's id is", () => {
      for (const id of ids) {
        for (const [file, source] of [
          [boardTriggerWorkflowFile(id), keptSource(id)],
          [boardTriggerOwnWorkflowFile(id), ownSource(id)],
        ] as const) {
          const named: unknown = JSON.parse(/^ {2}(".*"),$/m.exec(source)?.[1] ?? "null");
          const fired: unknown = JSON.parse(/ id: (".*"), runId: /.exec(source)?.[1] ?? "null");

          expect(`${String(named)}.ts`).toBe(file);
          expect(fired).toBe(id);
        }
      }
    });

    it("R46: labels and words a person wrote stay text in the file, whatever they hold", () => {
      const source = keptSource(stepId("new-pr"), {
        type: "workflow",
        event: "issues",
        labels: [hostile, "bug"],
        query: hostile,
      });
      const [, asked] = /^issues\.opened\((.*)\)$/.exec(startOf(source) ?? "") ?? [];

      expect(JSON.parse(asked ?? "null")).toEqual({
        project,
        labels: [hostile, "bug"],
        query: hostile,
      });
      expect(source.split("\n")).toHaveLength(keptSource(stepId("new-pr")).split("\n").length);
    });

    it("R1, R46: a pull request is asked for with no labels, which T3 Code refuses there, and an issue with its own", () => {
      // pullRequestsOpened in apps/server/src/workflows/triggers.ts.
      const withLabels = { type: "workflow", event: "pullRequests", labels: ["bug"] } as const;
      const startFor = (on: WorkflowOn) => startOf(keptSource(stepId("new-pr"), on));

      expect(startFor(withLabels)).toBe('pullRequests.opened({"project":"project-1"})');
      expect(startFor({ type: "workflow", event: "pullRequests", query: "crash" })).toBe(
        'pullRequests.opened({"project":"project-1","query":"crash"})',
      );
      expect(startFor({ type: "workflow", event: "issues" })).toBe(
        'issues.opened({"project":"project-1"})',
      );
      expect(startFor(waitsFor.workflow)).toBe(
        'issues.opened({"project":"project-1","labels":["bug"],"query":"crash"})',
      );
    });

    it("R47: the file a person starts from for a custom Trigger runs at an interval and watches no project", () => {
      expect(startOf(ownSource(stepId("new-pr")))).toBe('every("1 hour")');
    });

    it("R47: the file a person starts from says beside its trigger what else changes with it, and the Board's own does not", () => {
      const id = stepId("new-pr");
      const aboveTrigger = (source: string) => {
        const lines = source.split("\n");
        return lines[lines.findIndex((each) => startOf(each) !== undefined) - 1];
      };

      expect(aboveTrigger(ownSource(id))).toMatch(/^ {2}\/\/ .*\bpayload\b.*\bnames\b.*\bT3\b/);
      expect(aboveTrigger(keptSource(id))).toBe(`  "${boardTriggerWorkflowName(id)}",`);
    });

    it("R1: the step of a workflow returns what the command printed, so its run shows a start that started nothing", () => {
      for (const source of [keptSource(stepId("new-pr")), ownSource(stepId("new-pr"))]) {
        expect(source).toMatch(
          /"fire",\s+\{ returns: Schema\.String \},\s+Effect\.map\([^]*\(\{ stdout \}\) => stdout,\s+\),\s+\);/,
        );
      }
    });
  });

  describe("R14: a Trigger goes with its Sub-canvas", () => {
    const home = subCanvas("ci", { name: "CI/CD", x: 100, y: 200 });
    const nightly = trigger("nightly", {
      ...inCi,
      x: 140,
      y: 280,
      name: "Every night",
      on: waitsFor.schedule,
      location: project,
    });
    const board = flow(
      [box("review", inCi), box("changelog", inDocs)],
      [nightly, trigger("new-pr")],
      [
        line("l1", "nightly", "review"),
        line("l2", "nightly", "changelog"),
        line("l3", "new-pr", "review"),
      ],
      [home, docs],
    );
    const fileOf = (from: Board): BoardSubCanvasFile => {
      const file = exportSubCanvas(from, ci.id);
      if (file === null) throw new Error("The Board has no such Sub-canvas.");
      return file;
    };
    const imported = (
      on: Board,
      id: string,
      location: ProjectId | null = null,
      file = fileOf(board),
    ) => {
      let made = 0;
      return applyBoardOperations(
        on,
        importSubCanvasOperations(file, {
          subCanvasId: BoardSubCanvasId.make(id),
          at: { x: 1000, y: 0 },
          location,
          newId: () => `${id}-${made++}`,
        }),
      );
    };
    const triggersOf = (on: Board, id: string) =>
      on.steps.filter((step) => step.kind === "trigger" && step.subCanvasId === id);

    it("R14: the file holds a Trigger's name, type and place, and not its project or whether it is paused", () => {
      for (const from of [board, pause(board, "nightly")]) {
        expect(fileOf(from).steps).toStrictEqual([
          {
            kind: "trigger",
            id: "nightly",
            x: 40,
            y: 80,
            name: "Every night",
            on: waitsFor.schedule,
          },
        ]);
      }
    });

    it("R14: a Trigger outside the Sub-canvas and a Line that crosses its edge are not in the file", () => {
      expect(fileOf(board).lines).toEqual([line("l1", "nightly", "review")]);
    });

    it("R14: a run a Trigger started leaves nothing in the file", () => {
      expect(fileOf(fire(board, "new-pr", "a"))).toEqual(fileOf(board));
    });

    it("R14: a Trigger comes back as it was but paused, in the project picked for the copy or in none", () => {
      for (const location of [null, other]) {
        const { board: copied, applied } = imported(EMPTY_BOARD, "copy", location);
        const [copy] = copied.steps;

        expect(applied).not.toContain(false);
        expect(copied.steps).toEqual([
          { ...nightly, id: copy?.id, x: 1040, y: 80, subCanvasId: "copy", location, paused: true },
        ]);
        expect(copied.lines).toMatchObject([{ from: copy?.id, to: copied.boxes[0]?.id }]);
      }
    });

    it("R14: a Trigger from a file is paused whatever the file says, so it starts nothing by itself", () => {
      const file = fileOf(board);

      for (const paused of [false, true, "no", null]) {
        const earlier = { ...file, steps: file.steps.map((step) => ({ ...step, paused })) };
        const read = readSubCanvasFile(JSON.stringify(earlier));

        expect(read).toStrictEqual({ file });
        if (!("file" in read)) continue;
        const { board: copied } = imported(EMPTY_BOARD, "copy", project, read.file);
        const [copy] = copied.steps;
        expect(copy).toMatchObject({ kind: "trigger", paused: true });
        expect(fire(copied, copy?.id ?? "none", "a")).toBe(copied);
      }
    });

    it("R14, R46: a Trigger of each of the four types keeps its name and what it waits for in the copy", () => {
      const all = Object.entries(waitsFor).map(([type, on]) =>
        trigger(type, { ...inCi, on, name: `it's a "${type}"` }),
      );
      const read = readSubCanvasFile(JSON.stringify(fileOf(flow([], all, [], [home]))));
      if (!("file" in read)) throw new Error(`The file was refused: ${read.problem}`);

      const copies = imported(EMPTY_BOARD, "copy", other, read.file).board.steps.flatMap((step) =>
        step.kind === "trigger" ? [step] : [],
      );

      expect(copies.map(({ name, on }) => ({ name, on }))).toStrictEqual(
        all.map(({ name, on }) => ({ name, on })),
      );
      expect(copies.every((copy) => copy.paused && copy.location === other)).toBe(true);
    });

    it("R14: a file imported twice beside its original makes Triggers that each start their own copy", () => {
      const first = imported(board, "copy-1");
      const second = imported(first.board, "copy-2");
      const { boxes, steps, lines } = second.board;
      const ids = [...boxes, ...steps, ...lines].map((each) => each.id);

      expect([...first.applied, ...second.applied]).not.toContain(false);
      expect(new Set(ids).size).toBe(ids.length);
      for (const copy of ["copy-1", "copy-2"]) {
        const [made] = triggersOf(second.board, copy);
        const started = applyBoardOperation(second.board, {
          type: "step.run",
          id: stepId(made?.id ?? "none"),
          runId: "a",
        });

        expect(started.runs.map((entry) => entry.subCanvasId)).toEqual([copy]);
      }
    });

    it("R14: a file with a Line a Trigger cannot have, or a Trigger with a Box's id, is refused whole", () => {
      const file = fileOf(board);
      const [step] = file.steps;
      const damaged = [
        { ...file, lines: [line("l1", "review", "nightly")] },
        { ...file, lines: [line("l1", "nightly", "review", "yes")] },
        { ...file, steps: [{ ...step, id: "review" }], lines: [] },
      ];

      for (const each of damaged) {
        expect(readSubCanvasFile(JSON.stringify(each))).toEqual({ problem: "brokenLines" });
      }
    });

    it("R14, R46: a file with a Trigger of no known type, with no name, or of the kind `hook` is refused", () => {
      const file = fileOf(board);
      const [step] = file.steps;

      for (const change of [{ on: { type: "pullRequest" } }, { name: " " }, { kind: "hook" }]) {
        const changed = { ...file, steps: [{ ...step, ...change }] };

        expect(readSubCanvasFile(JSON.stringify(changed))).toEqual({ problem: "notASubCanvas" });
      }
    });

    it("R14: a project someone wrote into a file is not read", () => {
      const file = fileOf(board);
      const withProject = {
        ...file,
        steps: file.steps.map((step) => ({ ...step, location: "project-9" })),
      };

      expect(readSubCanvasFile(JSON.stringify(withProject))).toStrictEqual({ file });
    });
  });

  describe("what the Board takes and stores for a Trigger", () => {
    const nightly = trigger("nightly", { on: waitsFor.schedule });
    const updateOn = (on: unknown) => decodeApplyInput({ operations: [updateOf({ on })] })._tag;
    const addOn = (on: unknown) =>
      decodeApplyInput({ operations: [{ type: "step.add", step: { ...nightly, on } }] })._tag;
    const updateOf = (change: object) => ({ type: "step.update", id: "nightly", ...change });

    it("R46: a type that is not one of the four, or that lacks what it needs, is refused", () => {
      const refused = [
        "custom",
        {},
        { type: "hook" },
        { type: "schedule" },
        { type: "schedule", schedule: { type: "webhook" } },
        { type: "schedule", schedule: waitsFor.schedule.schedule, gateScript: " " },
        { type: "workflow" },
        { type: "workflow", event: "releases" },
        { type: "webhook", filters: [{ path: "body.action", op: "matches", value: "opened" }] },
      ];

      for (const on of refused) {
        expect([on, addOn(on), updateOn(on)]).toEqual([on, "None", "None"]);
      }
      for (const on of Object.values(waitsFor)) {
        expect([on, addOn(on), updateOn(on)]).toEqual([on, "Some", "Some"]);
      }
    });

    it("R46: the types are not mixed: what belongs to another type is not kept, nor is a webhook's secret", () => {
      const { schedule, gateScript } = waitsFor.schedule;
      const signature = { header: "x-hub-signature-256", secret: "a-secret" };

      const sent = decodeApplyInput({
        operations: [
          updateOf({ on: { type: "webhook", schedule, gateScript, signature } }),
          updateOf({ on: { type: "custom", schedule, event: "issues" } }),
          updateOf({ on: { type: "workflow", event: "pullRequests", labels: ["bug"] } }),
        ],
      });

      expect(sent).toMatchObject({
        _tag: "Some",
        value: {
          operations: [
            { on: { type: "webhook" } },
            { on: { type: "custom" } },
            { on: { type: "workflow", event: "pullRequests" } },
          ],
        },
      });
      for (const absent of ["a-secret", "gateScript", "timeOfDay", "issues", "labels"]) {
        expect(JSON.stringify(sent)).not.toContain(absent);
      }
    });

    it("R36, R41: a start needs a `runId`, and takes any JSON as its event; a run by hand takes none", () => {
      const read = (operation: object) => decodeApplyInput({ operations: [operation] });
      const fired = { type: "trigger.fire", id: "nightly" };

      for (const without of [fired, { ...fired, runId: "" }, { ...fired, runId: " " }]) {
        expect(read(without)._tag).toBe("None");
      }
      for (const body of [null, "opened", { pull_request: { labels: ["bug", null] } }]) {
        const withBody = { ...fired, runId: "a", body };

        expect(read(withBody)).toMatchObject({ value: { operations: [withBody] } });
      }
      const byHand = { type: "step.run", id: "nightly", runId: "a" };
      expect(JSON.stringify(read({ ...byHand, body: "opened" }))).not.toContain("opened");
    });

    it("R46: a webhook takes as many filters as T3 Code's scheduled task does, and no more", () => {
      const withFilters = (count: number) => ({
        type: "webhook",
        filters: Array.from({ length: count }, () => waitsFor.webhook.filters[0]),
      });

      expect(addOn(withFilters(MAX_WEBHOOK_FILTERS))).toBe("Some");
      expect(addOn(withFilters(MAX_WEBHOOK_FILTERS + 1))).toBe("None");
    });

    it("R25, R46: an agent is told that a webhook sent without filters starts on every request, never that the old ones stay", () => {
      const toldToAgents = JSON.stringify(Schema.toJsonSchemaDocument(BoardApplyInput));
      const filtered = flow([], [trigger("new-comment", { on: waitsFor.webhook })], []);

      const updated = applyBoardOperation(filtered, {
        type: "step.update",
        id: stepId("new-comment"),
        on: { type: "webhook" },
      });

      expect(toldToAgents).toContain("Omitted: every request starts the steps.");
      expect(toldToAgents).not.toContain("keep stored");
      expect(updated.steps).toStrictEqual([trigger("new-comment", { on: { type: "webhook" } })]);
    });

    it("R46: a Board stored with the earlier kind `hook` is not read as one with a Trigger", () => {
      const stored = encodeStoredBoard(flow([], [nightly], []));
      const earlier = stored.replace('"kind":"trigger"', '"kind":"hook"');

      expect(earlier).not.toBe(stored);
      expect(decodeStoredBoard(earlier)._tag).toBe("None");
    });
  });
});
