import { assert, describe, it } from "@effect/vitest";
import { ScheduledTaskId } from "@t3tools/contracts/baseSchemas";
import { BoardStepId, BoardStorageError } from "@t3tools/contracts/board";
import { boardTriggerTaskId } from "@t3tools/shared/board";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

import * as BoardTriggerRuns from "./BoardTriggerRuns.ts";

const newPr = BoardStepId.make("new-pr");
const nightly = BoardStepId.make("nightly");

const byWebhook = (key: string): BoardTriggerRuns.BoardTriggerTaskRun => ({
  key,
  slot: null,
  request: {
    method: "POST",
    path: "/api/hooks/new-pr",
    query: "",
    headers: { "x-github-event": "pull_request" },
    bodyText: '{"action":"opened"}',
  },
  byHand: false,
});
const bySchedule: BoardTriggerRuns.BoardTriggerTaskRun = {
  key: "scheduled",
  slot: DateTime.makeUnsafe("2027-01-02T12:00:00.000Z"),
  request: null,
  byHand: false,
};
const byOwner: BoardTriggerRuns.BoardTriggerTaskRun = {
  key: "run-now",
  slot: null,
  request: null,
  byHand: true,
};

interface Started {
  readonly triggerId: BoardStepId;
  readonly run: BoardTriggerRuns.BoardTriggerTaskRun;
}

// What the Board gives to `serve`, here with the starts as a list. The real Board is served in
// ./BoardTriggers.test.ts.
const makeBoard = () => {
  const started: Array<Started> = [];
  const start = (triggerId: BoardStepId, run: BoardTriggerRuns.BoardTriggerTaskRun) =>
    Effect.sync(() => {
      started.push({ triggerId, run });
    });
  return { started, start };
};

/** What T3 Code's scheduler does with a firing of a Trigger's task. */
const startOf = (triggerId: BoardStepId, run: BoardTriggerRuns.BoardTriggerTaskRun) =>
  Effect.flatMap(
    BoardTriggerRuns.BoardTriggerRuns,
    (runs) =>
      runs.start({ id: boardTriggerTaskId(triggerId) }, run) ??
      assert.fail(`the task of ${triggerId} is not a Trigger's`),
  );

describe("BoardTriggerRuns", () => {
  it.effect("R40: on a server without the Board no task is a Trigger's", () =>
    Effect.gen(function* () {
      const runs = yield* BoardTriggerRuns.BoardTriggerRuns;
      const board = makeBoard();
      yield* runs.serve(board.start);

      assert.isNull(runs.start({ id: boardTriggerTaskId(newPr) }, byWebhook("a")));
      assert.deepStrictEqual(board.started, []);
    }),
  );

  it.effect.each([
    "daily-digest",
    "board-trigger",
    "board-trigger:",
    "board-triggers:new-pr",
    "my-board-trigger:new-pr",
    "Board-Trigger:new-pr",
  ])("R1, R40: a task that is not a Trigger's is left to T3 Code: %j", (id) =>
    Effect.gen(function* () {
      const runs = yield* BoardTriggerRuns.BoardTriggerRuns;
      const board = makeBoard();
      yield* runs.serve(board.start);

      assert.isNull(runs.start({ id: ScheduledTaskId.make(id) }, byOwner));
      assert.deepStrictEqual(board.started, []);
    }).pipe(Effect.provide(BoardTriggerRuns.layer)),
  );

  it.effect.each([
    "new-pr",
    "New PR: main, \u2116 7",
    "board-trigger:new-pr",
    "../../new-pr",
    "a\n`${b}`'\"",
  ])("R40: a firing of a Trigger's task starts the Trigger the task is named after: %j", (id) =>
    Effect.gen(function* () {
      const runs = yield* BoardTriggerRuns.BoardTriggerRuns;
      const board = makeBoard();
      const triggerId = BoardStepId.make(id);
      yield* runs.serve(board.start);

      for (const run of [byWebhook("a"), bySchedule, byOwner]) yield* startOf(triggerId, run);

      assert.deepStrictEqual(
        board.started,
        [byWebhook("a"), bySchedule, byOwner].map((run) => ({ triggerId, run })),
      );
    }).pipe(Effect.provide(BoardTriggerRuns.layer)),
  );

  const reason = "The Trigger has no Line, so it started nothing.";
  const notStarted = new BoardTriggerRuns.BoardTriggerNotStartedError({ reason });
  const notStored = new BoardStorageError({ operation: "write", cause: "the disk is full" });
  it.effect.each([
    { why: "the Trigger starts nothing", error: notStarted, message: reason },
    { why: "the Board cannot be stored", error: notStored, message: notStored.message },
  ])(
    "R36: when $why, T3 Code is told the reason, also by a firing that waited, and the next firing is not held back",
    ({ error, message }) =>
      Effect.gen(function* () {
        const runs = yield* BoardTriggerRuns.BoardTriggerRuns;
        const board = makeBoard();
        const waited = yield* Effect.forkChild(Effect.flip(startOf(newPr, byWebhook("a"))), {
          startImmediately: true,
        });
        yield* runs.serve((triggerId, run) =>
          triggerId === newPr ? Effect.fail(error) : board.start(triggerId, run),
        );

        const refused = [yield* Fiber.join(waited), yield* Effect.flip(startOf(newPr, byOwner))];
        yield* startOf(nightly, bySchedule);

        assert.deepStrictEqual(
          refused.map((one) => one.message),
          [message, message],
        );
        assert.deepStrictEqual(board.started, [{ triggerId: nightly, run: bySchedule }]);
      }).pipe(Effect.provide(BoardTriggerRuns.layer)),
  );
});
