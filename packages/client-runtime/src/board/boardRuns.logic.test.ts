import { ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  BoardBoxId,
  type BoardDelivery,
  BoardDeliveryId,
  type BoardRun,
  BoardStepId,
  BoardSubCanvasId,
} from "@t3tools/contracts/board";
import { BOARD_THREAD_GROUP } from "@t3tools/shared/board";
import { describe, expect, it } from "vite-plus/test";

import {
  heldSet,
  historyEntryIsWorking,
  isRunEntry,
  runsOnTheirWay,
  subCanvasHistory,
  workingEntryCount,
} from "./boardRuns.logic.ts";

const ci = BoardSubCanvasId.make("ci");
const docs = BoardSubCanvasId.make("docs");
const group = (run: string) => ({ id: `factory-board-run-${run}`, name: `CI · run ${run}` });
const entry = (
  run: string,
  threads: ReadonlyArray<string>,
  subCanvasId: BoardSubCanvasId = ci,
): BoardRun => ({
  group: group(run),
  subCanvasId,
  chats: threads.map((thread) => ({
    boxId: BoardBoxId.make(`box-${thread}`),
    threadId: ThreadId.make(thread),
  })),
});
const delivery = (run: string | null, overrides: Partial<BoardDelivery> = {}): BoardDelivery => ({
  id: BoardDeliveryId.make(`delivery-${run}`),
  to: BoardStepId.make("build"),
  text: "",
  from: null,
  ...(run === null ? {} : { run: group(run) }),
  ...overrides,
});
const working = (...threads: ReadonlyArray<string>) =>
  new Set(threads.map((thread) => ThreadId.make(thread)));
const none: ReadonlySet<string> = new Set();

describe("the history of a Sub-canvas", () => {
  const runs = [entry("a", ["t1"]), entry("x", ["t9"], docs), entry("b", ["t2", "t3"])];

  it("R33: the history is the runs of that Sub-canvas alone, newest first, one entry for each run", () => {
    expect(subCanvasHistory(runs, ci).map((run) => run.group.id)).toEqual([
      "factory-board-run-b",
      "factory-board-run-a",
    ]);
    expect(subCanvasHistory(runs, docs)).toEqual([runs[1]]);
    expect(subCanvasHistory(runs, BoardSubCanvasId.make("empty"))).toEqual([]);
  });

  it("R33: the chats no run started are an entry that is not a run", () => {
    expect(isRunEntry(runs[0]!)).toBe(true);
    expect(isRunEntry({ group: BOARD_THREAD_GROUP })).toBe(false);
  });

  it("R34: a run is working while one of its chats works", () => {
    expect(historyEntryIsWorking(runs[2]!, working("t3"), none)).toBe(true);
    expect(historyEntryIsWorking(runs[2]!, working("t1"), none)).toBe(false);
    expect(historyEntryIsWorking(runs[2]!, working(), none)).toBe(false);
  });

  it("R34: a run is working while an OUTPUT of it is on its way, before any chat of it works", () => {
    const onTheirWay = new Set(runsOnTheirWay([delivery("b")]));

    expect(historyEntryIsWorking(entry("b", []), working(), onTheirWay)).toBe(true);
    expect(historyEntryIsWorking(entry("a", []), working(), onTheirWay)).toBe(false);
  });

  it("R34: an OUTPUT that failed, waits for the owner or is of no run makes no run work", () => {
    expect(
      runsOnTheirWay([
        delivery("a", { failed: "The Box has no location." }),
        delivery("b", { workflowRunId: "workflow-1" }),
        delivery(null),
        delivery("c"),
        delivery("c"),
      ]),
    ).toEqual(["factory-board-run-c"]);
  });

  it("R34: the chats of no run work only while one of them works", () => {
    const byHand: BoardRun = { ...entry("a", ["t1"]), group: BOARD_THREAD_GROUP };

    expect(historyEntryIsWorking(byHand, working("t1"), none)).toBe(true);
    expect(historyEntryIsWorking(byHand, working(), new Set([BOARD_THREAD_GROUP.id]))).toBe(false);
  });

  it("R34: two live runs of one Sub-canvas are both working", () => {
    const history = subCanvasHistory(runs, ci);

    expect(workingEntryCount(history, working("t1", "t3"), none)).toBe(2);
    expect(workingEntryCount(history, working("t1"), none)).toBe(1);
    expect(workingEntryCount(history, working("t9"), none)).toBe(0);
  });

  it("R35: a set that says the same stays the set it was, so nothing redraws for it", () => {
    const held = working("t1", "t2");

    expect(heldSet(held, working("t2", "t1"))).toBe(held);
    expect(heldSet(held, working("t1"))).not.toBe(held);
    expect(heldSet(held, working("t1", "t3"))).not.toBe(held);
    expect(heldSet(held, working("t1", "t2", "t3"))).not.toBe(held);
  });
});
