import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { BoardDelivery, BoardRun, BoardSubCanvasId } from "@t3tools/contracts/board";
import { BOARD_THREAD_GROUP } from "@t3tools/shared/board";

// R33, R34: what a Sub-canvas's header shows of its history. The history itself is kept by the
// Board's one rule set (packages/shared/src/board.ts); this reads it.

/** R33: the history of a Sub-canvas, newest entry first. One run is one entry. */
export function subCanvasHistory(
  runs: ReadonlyArray<BoardRun>,
  id: BoardSubCanvasId,
): ReadonlyArray<BoardRun> {
  return runs.filter((entry) => entry.subCanvasId === id).reverse();
}

/**
 * R33: whether an entry is one run. The other kind holds the chats no run started, which a run
 * then made their Box let go of: they stay in the Board's own thread group (R5).
 */
export function isRunEntry(entry: Pick<BoardRun, "group">): boolean {
  return entry.group.id !== BOARD_THREAD_GROUP.id;
}

/**
 * `next` when its members differ from `previous`, else `previous` itself. State that is worked
 * out again on every change keeps its identity with this while it says the same, so what reads
 * it is not told of a change that is none (R35: no redraw for an update that changes nothing).
 */
export function heldSet<A>(previous: ReadonlySet<A>, next: ReadonlySet<A>): ReadonlySet<A> {
  if (previous.size !== next.size) return next;
  for (const member of next) if (!previous.has(member)) return next;
  return previous;
}

/**
 * R34: the runs that have an OUTPUT on its way to a step: a chat is about to start, or a Check
 * is being decided. One that failed is not on its way, and one that waits at a Human approval
 * waits for the owner. The ids are the runs' thread group ids, each once.
 */
export function runsOnTheirWay(deliveries: ReadonlyArray<BoardDelivery>): ReadonlyArray<string> {
  const ids = new Set<string>();
  for (const delivery of deliveries) {
    if (
      delivery.run !== undefined &&
      delivery.failed === undefined &&
      delivery.workflowRunId === undefined
    ) {
      ids.add(delivery.run.id);
    }
  }
  return [...ids];
}

/**
 * R34: whether an entry is working: a chat of it is working in T3 Code, or the run has an OUTPUT
 * on its way. Pass the working chats of the environment and `runsOnTheirWay` of the Board.
 */
export function historyEntryIsWorking(
  entry: BoardRun,
  workingChats: ReadonlySet<ThreadId>,
  onTheirWay: ReadonlySet<string>,
): boolean {
  return (
    entry.chats.some((chat) => workingChats.has(chat.threadId)) ||
    (isRunEntry(entry) && onTheirWay.has(entry.group.id))
  );
}

/**
 * R34: how many entries of a history are working. Two live runs are two. The chats no run
 * started are one entry, and count as one while any of them works.
 */
export function workingEntryCount(
  history: ReadonlyArray<BoardRun>,
  workingChats: ReadonlySet<ThreadId>,
  onTheirWay: ReadonlySet<string>,
): number {
  return history.filter((entry) => historyEntryIsWorking(entry, workingChats, onTheirWay)).length;
}
