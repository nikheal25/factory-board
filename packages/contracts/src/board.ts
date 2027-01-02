import * as Effect from "effect/Effect";

import * as Schema from "effect/Schema";

import {
  ProjectId,
  ProviderThreadId,
  RunId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import { OrchestrationV2ProviderTurnTokenUsage, ThreadGroup } from "./orchestrationV2.ts";
import { ProjectIconColor } from "./project.ts";
import { RuntimeMode } from "./providerPolicy.ts";
import { ThreadTokenUsageSnapshot } from "./providerRuntime.ts";
import {
  MAX_WEBHOOK_FILTERS,
  ScheduledTaskUpsertSchedule,
  ScheduledTaskUpsertWebhookFilter,
} from "./scheduledTask.ts";

// Wire types of the Factory Board (docs/factory-board/spec.md). The terms Board, Sub-canvas, Box,
// Trigger, Location and Model are the ones in spec.md section 2.

/** Identifies one Sub-canvas. The client that adds the Sub-canvas makes the id. */
export const BoardSubCanvasId = TrimmedNonEmptyString.pipe(Schema.brand("BoardSubCanvasId"));
export type BoardSubCanvasId = typeof BoardSubCanvasId.Type;

/**
 * Identifies one step: a Box, a Check, a Human approval, a Start or a Trigger. Whoever adds the
 * step makes the id. No two steps share one, whatever their kinds, so a Line can name either end.
 */
export const BoardStepId = TrimmedNonEmptyString.pipe(Schema.brand("BoardStepId"));
export type BoardStepId = typeof BoardStepId.Type;

/** Identifies one Box. A Box is a step, so this is a step id. */
export const BoardBoxId = BoardStepId;
export type BoardBoxId = BoardStepId;

/** Identifies one Line. Whoever draws the Line makes the id. */
export const BoardLineId = TrimmedNonEmptyString.pipe(Schema.brand("BoardLineId"));
export type BoardLineId = typeof BoardLineId.Type;

/**
 * Identifies one OUTPUT on its way to one step. It is made from what caused it (the turn and the
 * Line), so the same cause never makes a second delivery, and T3 Code is asked with ids made from
 * it, so asking again after a restart never sends a second message.
 */
export const BoardDeliveryId = TrimmedNonEmptyString.pipe(Schema.brand("BoardDeliveryId"));
export type BoardDeliveryId = typeof BoardDeliveryId.Type;

// A Board stored before a list existed has no such key. It is read as an empty list.
const listOf = <S extends Schema.Top>(item: S) =>
  Schema.Array(item).pipe(Schema.withDecodingDefault(Effect.succeed([])));

// Owner's words, section 11: a step dropped into a Sub-canvas is part of it. Null is a loose step.
const SubCanvasMembership = Schema.NullOr(BoardSubCanvasId).pipe(
  Schema.withDecodingDefault(Effect.succeed(null)),
);

/**
 * R16: a Sub-canvas can be given a colour. The colours are the ones T3 Code already offers for a
 * project icon (R1), so the Board adds no palette of its own.
 */
export const BoardSubCanvasColour = ProjectIconColor;
export type BoardSubCanvasColour = typeof BoardSubCanvasColour.Type;

/**
 * R3: a named area of the Board that gets a few things done. `x`, `y`, `width` and `height` are in
 * Board coordinates, which do not change when the Board is panned or zoomed. R32: `location` is
 * the T3 Code project chosen in its header, as the design's Sub-canvas has a location of its own.
 * A Sub-canvas stored before one was chosen has none, and is where its Boxes are.
 */
export const BoardSubCanvas = Schema.Struct({
  id: BoardSubCanvasId,
  name: Schema.String,
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
  colour: Schema.NullOr(BoardSubCanvasColour),
  location: Schema.optionalKey(ProjectId),
});
export type BoardSubCanvas = typeof BoardSubCanvas.Type;

/**
 * R4: one agent session. `location` is the T3 Code project the chat runs in. `threadId` is the
 * Box's chat: null until the Box is started or a chat is dropped on the Board, then that thread
 * until a run starts the Box afresh. `startingThreadId` is the thread a start asked T3 Code for,
 * kept until that start is known to have made the chat or not, so it never makes a second chat.
 */
export const BoardBox = Schema.Struct({
  id: BoardBoxId,
  x: Schema.Finite,
  y: Schema.Finite,
  prompt: Schema.String,
  location: Schema.NullOr(ProjectId),
  model: Schema.NullOr(ModelSelection),
  // R7: the access the chat starts with, as T3 Code's composer chooses it. Absent: the location's default.
  runtimeMode: Schema.optionalKey(RuntimeMode),
  threadId: Schema.NullOr(ThreadId),
  startingThreadId: Schema.optionalKey(ThreadId),
  subCanvasId: SubCanvasMembership,
  // R9: the final response of the chat's latest finished turn, and the turn it is of.
  output: Schema.optionalKey(Schema.Struct({ runId: RunId, text: Schema.String })),
  // R30: the run that reached the Box last, as the T3 Code thread group that run's chats are in.
  run: Schema.optionalKey(ThreadGroup),
});
export type BoardBox = typeof BoardBox.Type;

/** The answer of a Check's LLM call. `failed`: the call failed or did not say yes or no. */
export const BoardCheckAnswer = Schema.Literals(["yes", "no", "failed"]);
export type BoardCheckAnswer = typeof BoardCheckAnswer.Type;

/**
 * R11: the yes/no decision step. `model` is the model its one LLM call uses, chosen the way T3
 * Code chooses models. `last` is the answer of its latest call and the reason that call gave.
 */
export const BoardCheck = Schema.Struct({
  kind: Schema.Literal("check"),
  id: BoardStepId,
  x: Schema.Finite,
  y: Schema.Finite,
  subCanvasId: SubCanvasMembership,
  question: Schema.String,
  model: Schema.NullOr(ModelSelection),
  last: Schema.optionalKey(Schema.Struct({ answer: BoardCheckAnswer, reason: Schema.String })),
});
export type BoardCheck = typeof BoardCheck.Type;

/**
 * R12: the step where the owner is required. `text` is what he is asked. `approved` and `no` say
 * how he answered the OUTPUT that reached it last; it waits while a delivery to it is on the Board.
 */
export const BoardHumanApproval = Schema.Struct({
  kind: Schema.Literal("humanApproval"),
  id: BoardStepId,
  x: Schema.Finite,
  y: Schema.Finite,
  subCanvasId: SubCanvasMembership,
  text: Schema.String,
  approved: Schema.Boolean,
  no: Schema.optionalKey(Schema.Boolean),
});
export type BoardHumanApproval = typeof BoardHumanApproval.Type;

/**
 * Owner's words, section 11: the design's start node. Running it sends an empty OUTPUT along its
 * Lines, so the steps they point to start. No Line points to a Start.
 */
export const BoardStart = Schema.Struct({
  kind: Schema.Literal("start"),
  id: BoardStepId,
  x: Schema.Finite,
  y: Schema.Finite,
  subCanvasId: SubCanvasMembership,
});
export type BoardStart = typeof BoardStart.Type;

// R1: the schedules of T3 Code's own scheduled task, in the order ./scheduledTask.ts lists them.
const [IntervalSchedule, FixedTimeSchedule, OnceSchedule, WebhookSchedule] =
  ScheduledTaskUpsertSchedule.members;

/** R46: the types of Trigger. T3 Code watches for all but `custom`, which a person writes (R47). */
export const BoardTriggerType = Schema.Literals(["webhook", "schedule", "workflow", "custom"]);
export type BoardTriggerType = typeof BoardTriggerType.Type;

const [WebhookType, ScheduleType, WorkflowType, CustomType] = BoardTriggerType.members;

/**
 * What a `workflow` Trigger waits for: T3 Code's `pullRequests.opened` or `issues.opened`
 * (apps/server/src/workflows/triggers.ts).
 */
export const BoardTriggerWorkflowEvent = Schema.Literals(["pullRequests", "issues"]);
export type BoardTriggerWorkflowEvent = typeof BoardTriggerWorkflowEvent.Type;

const [PullRequestsOpened, IssuesOpened] = BoardTriggerWorkflowEvent.members;

/**
 * R36, R46: what a Trigger waits for, by its type. It is replaced whole: a field that is left out
 * is not set, also one that a save of T3 Code's own scheduled task would keep (`filters`).
 */
export const BoardTriggerOn = Schema.Union([
  // Without `signature`: its secret would be stored on the Board.
  Schema.Struct({
    type: WebhookType,
    maxDeliveryAgeMinutes: WebhookSchedule.fields.maxDeliveryAgeMinutes,
    dedupe: WebhookSchedule.fields.dedupe,
    filters: Schema.optional(
      Schema.Array(ScheduledTaskUpsertWebhookFilter)
        .check(Schema.isMaxLength(MAX_WEBHOOK_FILTERS))
        .annotate({ description: "All must match. Omitted: every request starts the steps." }),
    ),
  }),
  Schema.Struct({
    type: ScheduleType,
    schedule: Schema.Union([IntervalSchedule, FixedTimeSchedule, OnceSchedule]),
    gateScript: Schema.optionalKey(TrimmedNonEmptyString),
  }),
  Schema.Struct({
    type: WorkflowType,
    event: PullRequestsOpened,
    query: Schema.optionalKey(TrimmedNonEmptyString),
  }),
  // T3 Code filters issues by label, and not pull requests: labels sent for those are not kept.
  Schema.Struct({
    type: WorkflowType,
    event: IssuesOpened,
    labels: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
    query: Schema.optionalKey(TrimmedNonEmptyString),
  }),
  Schema.Struct({ type: CustomType }),
]);
export type BoardTriggerOn = typeof BoardTriggerOn.Type;

/**
 * R39: the step that starts what its Lines lead to by itself. No Line points to it. T3 Code watches
 * for what it waits for only once it has a `location`, its T3 Code project. A paused Trigger starts
 * nothing by itself.
 */
export const BoardTrigger = Schema.Struct({
  kind: Schema.Literal("trigger"),
  id: BoardStepId,
  x: Schema.Finite,
  y: Schema.Finite,
  subCanvasId: SubCanvasMembership,
  name: TrimmedNonEmptyString,
  on: BoardTriggerOn,
  location: Schema.NullOr(ProjectId),
  paused: Schema.Boolean,
});
export type BoardTrigger = typeof BoardTrigger.Type;

/** A step that is not a Box: it has no chat. */
export const BoardStep = Schema.Union([BoardCheck, BoardHumanApproval, BoardStart, BoardTrigger]);
export type BoardStep = typeof BoardStep.Type;

/**
 * R10: a connection from one step to another. `branch` is set on a Line that leaves a Check, and
 * only there: the answer of the Check that this Line carries the OUTPUT for.
 */
export const BoardLine = Schema.Struct({
  id: BoardLineId,
  from: BoardStepId,
  to: BoardStepId,
  branch: Schema.optionalKey(Schema.Literals(["yes", "no"])),
});
export type BoardLine = typeof BoardLine.Type;

/**
 * One OUTPUT on its way to the step `to`. It stays on the Board until that step has taken it, so
 * a server restart loses none. `from` is the Box whose OUTPUT it is; null when a run started it.
 * `workflowRunId` is set once a Human approval has asked the owner, with the T3 workflow run that
 * asks. `failed` says why T3 Code could not take it; a failed delivery is not sent again.
 */
export const BoardDelivery = Schema.Struct({
  id: BoardDeliveryId,
  to: BoardStepId,
  text: Schema.String,
  from: Schema.NullOr(BoardStepId),
  // R30: the run this OUTPUT is of, so the chat it starts is in that run's group.
  run: Schema.optionalKey(ThreadGroup),
  workflowRunId: Schema.optionalKey(Schema.String),
  failed: Schema.optionalKey(Schema.String),
});
export type BoardDelivery = typeof BoardDelivery.Type;

/**
 * R33: one entry of a Sub-canvas's history: the T3 Code thread group of one run (R30), or the
 * Board's own group for chats no run started that a run made their Box let go of, with its chats
 * and the Box each was the chat of. T3 Code keeps no Sub-canvas with a group, and no group while
 * its Thread groups setting is off, so the Board keeps this itself.
 */
export const BoardRun = Schema.Struct({
  group: ThreadGroup,
  subCanvasId: BoardSubCanvasId,
  chats: Schema.Array(Schema.Struct({ boxId: BoardBoxId, threadId: ThreadId })),
});
export type BoardRun = typeof BoardRun.Type;

/**
 * R2: the one Board. Later entries of each list are drawn over earlier ones. `revision` counts the
 * batches of operations that have changed the Board, so a client can tell which of its own changes
 * the Board it was sent already holds.
 */
export const Board = Schema.Struct({
  revision: Schema.Finite,
  subCanvases: Schema.Array(BoardSubCanvas),
  boxes: Schema.Array(BoardBox),
  steps: listOf(BoardStep),
  lines: listOf(BoardLine),
  deliveries: listOf(BoardDelivery),
  // R33: the history of every Sub-canvas, oldest entry first.
  runs: listOf(BoardRun),
});
export type Board = typeof Board.Type;

/**
 * One change to the Board that a client or an agent may ask for. An absent key in an update
 * leaves that property as it is.
 */
export const BoardEditOperation = Schema.Union([
  Schema.Struct({ type: Schema.Literal("subCanvas.add"), subCanvas: BoardSubCanvas }),
  Schema.Struct({
    type: Schema.Literal("subCanvas.update"),
    id: BoardSubCanvasId,
    name: Schema.optionalKey(Schema.String),
    x: Schema.optionalKey(Schema.Finite),
    y: Schema.optionalKey(Schema.Finite),
    width: Schema.optionalKey(Schema.Finite),
    height: Schema.optionalKey(Schema.Finite),
    colour: Schema.optionalKey(Schema.NullOr(BoardSubCanvasColour)),
    // R32: the project picked in the header. It becomes the location of every Box of the
    // Sub-canvas too, which is where each starts its next chat.
    location: Schema.optionalKey(ProjectId),
  }),
  Schema.Struct({ type: Schema.Literal("subCanvas.remove"), id: BoardSubCanvasId }),
  Schema.Struct({ type: Schema.Literal("box.add"), box: BoardBox }),
  Schema.Struct({
    type: Schema.Literal("box.update"),
    id: BoardBoxId,
    x: Schema.optionalKey(Schema.Finite),
    y: Schema.optionalKey(Schema.Finite),
    subCanvasId: Schema.optionalKey(Schema.NullOr(BoardSubCanvasId)),
    prompt: Schema.optionalKey(Schema.String),
    location: Schema.optionalKey(Schema.NullOr(ProjectId)),
    model: Schema.optionalKey(Schema.NullOr(ModelSelection)),
    runtimeMode: Schema.optionalKey(RuntimeMode),
  }),
  Schema.Struct({ type: Schema.Literal("box.remove"), id: BoardBoxId }),
  // Asks to start the Box as this thread, with what the chat will start with. It is accepted only
  // while the Box has no chat and no start asked for, and still holds that prompt, location and
  // model, so two clients ask for one chat between them.
  Schema.Struct({
    type: Schema.Literal("box.claimStart"),
    id: BoardBoxId,
    threadId: ThreadId,
    prompt: Schema.String,
    location: ProjectId,
    model: ModelSelection,
    // R26: the OUTPUT on its way to this Box that the start is for. Refused once a newer run dropped it.
    delivery: Schema.optionalKey(BoardDeliveryId),
  }),
  // Takes back a start that made no chat, so the Box can be edited and started afresh. The server
  // sets the Box's chat instead when T3 Code does have the thread.
  Schema.Struct({ type: Schema.Literal("box.releaseStart"), id: BoardBoxId, threadId: ThreadId }),
  // Gives a Box its chat: the thread its start asked for. Any other thread is refused.
  Schema.Struct({ type: Schema.Literal("box.setThread"), id: BoardBoxId, threadId: ThreadId }),
  Schema.Struct({ type: Schema.Literal("step.add"), step: BoardStep }),
  // A step takes the fields its own kind has and ignores the others. `on` is replaced whole.
  Schema.Struct({
    type: Schema.Literal("step.update"),
    id: BoardStepId,
    x: Schema.optionalKey(Schema.Finite),
    y: Schema.optionalKey(Schema.Finite),
    subCanvasId: Schema.optionalKey(Schema.NullOr(BoardSubCanvasId)),
    question: Schema.optionalKey(Schema.String),
    model: Schema.optionalKey(Schema.NullOr(ModelSelection)),
    text: Schema.optionalKey(Schema.String),
    name: Schema.optionalKey(TrimmedNonEmptyString),
    on: Schema.optionalKey(BoardTriggerOn),
    location: Schema.optionalKey(Schema.NullOr(ProjectId)),
    paused: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({ type: Schema.Literal("step.remove"), id: BoardStepId }),
  // `carry` is the server's: it sets it when the Line leaves a Box whose chat is not working, so
  // the OUTPUT the Box already has goes along the new Line at once.
  Schema.Struct({
    type: Schema.Literal("line.add"),
    line: BoardLine,
    carry: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({ type: Schema.Literal("line.remove"), id: BoardLineId }),
  // R20, R26: every step the run reaches starts afresh. `runId` is made by whoever asks.
  // `at` is the server's: when the run started, in the words the run is named with (R30).
  Schema.Struct({
    type: Schema.Literal("step.run"),
    id: BoardStepId,
    runId: TrimmedNonEmptyString,
    at: Schema.optionalKey(Schema.String),
  }),
  // R20: runs a Sub-canvas from each of its steps no Line points to. A Trigger's Line does not
  // count, so the run starts what the Trigger would.
  Schema.Struct({
    type: Schema.Literal("subCanvas.run"),
    id: BoardSubCanvasId,
    runId: TrimmedNonEmptyString,
    at: Schema.optionalKey(Schema.String),
  }),
  // R36: a paused Trigger sends nothing. R41: `body` is the event, which no subscriber is sent.
  Schema.Struct({
    type: Schema.Literal("trigger.fire"),
    id: BoardStepId,
    runId: TrimmedNonEmptyString,
    at: Schema.optionalKey(Schema.String),
    body: Schema.optionalKey(Schema.Json),
  }),
]);
export type BoardEditOperation = typeof BoardEditOperation.Type;

/**
 * One change the server makes as work flows along the Lines. Clients receive these and never
 * send them, so an OUTPUT or an answer on the Board is always one T3 Code produced.
 */
export const BoardFlowOperation = Schema.Union([
  // R9, R10: the Box's turn finished with this final response. It goes along every Line that
  // leaves the Box. A turn the Box already has the OUTPUT of changes nothing.
  Schema.Struct({
    type: Schema.Literal("box.setOutput"),
    id: BoardBoxId,
    runId: RunId,
    text: Schema.String,
  }),
  // The step took the delivery.
  Schema.Struct({ type: Schema.Literal("delivery.done"), id: BoardDeliveryId }),
  Schema.Struct({
    type: Schema.Literal("delivery.fail"),
    id: BoardDeliveryId,
    reason: Schema.String,
  }),
  // R12: the owner was asked, by this T3 workflow run.
  Schema.Struct({
    type: Schema.Literal("delivery.ask"),
    id: BoardDeliveryId,
    workflowRunId: Schema.String,
  }),
  // R11: the Check's LLM call answered. Yes or no sends the OUTPUT along the Line for it.
  Schema.Struct({
    type: Schema.Literal("check.settle"),
    id: BoardDeliveryId,
    answer: BoardCheckAnswer,
    reason: Schema.String,
  }),
  // R12: the owner approved. The OUTPUT goes along the step's Lines.
  Schema.Struct({ type: Schema.Literal("humanApproval.approve"), id: BoardDeliveryId }),
  // R28: the owner answered No. The OUTPUT stops at the step.
  Schema.Struct({ type: Schema.Literal("humanApproval.no"), id: BoardDeliveryId }),
]);
export type BoardFlowOperation = typeof BoardFlowOperation.Type;

/**
 * One change to the Board. The server applies operations in the order it accepts them and sends the
 * same operations to every subscriber, so a change costs its own size on the wire and not the size of
 * the Board.
 */
export const BoardOperation = Schema.Union([BoardEditOperation, BoardFlowOperation]);
export type BoardOperation = typeof BoardOperation.Type;

/** Subscribing to the Board takes nothing: an environment has one Board (R2). */
export const BoardSubscribeInput = Schema.Struct({});
export type BoardSubscribeInput = typeof BoardSubscribeInput.Type;

/** Asking for the Board's command line takes nothing. */
export const BoardCommandLineInput = Schema.Struct({});
export type BoardCommandLineInput = typeof BoardCommandLineInput.Type;

/**
 * R37: how a program a person writes reaches this Board from the server's machine. `apply` is the
 * command, word by word, the program first; the operations go after it as one more word, a JSON
 * list. `workflowsDir` is the folder T3 Code reads workflow files from.
 */
export const BoardCommandLine = Schema.Struct({
  apply: Schema.NonEmptyArray(Schema.String),
  workflowsDir: Schema.String,
});
export type BoardCommandLine = typeof BoardCommandLine.Type;

/**
 * What a subscriber receives: the whole Board once, then each accepted batch of operations with
 * the revision the Board has after it. A batch at or below the revision a client already holds is
 * already in its Board.
 */
export const BoardStreamItem = Schema.Union([
  Schema.Struct({ type: Schema.Literal("snapshot"), board: Board }),
  Schema.Struct({
    type: Schema.Literal("operations"),
    operations: Schema.Array(BoardOperation),
    revision: Schema.Finite,
  }),
]);
export type BoardStreamItem = typeof BoardStreamItem.Type;

/** Operations to apply to the Board, in order. Only the changes a client may ask for. */
export const BoardApplyInput = Schema.Struct({
  operations: Schema.Array(BoardEditOperation),
});
export type BoardApplyInput = typeof BoardApplyInput.Type;

/**
 * `applied[i]` says whether `operations[i]` changed the Board. It is false when the operation's
 * target is gone or already has the asked-for values, or when the Box was not in the state the
 * operation needs. `revision` is the Board's revision once the operations were applied.
 */
export const BoardApplyResult = Schema.Struct({
  applied: Schema.Array(Schema.Boolean),
  revision: Schema.Finite,
});
export type BoardApplyResult = typeof BoardApplyResult.Type;

/** R35: the chat whose usage is subscribed to. */
export const BoardChatUsageInput = Schema.Struct({ threadId: ThreadId });
export type BoardChatUsageInput = typeof BoardChatUsageInput.Type;

/**
 * R35: what T3 Code holds about the usage of one provider thread of a chat: the provider thread's
 * own `contextUsage` and `updatedAt`, and `tokenUsage`, the newest report of its turns. They are
 * T3 Code's values as they are, so a client reads them the way T3 Code's context meter does.
 */
export const BoardChatUsage = Schema.Struct({
  providerThreadId: ProviderThreadId,
  contextUsage: Schema.NullOr(ThreadTokenUsageSnapshot),
  updatedAt: Schema.DateTimeUtc,
  tokenUsage: Schema.NullOr(OrchestrationV2ProviderTurnTokenUsage),
});
export type BoardChatUsage = typeof BoardChatUsage.Type;

/**
 * R35: what a subscriber to a chat's usage receives: what T3 Code holds now, once, then one
 * provider thread's usage each time T3 Code reports a change of it. A snapshot replaces what the
 * client held, which is also what a reconnect sends first.
 */
export const BoardChatUsageStreamItem = Schema.Union([
  Schema.Struct({ type: Schema.Literal("snapshot"), usage: Schema.Array(BoardChatUsage) }),
  Schema.Struct({ type: Schema.Literal("usage"), usage: BoardChatUsage }),
]);
export type BoardChatUsageStreamItem = typeof BoardChatUsageStreamItem.Type;

/** R15: existing chats to bring onto the Board, each as a new Box at `x`, `y`. */
export const BoardAddChatsInput = Schema.Struct({
  chats: Schema.Array(
    Schema.Struct({
      boxId: BoardBoxId,
      threadId: ThreadId,
      x: Schema.Finite,
      y: Schema.Finite,
      subCanvasId: Schema.optionalKey(Schema.NullOr(BoardSubCanvasId)),
    }),
  ),
});
export type BoardAddChatsInput = typeof BoardAddChatsInput.Type;

/** The Boxes that were added. A chat that is already a Box adds none. */
export const BoardAddChatsResult = Schema.Struct({
  boxes: Schema.Array(BoardBox),
});
export type BoardAddChatsResult = typeof BoardAddChatsResult.Type;

/**
 * R14: a Sub-canvas as a file the owner can keep and share. It holds what is needed to recreate
 * the Sub-canvas and nothing of a run: no chat, no OUTPUT, no answer, no location (picked in its
 * header once imported) and not whether a Trigger is paused (an imported one is). Positions are
 * measured from the Sub-canvas's top left corner.
 */
export const BoardSubCanvasFile = Schema.Struct({
  factoryBoardSubCanvas: Schema.Literal(1),
  name: Schema.String,
  width: Schema.Finite,
  height: Schema.Finite,
  colour: Schema.NullOr(BoardSubCanvasColour),
  boxes: Schema.Array(
    Schema.Struct({
      id: BoardStepId,
      x: Schema.Finite,
      y: Schema.Finite,
      prompt: Schema.String,
      model: Schema.NullOr(ModelSelection),
      runtimeMode: Schema.optionalKey(RuntimeMode),
    }),
  ),
  steps: Schema.Array(
    Schema.Union([
      Schema.Struct({
        kind: Schema.Literal("check"),
        id: BoardStepId,
        x: Schema.Finite,
        y: Schema.Finite,
        question: Schema.String,
        model: Schema.NullOr(ModelSelection),
      }),
      Schema.Struct({
        kind: Schema.Literal("humanApproval"),
        id: BoardStepId,
        x: Schema.Finite,
        y: Schema.Finite,
        text: Schema.String,
      }),
      Schema.Struct({
        kind: Schema.Literal("start"),
        id: BoardStepId,
        x: Schema.Finite,
        y: Schema.Finite,
      }),
      Schema.Struct({
        kind: Schema.Literal("trigger"),
        id: BoardStepId,
        x: Schema.Finite,
        y: Schema.Finite,
        name: TrimmedNonEmptyString,
        on: BoardTriggerOn,
      }),
    ]),
  ),
  lines: Schema.Array(BoardLine),
});
export type BoardSubCanvasFile = typeof BoardSubCanvasFile.Type;

/** The Board's stored file could not be read, decoded or written. */
export class BoardStorageError extends Schema.TaggedError<BoardStorageError>()(
  "BoardStorageError",
  {
    operation: Schema.Literals(["read", "decode", "write"]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Could not ${this.operation} the Board.`;
  }
}

/** A chat that was dropped onto the Board could not be read. */
export class BoardChatReadError extends Schema.TaggedError<BoardChatReadError>()(
  "BoardChatReadError",
  {
    threadId: ThreadId,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return "Could not read the chat to add it to the Board.";
  }
}
