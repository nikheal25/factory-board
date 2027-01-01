import {
  heldSet,
  runsOnTheirWay,
  subCanvasHistory,
  workingEntryCount,
} from "@t3tools/client-runtime/board/runs";
import { createBoardEnvironmentAtoms } from "@t3tools/client-runtime/board/state";
import { resolveThreadWorkingStartedAt } from "@t3tools/client-runtime/state/models";
import { quietThreadShellList } from "@t3tools/client-runtime/state/threads";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { Board, BoardRun, BoardSubCanvasId } from "@t3tools/contracts/board";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentThreadShells } from "./threads";

/** The Board's live state and commands on each environment. */
export const boardEnvironment = createBoardEnvironmentAtoms(connectionAtomRuntime);

const NO_RUNS: ReadonlyArray<BoardRun> = [];

const liveBoard = (environmentId: EnvironmentId) =>
  boardEnvironment.board({ environmentId, input: {} });

const boardOf = (result: AsyncResult.AsyncResult<Board, unknown>): Board | null =>
  AsyncResult.getOrElse(result, () => null);

/**
 * R33: the history of every Sub-canvas of an environment's Board, as the server last sent it.
 * The Board's rules keep the list's identity while no run changes, so what reads it is told when
 * a run starts or a Box gets its chat, and of no other change to the Board.
 */
export const boardRunsAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => boardOf(get(liveBoard(environmentId)))?.runs ?? NO_RUNS).pipe(
    Atom.withLabel(`board:runs:${environmentId}`),
  ),
);

// Every chat, held through the streaming ticks of a working one, as T3 Code's own lists are
// (`quietThreadShellList` in client-runtime state/threadShell.ts). All chats are in it, also ones
// T3 Code's tag filter hides: a hidden chat that works is still a run that works.
const quietChatsAtom = quietThreadShellList(environmentThreadShells.threadShellsAtom).pipe(
  Atom.withLabel("board:quiet-chats"),
);

/**
 * R34: the chats of an environment that are working now, under the rule a Box shows "Working"
 * by (`resolveThreadWorkingStartedAt`). The set keeps its identity while the same chats work, so
 * what reads it is told when a chat starts or stops working and of no other change to a chat.
 */
export const boardWorkingChatsAtom = Atom.family((environmentId: EnvironmentId) => {
  let previous: ReadonlySet<ThreadId> = new Set();
  return Atom.make((get) => {
    const working = new Set<ThreadId>();
    for (const thread of get(quietChatsAtom)) {
      if (
        thread.environmentId === environmentId &&
        resolveThreadWorkingStartedAt(thread) !== null
      ) {
        working.add(thread.id);
      }
    }
    previous = heldSet(previous, working);
    return previous;
  }).pipe(Atom.withLabel(`board:working-chats:${environmentId}`));
});

/**
 * R34: the runs of an environment's Board that have an OUTPUT on its way to a step
 * (`runsOnTheirWay`), by their thread group ids. It keeps its identity while they are the same.
 */
export const boardRunsOnTheirWayAtom = Atom.family((environmentId: EnvironmentId) => {
  let previous: ReadonlySet<string> = new Set();
  return Atom.make((get) => {
    const board = boardOf(get(liveBoard(environmentId)));
    previous = heldSet(previous, new Set(board === null ? [] : runsOnTheirWay(board.deliveries)));
    return previous;
  }).pipe(Atom.withLabel(`board:runs-on-their-way:${environmentId}`));
});

// A family is keyed by one value, and neither id has a line break in it.
const subCanvasKey = (environmentId: EnvironmentId, subCanvasId: BoardSubCanvasId) =>
  `${environmentId}\n${subCanvasId}`;

const workingRunCountAtom = Atom.family((key: string) => {
  const [environmentId, subCanvasId] = key.split("\n") as [EnvironmentId, BoardSubCanvasId];
  return Atom.make((get) =>
    workingEntryCount(
      subCanvasHistory(get(boardRunsAtom(environmentId)), subCanvasId),
      get(boardWorkingChatsAtom(environmentId)),
      get(boardRunsOnTheirWayAtom(environmentId)),
    ),
  ).pipe(Atom.withLabel(`board:working-runs:${key}`));
});

/**
 * R34: how many entries of one Sub-canvas's history are working now. It is one number, so the
 * header that reads it redraws when that number changes: not for a run, a chat or a change of
 * another Sub-canvas, and not for a chat that is not the Board's.
 */
export const boardWorkingRunCountAtom = (
  environmentId: EnvironmentId,
  subCanvasId: BoardSubCanvasId,
) => workingRunCountAtom(subCanvasKey(environmentId, subCanvasId));
