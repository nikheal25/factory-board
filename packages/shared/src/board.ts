import {
  CommandId,
  MessageId,
  ProjectId,
  ScheduledTaskId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import {
  type Board,
  type BoardBox,
  type BoardDelivery,
  BoardDeliveryId,
  type BoardEditOperation,
  type BoardHook,
  type BoardLine,
  BoardLineId,
  type BoardOperation,
  type BoardRun,
  type BoardStart,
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
  runs: [],
};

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
 * R5: the Board's relation to its chats is shown with T3 Code's thread groups. The chat of a Box
 * that no run of a Sub-canvas reached is in this one group, so the left-hand list shows which
 * chats are on the Board. The name is the spec's term and is stored with the thread, so it is the
 * same for every client and language.
 */
export const BOARD_THREAD_GROUP: ThreadGroup = { id: "factory-board", name: "Board" };

const RUN_GROUP_PREFIX = `${BOARD_THREAD_GROUP.id}-run-`;

/** R5, R30: whether a thread group is the Board's own or the group of one of its runs. */
export function isBoardGroup(group: Pick<ThreadGroup, "id"> | null | undefined): boolean {
  return (
    group != null && (group.id === BOARD_THREAD_GROUP.id || group.id.startsWith(RUN_GROUP_PREFIX))
  );
}

// T3 Code's limits for a thread group (`ThreadGroup` in packages/contracts/src/orchestrationV2.ts).
const GROUP_ID_LENGTH = 64;
const GROUP_NAME_LENGTH = 80;

const plainWords = (text: string) => text.replace(/\p{Cc}+/gu, " ").trim();

/**
 * R30: the T3 Code thread group of one run of a Sub-canvas: every chat the run starts is in it, so
 * the left-hand list keeps each run with its chats. The id is made from the run's id and the name
 * from the Sub-canvas's name and `at`, when the run started, so a run has one group.
 */
export function boardRunGroup(run: {
  readonly runId: string;
  readonly subCanvasName: string;
  readonly at: string | undefined;
}): ThreadGroup {
  const id = `${RUN_GROUP_PREFIX}${run.runId.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
  const at = run.at === undefined ? "" : plainWords(run.at).slice(0, 24);
  const ending = at === "" ? " · run" : ` · run ${at}`;
  const title = plainWords(run.subCanvasName) || "Sub-canvas";
  return {
    id: id.slice(0, GROUP_ID_LENGTH),
    name: `${title.slice(0, GROUP_NAME_LENGTH - ending.length).trimEnd()}${ending}`,
  };
}

/**
 * R12: the names by which a Human approval is asked and answered with T3 Code's own workflow
 * question (`ask` in apps/server/src/workflows/Workflows.ts). The server asks with them and a
 * client answers with them, through T3 Code's `workflows.answer`.
 */
export const BOARD_HUMAN_APPROVAL = {
  question: "human-approval",
  choice: "Approve",
  no: "No",
} as const;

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

/** Whether a step is a Hook: the step that starts what its Lines lead to by itself (R39). */
export function isBoardHook(step: BoardBox | BoardStep | undefined): step is BoardHook {
  return step !== undefined && !isBoardBox(step) && step.kind === "hook";
}

/** Whether a flow begins at the step: a Start or a Hook. No Line points to one (R10, R39). */
export function beginsFlow(step: BoardBox | BoardStep): step is BoardStart | BoardHook {
  return !isBoardBox(step) && (step.kind === "start" || step.kind === "hook");
}

const HOOK_TASK_PREFIX = "board-hook:";

/**
 * R1: T3 Code watches for what a Hook waits for with one scheduled task of its own. Its id is
 * made from the Hook's, so the Board and T3 Code name the same task without storing its id.
 */
export function boardHookTaskId(id: BoardStepId): ScheduledTaskId {
  return ScheduledTaskId.make(`${HOOK_TASK_PREFIX}${id}`);
}

/** The Hook a scheduled task is the task of, or null for a task that is not a Hook's. */
export function boardHookOfTask(id: ScheduledTaskId): BoardStepId | null {
  return id.startsWith(HOOK_TASK_PREFIX)
    ? BoardStepId.make(id.slice(HOOK_TASK_PREFIX.length))
    : null;
}

/**
 * R37: whether T3 Code watches for what the Hook waits for: its trigger is one of T3 Code's
 * schedules and it has the project a scheduled task needs. A `command` Hook is started by the
 * program that sends `hook.fire`.
 */
export function boardHookIsWatched(hook: BoardHook): hook is BoardHook & {
  readonly location: ProjectId;
} {
  return hook.trigger.type !== "command" && hook.location !== null;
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
  const { type: _type, id, ...patch } = operation;
  const next: BoardSubCanvas = patched(current, patch);
  const subCanvases =
    next === current ? board.subCanvases : replaceAt(board.subCanvases, index, next);
  // R32: the project picked in the header is where the Sub-canvas runs, so every Box of it is
  // put there, also one that has its chat: it starts its next chat there. A Box whose start is
  // asked for is left as it is, because that start is asked again with what it was asked with.
  const { location } = operation;
  const boxes =
    location === undefined
      ? board.boxes
      : kept(board.boxes, (box) =>
          box.subCanvasId !== id || box.location === location || startIsAsked(box)
            ? box
            : { ...box, location },
        );
  // A Hook of the Sub-canvas that has no project yet takes it, so a Sub-canvas that came from a
  // file is watched for once its project is picked. A Hook with a project keeps its own: it is
  // T3 Code's task that has one, and it can watch another repository than the Boxes work in.
  const steps =
    location === undefined
      ? board.steps
      : kept(board.steps, (step) =>
          step.kind === "hook" && step.subCanvasId === id && step.location === null
            ? { ...step, location }
            : step,
        );
  return subCanvases === board.subCanvases && boxes === board.boxes && steps === board.steps
    ? board
    : { ...board, subCanvases, boxes, steps };
}

// R4: T3 Code was asked to start the Box's chat and the Box does not have it yet.
function startIsAsked(box: BoardBox): boolean {
  return box.threadId === null && box.startingThreadId !== undefined;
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

// R4: a Box is its chat. Once the chat exists, or T3 Code was asked to start it, the prompt, location,
// model and access are what that chat started with, and an edit of the Box no longer changes them.
// R32: the location alone still follows the project picked for the Box's Sub-canvas.
function boxContentIsSet(box: BoardBox): boolean {
  return box.threadId !== null || box.startingThreadId !== undefined;
}

// Owner's words, section 11: a step is part of a Sub-canvas that is on the Board, or of none.
function membershipIsKnown(board: Board, subCanvasId: BoardSubCanvasId | null | undefined) {
  return subCanvasId == null || board.subCanvases.some((subCanvas) => subCanvas.id === subCanvasId);
}

// R10: an OUTPUT on its way along each of `lines`. `cause` is what sent it, so the same cause and
// Line always make the same delivery. R30: `run` is the run the OUTPUT is of, if it is of one.
function along(
  lines: ReadonlyArray<BoardLine>,
  cause: string,
  text: string,
  from: BoardStepId | null,
  run: ThreadGroup | undefined,
): ReadonlyArray<BoardDelivery> {
  return lines.map((line) => ({
    id: BoardDeliveryId.make(`${cause}>${line.id}`),
    to: line.to,
    text,
    from,
    ...(run === undefined ? {} : { run }),
  }));
}

// Puts deliveries on the Board. R12: an OUTPUT that reaches a Human approval makes it wait again.
// R30: a Box with no chat is of the run whose OUTPUT reaches it, so its chat starts in that run's
// group, also when its Line was drawn after the run started.
function send(board: Board, deliveries: ReadonlyArray<BoardDelivery>): Board {
  const fresh = deliveries.filter(
    (delivery) => !board.deliveries.some((existing) => existing.id === delivery.id),
  );
  if (fresh.length === 0) return board;
  const reached = new Map(fresh.map((delivery) => [delivery.to, delivery.run]));
  const steps = kept(board.steps, (step) => (reached.has(step.id) ? unasked(step) : step));
  const boxes = kept(board.boxes, (box) => {
    if (!reached.has(box.id) || box.threadId !== null || box.startingThreadId !== undefined) {
      return box;
    }
    const run = reached.get(box.id);
    if (sameValue(box.run, run)) return box;
    const { run: _run, ...rest } = box;
    return run === undefined ? rest : { ...rest, run };
  });
  return { ...board, boxes, steps, deliveries: [...board.deliveries, ...fresh] };
}

// Maps a list, and gives the same list back when no entry changed, so nothing in it redraws.
function kept<T>(items: ReadonlyArray<T>, change: (item: T) => T): ReadonlyArray<T> {
  let next: Array<T> | null = null;
  items.forEach((item, index) => {
    const changed = change(item);
    if (changed === item) return;
    next ??= items.slice();
    next[index] = changed;
  });
  return next ?? items;
}

// R12: a Human approval without the answer the owner last gave it.
function unasked(step: BoardStep): BoardStep {
  if (step.kind !== "humanApproval" || !(step.approved || step.no !== undefined)) return step;
  const { no: _no, ...approval } = step;
  return { ...approval, approved: false };
}

// R11, R12: a Check or a Human approval without the answer it last gave.
function unanswered(step: BoardStep): BoardStep {
  if (step.kind !== "check" || step.last === undefined) return unasked(step);
  const { last: _last, ...check } = step;
  return check;
}

// Every step a Line leads to from `from`, however many Lines away, with `from` itself.
function reachedFrom(board: Board, from: ReadonlyArray<BoardStepId>): ReadonlySet<BoardStepId> {
  const seen = new Set(from);
  const waiting = [...from];
  for (let next = waiting.pop(); next !== undefined; next = waiting.pop()) {
    for (const line of board.lines) {
      if (line.from !== next || seen.has(line.to)) continue;
      seen.add(line.to);
      waiting.push(line.to);
    }
  }
  return seen;
}

// R33: where the history entry of a group is. A run has one entry, whatever Sub-canvas a Box it
// reached is part of. The Board's own group has one entry for each Sub-canvas.
function historyEntryIndex(
  runs: ReadonlyArray<BoardRun>,
  group: ThreadGroup,
  subCanvasId: BoardSubCanvasId | null,
): number {
  return runs.findIndex(
    (entry) =>
      entry.group.id === group.id &&
      (group.id !== BOARD_THREAD_GROUP.id || entry.subCanvasId === subCanvasId),
  );
}

/**
 * R33: whether a chat of `box` has a history to be in once the Box lets go of it: the Box is part
 * of a Sub-canvas, or the run it is of has its entry. A Box of no Sub-canvas that no such run
 * reached has none, and its chat is then only in T3 Code.
 */
export function boxChatIsKept(
  runs: ReadonlyArray<BoardRun>,
  box: Pick<BoardBox, "subCanvasId" | "run">,
): boolean {
  return (
    box.subCanvasId !== null || historyEntryIndex(runs, box.run ?? BOARD_THREAD_GROUP, null) !== -1
  );
}

// R33: the history with a chat of `box` in the entry of the run the Box is of, or of the Board's
// own group when it is of none. The entry is made when there is none yet, which is how a run from
// before the history was kept gets one. One chat is in one entry: a chat that is already in the
// history, such as one dropped back onto a Box, stays in the run that started it.
function withChatKept(
  runs: ReadonlyArray<BoardRun>,
  box: BoardBox,
  threadId: ThreadId,
): ReadonlyArray<BoardRun> {
  if (runs.some((entry) => entry.chats.some((held) => held.threadId === threadId))) return runs;
  const group = box.run ?? BOARD_THREAD_GROUP;
  const index = historyEntryIndex(runs, group, box.subCanvasId);
  const entry = runs[index];
  const chat = { boxId: box.id, threadId };
  if (entry !== undefined) {
    return replaceAt(runs, index, { ...entry, chats: [...entry.chats, chat] });
  }
  return box.subCanvasId === null
    ? runs
    : [...runs, { group, subCanvasId: box.subCanvasId, chats: [chat] }];
}

// R33: the history without a chat that T3 Code never made. A run keeps its entry with no chat
// in it. The chats no run started have an entry only while there is one of them.
function withoutChat(runs: ReadonlyArray<BoardRun>, threadId: ThreadId): ReadonlyArray<BoardRun> {
  if (!runs.some((entry) => entry.chats.some((chat) => chat.threadId === threadId))) return runs;
  return runs.flatMap((entry) => {
    const chats = entry.chats.filter((chat) => chat.threadId !== threadId);
    if (chats.length === entry.chats.length) return [entry];
    return chats.length === 0 && entry.group.id === BOARD_THREAD_GROUP.id
      ? []
      : [{ ...entry, chats }];
  });
}

/**
 * R32: the project a new Box of a Sub-canvas is put in: the one picked for the Sub-canvas, else
 * the one project its Boxes are in. Null when neither says, and for a Box of no Sub-canvas.
 */
export function subCanvasProject(
  board: Pick<Board, "subCanvases" | "boxes">,
  id: BoardSubCanvasId | null,
): ProjectId | null {
  if (id === null) return null;
  const own = board.subCanvases.find((candidate) => candidate.id === id)?.location;
  if (own !== undefined) return own;
  const ofBoxes = new Set<ProjectId>();
  for (const box of board.boxes) {
    if (box.subCanvasId === id && box.location !== null) ofBoxes.add(box.location);
  }
  const [only] = ofBoxes;
  return ofBoxes.size === 1 && only !== undefined ? only : null;
}

/**
 * R33: a Board stored before its history was kept holds, on each Box, the run that reached it
 * last (R30). This gives each of those runs its entry, with the chats the Boxes have, in the
 * order of the Boxes. Call it only for a Board that was stored with no history: one that has a
 * history keeps it as it is.
 */
export function withHistoryOfBoxes(board: Board): Board {
  let runs = board.runs;
  for (const box of board.boxes) {
    if (box.run !== undefined && box.threadId !== null) {
      runs = withChatKept(runs, box, box.threadId);
    }
  }
  return runs === board.runs ? board : { ...board, runs };
}

type RunOperation = Extract<
  BoardEditOperation,
  { type: "step.run" | "subCanvas.run" | "hook.fire" }
>;

/** What a run is of: one step, or a Sub-canvas. A run operation without its `runId`. */
export type BoardRunTarget =
  | Pick<Extract<RunOperation, { type: "step.run" }>, "type" | "id">
  | Pick<Extract<RunOperation, { type: "subCanvas.run" }>, "type" | "id">
  | Pick<Extract<RunOperation, { type: "hook.fire" }>, "type" | "id">;

// R20: a run of a step starts at it. A run of a Sub-canvas starts at its steps that no Line from
// another of its kind points to. R39: a Hook can stand outside the Sub-canvas it starts, so a
// Line from a Hook does not make its step one that something else starts, and a Hook is not
// where a run by hand starts: the owner's Run starts the steps, with or without their Hooks.
function startsOfRun(board: Board, run: BoardRunTarget): ReadonlyArray<BoardStepId> {
  if (run.type !== "subCanvas.run") return boardStep(board, run.id) === undefined ? [] : [run.id];
  const hooks = new Set(board.steps.filter(isBoardHook).map((hook) => hook.id));
  return [...board.boxes, ...board.steps]
    .filter(
      (step) =>
        step.subCanvasId === run.id &&
        !hooks.has(step.id) &&
        !board.lines.some((line) => line.to === step.id && !hooks.has(line.from)),
    )
    .map((step) => step.id);
}

/**
 * R26: the steps a run reaches, which are where it starts and every step a
 * Line leads to from there. Each of them starts afresh when the run is applied: a Box among them
 * that has a chat lets go of it and starts a new one.
 */
export function stepsRunReaches(
  board: Board,
  run: BoardRunTarget,
): ReadonlyArray<BoardBox | BoardStep> {
  const reached = reachedFrom(board, startsOfRun(board, run));
  return [...board.boxes, ...board.steps].filter((step) => reached.has(step.id));
}

// R30: a run is of the Sub-canvas that was run, or that the step that was run is part of. A run
// of a step that is part of none is of no Sub-canvas. R33: its entry in that Sub-canvas's history.
function entryOfRun(board: Board, run: RunOperation): BoardRun | undefined {
  const subCanvasId = run.type === "subCanvas.run" ? run.id : boardStep(board, run.id)?.subCanvasId;
  const subCanvas = board.subCanvases.find((candidate) => candidate.id === subCanvasId);
  return subCanvas === undefined
    ? undefined
    : {
        group: boardRunGroup({ runId: run.runId, subCanvasName: subCanvas.name, at: run.at }),
        subCanvasId: subCanvas.id,
        chats: [],
      };
}

/** One of the runs a start of a Hook makes: its thread group, and the Lines that are of it. */
export interface BoardHookRun {
  readonly group: ThreadGroup;
  /** The Sub-canvas the run is of, or null for the steps of no Sub-canvas. */
  readonly subCanvasId: BoardSubCanvasId | null;
  readonly lines: ReadonlyArray<BoardLine>;
}

/**
 * R36, R38: the runs one start of a Hook makes. A Hook can stand outside what it starts (R39),
 * and one Hook can start several Sub-canvases, so each Sub-canvas its Lines lead into has a run
 * of its own, named by that Sub-canvas as every run is (R30). The steps of no Sub-canvas it
 * starts have one run, named by the Hook. Empty when the step is not a Hook or has no Line.
 */
export function boardHookRuns(
  board: Board,
  run: { readonly id: BoardStepId; readonly runId: string; readonly at?: string | undefined },
): ReadonlyArray<BoardHookRun> {
  const hook = boardStep(board, run.id);
  if (!isBoardHook(hook)) return [];
  const linesOf = new Map<BoardSubCanvasId | null, Array<BoardLine>>();
  for (const line of board.lines) {
    if (line.from !== hook.id) continue;
    const to = boardStep(board, line.to);
    if (to === undefined) continue;
    const known = board.subCanvases.some((subCanvas) => subCanvas.id === to.subCanvasId);
    const subCanvasId = known ? to.subCanvasId : null;
    linesOf.set(subCanvasId, [...(linesOf.get(subCanvasId) ?? []), line]);
  }
  return [...linesOf].map(([subCanvasId, lines], index) => ({
    group: boardRunGroup({
      // The first run has the id any run of this `runId` has. The others put their number
      // first, where the length T3 Code allows an id cannot cut it off.
      runId: index === 0 ? run.runId : `${index + 1}-${run.runId}`,
      subCanvasName:
        board.subCanvases.find((subCanvas) => subCanvas.id === subCanvasId)?.name ?? hook.name,
      at: run.at,
    }),
    subCanvasId,
    lines,
  }));
}

// R26: a run starts new chats. A step it reaches keeps nothing of an earlier run: not the Box's
// chat or OUTPUT, not an answer, not what was on its way to it. R30: each Box is of this run now.
// R33, R34: the chat a Box lets go of, also one whose start is still asked for, stays in the
// history of the Box's Sub-canvas, so the Board goes on showing a chat that is still working.
function afresh(
  board: Board,
  reached: ReadonlySet<BoardStepId>,
  group: ThreadGroup | undefined,
): Board {
  let runs = board.runs;
  const boxes = kept(board.boxes, (box) => {
    const started =
      box.threadId !== null || box.startingThreadId !== undefined || box.output !== undefined;
    if (!reached.has(box.id) || (!started && sameValue(box.run, group))) return box;
    const chat = box.threadId ?? box.startingThreadId;
    if (chat !== undefined) runs = withChatKept(runs, box, chat);
    const { output: _output, startingThreadId: _startingThreadId, run: _run, ...rest } = box;
    return { ...rest, threadId: null, ...(group === undefined ? {} : { run: group }) };
  });
  const steps = kept(board.steps, (step) => (reached.has(step.id) ? unanswered(step) : step));
  const deliveries = board.deliveries.some((delivery) => reached.has(delivery.to))
    ? board.deliveries.filter((delivery) => !reached.has(delivery.to))
    : board.deliveries;
  return { ...board, boxes, steps, deliveries, runs };
}

function withoutDelivery(board: Board, id: BoardDeliveryId): Board {
  return { ...board, deliveries: board.deliveries.filter((delivery) => delivery.id !== id) };
}

// One part of a run: what it sends, the steps it reaches, and the thread group and history entry
// it has, if any. Every run is one part, but a Hook's, which is one for each Sub-canvas it starts.
interface RunPart {
  readonly sent: ReadonlyArray<BoardDelivery>;
  readonly from: ReadonlyArray<BoardStepId>;
  readonly group: ThreadGroup | undefined;
  readonly entry: BoardRun | undefined;
}

// What a run sends (R20). A Start has no work of its own, so it sends along its Lines at once.
// R36: so does a Hook, in one run for each Sub-canvas it starts.
function partsOfRun(board: Board, run: RunOperation): ReadonlyArray<RunPart> {
  const cause = `run:${run.runId}`;
  if (run.type !== "subCanvas.run" && isBoardHook(boardStep(board, run.id))) {
    return boardHookRuns(board, run).map(({ group, subCanvasId, lines }) => ({
      sent: along(lines, cause, "", null, group),
      from: lines.map((line) => line.to),
      group,
      entry: subCanvasId === null ? undefined : { group, subCanvasId, chats: [] },
    }));
  }
  const entry = entryOfRun(board, run);
  const group = entry?.group;
  const ofRun = group === undefined ? {} : { run: group };
  const from = startsOfRun(board, run);
  const sent = from.flatMap((id) => {
    const step = boardStep(board, id);
    return step !== undefined && !isBoardBox(step) && step.kind === "start"
      ? along(
          board.lines.filter((line) => line.from === id),
          cause,
          "",
          null,
          group,
        )
      : [{ id: BoardDeliveryId.make(`${cause}>${id}`), to: id, text: "", from: null, ...ofRun }];
  });
  return [{ sent, from, group, entry }];
}

// R20. A run that sends nothing, or whose deliveries are still on the Board, changes nothing, so
// the same run asked twice is one run.
// R33: a run of a Sub-canvas has its entry in that Sub-canvas's history from when it starts.
function run(board: Board, operation: RunOperation): Board {
  const parts = partsOfRun(board, operation);
  const sent = parts.flatMap((part) => part.sent);
  const onBoard = new Set(board.deliveries.map((delivery) => delivery.id));
  if (sent.every((delivery) => onBoard.has(delivery.id))) return board;
  let next = board;
  for (const part of parts) {
    const started = afresh(next, reachedFrom(next, part.from), part.group);
    const { entry } = part;
    next =
      entry === undefined || historyEntryIndex(started.runs, entry.group, entry.subCanvasId) !== -1
        ? started
        : { ...started, runs: [...started.runs, entry] };
  }
  return send(next, sent);
}

function addLine(board: Board, line: BoardLine, carry: boolean): Board {
  const from = boardStep(board, line.from);
  const to = boardStep(board, line.to);
  if (from === undefined || to === undefined || line.from === line.to) return board;
  // The design: no Line points to a Start, and two steps are joined once in each direction.
  // R39: nor to a Hook, which is started only by what it waits for.
  if (beginsFlow(to)) return board;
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
    ? send(joined, along([line], from.output.runId, from.output.text, from.id, from.run))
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
      // R27: removing a Sub-canvas removes everything in it. R5: the chats
      // of its Boxes are T3 threads and stay in T3 Code.
      const subCanvases = board.subCanvases.filter((subCanvas) => subCanvas.id !== operation.id);
      if (subCanvases.length === board.subCanvases.length) return board;
      // R33: its history goes with it.
      const runs = board.runs.some((entry) => entry.subCanvasId === operation.id)
        ? board.runs.filter((entry) => entry.subCanvasId !== operation.id)
        : board.runs;
      let next: Board = { ...board, subCanvases, runs };
      for (const step of [...board.boxes, ...board.steps]) {
        if (step.subCanvasId === operation.id) next = withoutStep(next, step.id) ?? next;
      }
      return next;
    }
    case "subCanvas.run":
      return run(board, operation);
    case "box.add": {
      // R9: an OUTPUT is only ever what a turn of the Box's chat produced, never what was sent in.
      // R30: and a Box is of a run only once a run reached it.
      const { output: _output, run: _run, ...added } = operation.box;
      // R32: as in the design, a Box added with no location takes the project of its Sub-canvas.
      const project = added.location ?? subCanvasProject(board, added.subCanvasId);
      const box = project === added.location ? added : { ...added, location: project };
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
        location: _location,
        model: _model,
        runtimeMode: _runtimeMode,
        ...place
      } = operation;
      const { type: _sameType, id: _sameId, ...patch } = operation;
      return updateBox(board, id, (box) => patched(box, boxContentIsSet(box) ? place : patch));
    }
    case "box.remove": {
      // Only the Box goes. Its chat is a T3 thread and is not the Board's to remove.
      const box = board.boxes.find((candidate) => candidate.id === operation.id);
      if (box === undefined) return board;
      const removed = withoutStep(board, operation.id) ?? board;
      // R33, R34: a start a run asked for makes its chat although the Box is gone, so the run's
      // entry has it. A start that T3 Code refuses takes it out again (`box.releaseStart`).
      if (box.run === undefined || !startIsAsked(box) || box.startingThreadId === undefined) {
        return removed;
      }
      const runs = withChatKept(removed.runs, box, box.startingThreadId);
      return runs === removed.runs ? removed : { ...removed, runs };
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
    case "box.releaseStart": {
      const released = updateBox(board, operation.id, (box) => {
        if (box.startingThreadId !== operation.threadId) return box;
        const { startingThreadId: _startingThreadId, ...rest } = box;
        return rest;
      });
      // R33: a start that made no chat is in no history, also when a run has since made the Box
      // let go of it.
      const runs = withoutChat(released.runs, operation.threadId);
      return runs === released.runs ? released : { ...released, runs };
    }
    case "box.setThread": {
      if (chatIsAnotherBox(board, operation.threadId, operation.id)) return board;
      const started = updateBox(board, operation.id, (box) => {
        const { startingThreadId, ...rest } = box;
        // Only the start the Box asked for makes its chat: a Box that a run started afresh
        // meanwhile no longer waits for that start.
        if (box.threadId !== null || startingThreadId !== operation.threadId) return box;
        return { ...rest, threadId: operation.threadId };
      });
      const box = started.boxes.find((candidate) => candidate.id === operation.id);
      // R33: a chat a run started is in that run's entry from the moment the Box has it.
      if (started === board || box === undefined || box.run === undefined) return started;
      return { ...started, runs: withChatKept(started.runs, box, operation.threadId) };
    }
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
          box.run,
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
          ? unasked(step)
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
            : step.kind === "hook" && step.location === null
              ? // R32: as a Box does, a Hook added with no location takes the project of its Sub-canvas.
                { ...step, location: subCanvasProject(board, step.subCanvasId) }
              : step;
      return { ...board, steps: [...board.steps, fresh] };
    }
    case "step.update": {
      if (!membershipIsKnown(board, operation.subCanvasId)) return board;
      const {
        type: _type,
        id,
        question,
        model,
        text,
        name,
        trigger,
        gateScript,
        location,
        paused,
        ...place
      } = operation;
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
        if (step.kind !== "hook") return patched(step, place);
        const changed = patched(step, {
          ...place,
          ...(name === undefined ? {} : { name }),
          ...(trigger === undefined ? {} : { trigger }),
          ...(gateScript == null ? {} : { gateScript }),
          ...(location === undefined ? {} : { location }),
          ...(paused === undefined ? {} : { paused }),
        });
        if (gateScript !== null || changed.gateScript === undefined) return changed;
        const { gateScript: _gateScript, ...withoutGate } = changed;
        return withoutGate;
      });
    }
    case "step.remove":
      return board.steps.some((step) => step.id === operation.id)
        ? (withoutStep(board, operation.id) ?? board)
        : board;
    case "step.run":
      return run(board, operation);
    case "hook.fire": {
      // R36: only a Hook is started this way, and a paused one starts nothing.
      const hook = boardStep(board, operation.id);
      return isBoardHook(hook) && !hook.paused ? run(board, operation) : board;
    }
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
          delivery.run,
        ),
      );
    }
    case "humanApproval.approve": {
      const delivery = board.deliveries.find((candidate) => candidate.id === operation.id);
      const step = delivery === undefined ? undefined : boardStep(board, delivery.to);
      if (delivery === undefined || step === undefined || isBoardBox(step)) return board;
      if (step.kind !== "humanApproval") return board;
      const approved = withoutDelivery(
        updateStep(board, step.id, (current) => ({ ...unasked(current), approved: true })),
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
          delivery.run,
        ),
      );
    }
    case "humanApproval.no": {
      const delivery = board.deliveries.find((candidate) => candidate.id === operation.id);
      const step = delivery === undefined ? undefined : boardStep(board, delivery.to);
      if (delivery === undefined || step === undefined || isBoardBox(step)) return board;
      if (step.kind !== "humanApproval") return board;
      // R28: No stops the flow here, so the OUTPUT goes along no Line.
      return withoutDelivery(
        updateStep(board, step.id, (current) => ({ ...unasked(current), no: true })),
        delivery.id,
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
 * R14: a Sub-canvas as a file: its Boxes, Checks, Human approvals, Starts, Hooks and the Lines
 * between them. No chat, OUTPUT, answer or location goes into it. Null when the Board has no such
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
      model: box.model,
      ...(box.runtimeMode === undefined ? {} : { runtimeMode: box.runtimeMode }),
    })),
    steps: steps.map((step) =>
      step.kind === "check"
        ? { kind: step.kind, ...place(step), question: step.question, model: step.model }
        : step.kind === "humanApproval"
          ? { kind: step.kind, ...place(step), text: step.text }
          : step.kind === "hook"
            ? {
                kind: step.kind,
                ...place(step),
                name: step.name,
                trigger: step.trigger,
                ...(step.gateScript === undefined ? {} : { gateScript: step.gateScript }),
                paused: step.paused,
              }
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
 * R14: the operations that put a Sub-canvas file on the Board as a new Sub-canvas at `at`. With a
 * `location` the Sub-canvas and its Boxes are there; with null they have none, and the project is
 * picked in the Sub-canvas's header (R32). Every id is made anew with `newId`, so the same file
 * can be imported many times, and nothing in the result has run.
 */
export function importSubCanvasOperations(
  file: BoardSubCanvasFile,
  options: {
    readonly subCanvasId: BoardSubCanvasId;
    readonly at: { readonly x: number; readonly y: number };
    readonly location: ProjectId | null;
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
        ...(location === null ? {} : { location }),
      },
    },
    ...file.boxes.map((box): BoardEditOperation => ({
      type: "box.add",
      box: {
        ...place(box),
        prompt: box.prompt,
        location,
        model: box.model,
        ...(box.runtimeMode === undefined ? {} : { runtimeMode: box.runtimeMode }),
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
            : step.kind === "hook"
              ? {
                  kind: step.kind,
                  ...place(step),
                  name: step.name,
                  trigger: step.trigger,
                  ...(step.gateScript === undefined ? {} : { gateScript: step.gateScript }),
                  location,
                  paused: step.paused,
                }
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
