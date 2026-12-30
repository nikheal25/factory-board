import * as Schema from "effect/Schema";

import { ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import { ProjectIconColor } from "./project.ts";

// Wire types of the Factory Board (docs/factory-board/spec.md). The terms Board, Sub-canvas, Box,
// Location, Skill and Model are the ones in spec.md section 2.

/** Identifies one Sub-canvas. The client that adds the Sub-canvas makes the id. */
export const BoardSubCanvasId = TrimmedNonEmptyString.pipe(Schema.brand("BoardSubCanvasId"));
export type BoardSubCanvasId = typeof BoardSubCanvasId.Type;

/** Identifies one Box. The client that adds the Box makes the id. */
export const BoardBoxId = TrimmedNonEmptyString.pipe(Schema.brand("BoardBoxId"));
export type BoardBoxId = typeof BoardBoxId.Type;

/**
 * R16: a Sub-canvas can be given a colour. The colours are the ones T3 Code already offers for a
 * project icon (R1), so the Board adds no palette of its own.
 */
export const BoardSubCanvasColour = ProjectIconColor;
export type BoardSubCanvasColour = typeof BoardSubCanvasColour.Type;

/**
 * R3: a named area of the Board that gets a few things done. `x`, `y`, `width` and `height` are in
 * Board coordinates, which do not change when the Board is panned or zoomed.
 */
export const BoardSubCanvas = Schema.Struct({
  id: BoardSubCanvasId,
  name: Schema.String,
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
  colour: Schema.NullOr(BoardSubCanvasColour),
});
export type BoardSubCanvas = typeof BoardSubCanvas.Type;

/**
 * R4: one agent session. `location` is the T3 Code project the chat runs in. `threadId` is the
 * Box's chat: null until the Box is started or a chat is dropped on the Board, then that thread for
 * good. `startingThreadId` is the thread a start asked T3 Code for, kept until that start is known
 * to have made the chat or not, so a start that is asked again never makes a second chat.
 */
export const BoardBox = Schema.Struct({
  id: BoardBoxId,
  x: Schema.Finite,
  y: Schema.Finite,
  prompt: Schema.String,
  skill: Schema.NullOr(TrimmedNonEmptyString),
  location: Schema.NullOr(ProjectId),
  model: Schema.NullOr(ModelSelection),
  threadId: Schema.NullOr(ThreadId),
  startingThreadId: Schema.optionalKey(ThreadId),
});
export type BoardBox = typeof BoardBox.Type;

/**
 * R2: the one Board. Later entries of each list are drawn over earlier ones. `revision` counts the
 * batches of operations that have changed the Board, so a client can tell which of its own changes
 * the Board it was sent already holds.
 */
export const Board = Schema.Struct({
  revision: Schema.Finite,
  subCanvases: Schema.Array(BoardSubCanvas),
  boxes: Schema.Array(BoardBox),
});
export type Board = typeof Board.Type;

/**
 * One change to the Board. The server applies operations in the order it accepts them and sends the
 * same operations to every subscriber, so a change costs its own size on the wire and not the size of
 * the Board. An absent key in an update leaves that property as it is.
 */
export const BoardOperation = Schema.Union([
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
  }),
  Schema.Struct({ type: Schema.Literal("subCanvas.remove"), id: BoardSubCanvasId }),
  Schema.Struct({ type: Schema.Literal("box.add"), box: BoardBox }),
  Schema.Struct({
    type: Schema.Literal("box.update"),
    id: BoardBoxId,
    x: Schema.optionalKey(Schema.Finite),
    y: Schema.optionalKey(Schema.Finite),
    prompt: Schema.optionalKey(Schema.String),
    skill: Schema.optionalKey(Schema.NullOr(TrimmedNonEmptyString)),
    location: Schema.optionalKey(Schema.NullOr(ProjectId)),
    model: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  }),
  Schema.Struct({ type: Schema.Literal("box.remove"), id: BoardBoxId }),
  // Asks to start the Box as this thread, with what the chat will start with. It is accepted only
  // while the Box has no chat and no start asked for, and still holds exactly that, so two clients
  // ask for one chat between them and the chat starts with what the Box shows.
  Schema.Struct({
    type: Schema.Literal("box.claimStart"),
    id: BoardBoxId,
    threadId: ThreadId,
    prompt: Schema.String,
    skill: Schema.NullOr(TrimmedNonEmptyString),
    location: ProjectId,
    model: ModelSelection,
  }),
  // Takes back a start that made no chat, so the Box can be edited and started afresh. The server
  // sets the Box's chat instead when T3 Code does have the thread.
  Schema.Struct({ type: Schema.Literal("box.releaseStart"), id: BoardBoxId, threadId: ThreadId }),
  // Gives a Box that has no chat its chat, unless a start asked for another thread.
  Schema.Struct({ type: Schema.Literal("box.setThread"), id: BoardBoxId, threadId: ThreadId }),
]);
export type BoardOperation = typeof BoardOperation.Type;

/** Subscribing to the Board takes nothing: an environment has one Board (R2). */
export const BoardSubscribeInput = Schema.Struct({});
export type BoardSubscribeInput = typeof BoardSubscribeInput.Type;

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

/** Operations to apply to the Board, in order. */
export const BoardApplyInput = Schema.Struct({
  operations: Schema.Array(BoardOperation),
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

/** R15: existing chats to bring onto the Board, each as a new Box at `x`, `y`. */
export const BoardAddChatsInput = Schema.Struct({
  chats: Schema.Array(
    Schema.Struct({
      boxId: BoardBoxId,
      threadId: ThreadId,
      x: Schema.Finite,
      y: Schema.Finite,
    }),
  ),
});
export type BoardAddChatsInput = typeof BoardAddChatsInput.Type;

/** The Boxes that were added. A chat that is already a Box adds none. */
export const BoardAddChatsResult = Schema.Struct({
  boxes: Schema.Array(BoardBox),
});
export type BoardAddChatsResult = typeof BoardAddChatsResult.Type;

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
