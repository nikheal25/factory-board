import {
  EnvironmentId,
  ProjectId,
  ProviderThreadId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import {
  BoardBoxId,
  type BoardStep,
  BoardStepId,
  BoardSubCanvasId,
} from "@t3tools/contracts/board";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import {
  applyBoardOperations,
  BOARD_THREAD_GROUP,
  boxStartIds,
  EMPTY_BOARD,
} from "@t3tools/shared/board";

import { stepArea, subCanvasUnder } from "./boardCanvas.logic.ts";

import {
  boardGroupChange,
  boxCanStart,
  boxChatUsage,
  boxFinishedRunMs,
  boxLiveChatUsage,
  boxDraftGroup,
  boxDraftHoldsWriting,
  boxDraftOperations,
  boxDraftRefusal,
  editBoxRequest,
  boxStartSettlement,
  isBoxDraftGroup,
  NO_BOX_CHAT_USAGE,
  reduceBoxChatUsage,
  replacedBoxDraftGroups,
} from "./boardBox.logic.ts";

const ready = {
  prompt: "analyse the code\nand create understanding.md",
  location: ProjectId.make("project-1"),
  model: { instanceId: ProviderInstanceId.make("claude"), model: "haiku" },
  threadId: null,
};

describe("writing a Box in the new-chat view", () => {
  const environmentId = EnvironmentId.make("environment-1");
  const id = BoardBoxId.make("box-1");
  const add = { mode: "add", environmentId, id, x: 40, y: 80, subCanvasId: null } as const;
  const contents = { prompt: ready.prompt, location: ready.location, model: ready.model };
  const saved = { id, x: 0, y: 0, subCanvasId: null, ...contents, threadId: null };
  const edit = editBoxRequest(environmentId, saved);
  const shown = { subCanvases: [], boxes: [saved], steps: [] };
  const empty = { subCanvases: [], boxes: [], steps: [] };

  it("R18: the draft of a Box is told apart from a chat's by its thread group", () => {
    expect(isBoxDraftGroup(boxDraftGroup("one"))).toBe(true);
    expect(isBoxDraftGroup(BOARD_THREAD_GROUP)).toBe(false);
    expect(isBoxDraftGroup(undefined)).toBe(false);
  });

  it("R18: two new Boxes being written each keep their own place", () => {
    const other = { ...add, id: BoardBoxId.make("box-2"), x: 900 };
    const held = { [boxDraftGroup("one").id]: add };

    expect(boxDraftGroup("two").id).not.toBe(boxDraftGroup("one").id);
    expect(replacedBoxDraftGroups(held, other)).toEqual([]);
  });

  it("R18: a Box opened to edit again takes the place of its earlier draft only", () => {
    const other = { ...edit, id: BoardBoxId.make("box-2") };
    const elsewhere = { ...edit, environmentId: EnvironmentId.make("environment-2") };
    const held = {
      [boxDraftGroup("one").id]: add,
      [boxDraftGroup("two").id]: edit,
      [boxDraftGroup("three").id]: other,
      [boxDraftGroup("four").id]: elsewhere,
    };

    expect(replacedBoxDraftGroups(held, edit)).toEqual([boxDraftGroup("two").id]);
  });

  it("R4: a new Box is added where it was asked for, with what the view held", () => {
    expect(boxDraftOperations(add, contents, empty)).toEqual([
      {
        type: "box.add",
        box: { id, x: 40, y: 80, subCanvasId: null, ...contents, threadId: null },
      },
    ]);
  });

  describe("R18, R24: a Box written outside every Sub-canvas whose place was taken meanwhile", () => {
    const addedTo = (board: Parameters<typeof boxDraftOperations>[2]) => {
      const [operation, ...more] = boxDraftOperations(add, contents, board);
      if (operation?.type !== "box.add" || more.length > 0) throw new Error("No Box was added");
      return operation.box;
    };
    const other = { ...saved, id: BoardBoxId.make("other"), x: add.x, y: add.y };
    const trigger: BoardStep = {
      kind: "trigger",
      id: BoardStepId.make("nightly"),
      x: add.x,
      y: add.y,
      subCanvasId: null,
      name: "Nightly",
      on: { type: "custom" },
      location: null,
      paused: false,
    };
    const drawnOver = {
      id: BoardSubCanvasId.make("drawn-over"),
      name: "CI",
      x: 0,
      y: 0,
      width: 720,
      height: 440,
      colour: null,
    };

    it("R18: it goes to the nearest clear place when another Box is there", () => {
      // The Box there is 176 high and keeps 14 clear, so four of the design's steps of 48 above it.
      expect(addedTo({ ...empty, boxes: [other] })).toMatchObject({ x: 40, y: 80 - 4 * 48 });
    });

    it("R18: it goes to the nearest clear place when a Trigger is there", () => {
      // A Trigger is 62 high, so two steps of 48 below it are enough.
      expect(addedTo({ ...empty, steps: [trigger] })).toMatchObject({ x: 40, y: 80 + 2 * 48 });
    });

    it("R18, R24: it goes wholly outside a Sub-canvas drawn over its place, and is not part of it", () => {
      const box = addedTo({ ...empty, subCanvases: [drawnOver] });

      expect(box.subCanvasId).toBeNull();
      expect(subCanvasUnder([drawnOver], stepArea(box))).toBeNull();
      // 176 high and 16 clear of the Sub-canvas's top edge, or further.
      expect(box.y).toBeLessThanOrEqual(-176 - 16);
    });

    it("R4: it keeps the place it was asked for when what was added meanwhile is not there", () => {
      const elsewhere = { ...other, x: add.x + 314 };

      expect(addedTo({ ...empty, boxes: [elsewhere] })).toMatchObject({ x: 40, y: 80 });
    });

    it("R4: it keeps the place it was asked for when the Board is not loaded", () => {
      expect(addedTo(null)).toMatchObject({ x: 40, y: 80, subCanvasId: null });
    });
  });

  it("R4: a Box written for a Sub-canvas that is gone is refused by the Board, and nothing is added", () => {
    const request = { ...add, subCanvasId: BoardSubCanvasId.make("gone") };

    const result = applyBoardOperations(
      EMPTY_BOARD,
      boxDraftOperations(request, contents, EMPTY_BOARD),
    );

    expect(result.applied).toEqual([false]);
    expect(result.board).toBe(EMPTY_BOARD);
  });

  it("R18: two Boxes written for one Sub-canvas at once are not saved on top of each other", () => {
    const subCanvasId = BoardSubCanvasId.make("sub-1");
    const subCanvas = {
      id: subCanvasId,
      name: "CI",
      x: 0,
      y: 0,
      width: 720,
      height: 300,
      colour: null,
    };
    const first = { ...add, subCanvasId };
    const second = { ...add, id: BoardBoxId.make("box-2"), subCanvasId };
    const board = { subCanvases: [subCanvas], boxes: [], steps: [] };

    const [added] = boxDraftOperations(first, contents, board);
    if (added?.type !== "box.add") throw new Error("the first Box was not added");
    const after = boxDraftOperations(second, contents, { ...board, boxes: [added.box] });

    expect(added.box).toMatchObject({ x: 20, y: 58, subCanvasId });
    // Both were asked for at the same place; the second goes beside the first.
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ box: { x: 356, y: 58, subCanvasId } });
  });

  it("R4: a Box that is edited is sent only what the owner changed since he opened it", () => {
    expect(boxDraftOperations(edit, { ...contents, prompt: "write the tests" }, shown)).toEqual([
      { type: "box.update", id, prompt: "write the tests" },
    ]);
    expect(boxDraftOperations(edit, { ...contents, model: { ...ready.model } }, shown)).toEqual([]);
  });

  it("R4: what another client changed while a Box was edited is kept", () => {
    const meanwhile = { ...shown, boxes: [{ ...saved, prompt: "changed by an agent" }] };
    const haiku = { ...ready.model, model: "sonnet" };

    expect(boxDraftOperations(edit, { ...contents, model: haiku }, meanwhile)).toEqual([
      { type: "box.update", id, model: haiku },
    ]);
  });

  it("R7: the access chosen in the view is saved with the Box, and sent again only when it changed", () => {
    const supervised = { ...contents, runtimeMode: "approval-required" } as const;
    const editSupervised = editBoxRequest(environmentId, { ...saved, ...supervised });

    expect(boxDraftOperations(add, supervised, empty)).toEqual([
      {
        type: "box.add",
        box: { id, x: 40, y: 80, subCanvasId: null, ...supervised, threadId: null },
      },
    ]);
    expect(boxDraftOperations(edit, supervised, shown)).toEqual([
      { type: "box.update", id, runtimeMode: "approval-required" },
    ]);
    expect(boxDraftOperations(editSupervised, supervised, shown)).toEqual([]);
    // No access chosen in the view: the Box keeps the one it has.
    expect(boxDraftOperations(editSupervised, contents, shown)).toEqual([]);
  });

  it("R4: a Box the Board no longer shows is still sent, so the Board can refuse it", () => {
    expect(boxDraftOperations(edit, contents, empty)).toEqual([
      { type: "box.update", id, ...contents },
    ]);
  });

  it("closing the panel asks first only when something the owner wrote would be dropped", () => {
    expect(boxDraftHoldsWriting(add, "", false)).toBe(false);
    expect(boxDraftHoldsWriting(add, "half a prompt", true)).toBe(true);
    // A Box that is edited starts with its own prompt in the view, which he did not write now.
    expect(boxDraftHoldsWriting(edit, ready.prompt, true)).toBe(false);
    expect(boxDraftHoldsWriting(edit, "another prompt", true)).toBe(true);
  });

  it("R4, R7: a Box is not saved with an attachment, or as if it would start in a worktree", () => {
    const ok = { request: add, environmentId, textOnly: true, startsInProjectFolder: true };

    expect(boxDraftRefusal(ok)).toBeNull();
    expect(boxDraftRefusal({ ...ok, request: undefined })).toBe("gone");
    expect(boxDraftRefusal({ ...ok, environmentId: EnvironmentId.make("other") })).toBe(
      "elsewhere",
    );
    expect(boxDraftRefusal({ ...ok, textOnly: false })).toBe("attached");
    expect(boxDraftRefusal({ ...ok, startsInProjectFolder: false })).toBe("worktree");
  });
});

describe("starting a Box", () => {
  it("R7: a Box can start once it has a message, a location and a model", () => {
    expect(boxCanStart(ready)).toBe(true);
    expect(boxCanStart({ ...ready, location: null })).toBe(false);
    expect(boxCanStart({ ...ready, model: null })).toBe(false);
    expect(boxCanStart({ ...ready, prompt: "   " })).toBe(false);
  });

  it("R4: a Box that has its chat does not start a second one", () => {
    expect(boxCanStart({ ...ready, threadId: ThreadId.make("thread-1") })).toBe(false);
  });

  it("R4: starting a Box again asks T3 Code for the same chat, never a second one", () => {
    const threadId = ThreadId.make("thread-1");

    expect(boxStartIds(threadId)).toEqual(boxStartIds(threadId));
    expect(boxStartIds(threadId).commandId).not.toBe(
      boxStartIds(ThreadId.make("thread-2")).commandId,
    );
  });

  it("R4: the Board is told a start made the chat, was refused, or is still unanswered", () => {
    const box = { id: BoardBoxId.make("build") };
    const threadId = ThreadId.make("thread-1");

    expect(boxStartSettlement(box, threadId, "started")).toEqual([
      { type: "box.setThread", id: box.id, threadId },
    ]);
    expect(boxStartSettlement(box, threadId, "refused")).toEqual([
      { type: "box.releaseStart", id: box.id, threadId },
    ]);
    expect(boxStartSettlement(box, threadId, "unknown")).toEqual([]);
  });
});

describe("a Box's numbers", () => {
  const updatedAt = DateTime.makeUnsafe("2026-12-30T10:00:00.000Z");
  const providerThread = (id: string, usedTokens: number | null) => ({
    id: ProviderThreadId.make(id),
    updatedAt,
    contextUsage:
      usedTokens === null
        ? null
        : {
            usedTokens,
            maxTokens: 200_000,
            toolUses: 7,
            durationMs: 42_000,
            cost: { amount: 0.31, currency: "USD" },
          },
  });

  const turn = (thread: string, usedTokens: number, updatedAt: string) => ({
    providerThreadId: ProviderThreadId.make(thread),
    tokenUsage: { usedTokens, maxTokens: 1_000_000, updatedAt },
  });

  it("R13: tokens, cost, tool uses and duration come from the chat's provider thread", () => {
    const usage = boxChatUsage([providerThread("p1", 12_500)], [], ProviderThreadId.make("p1"));

    expect(usage).toEqual({
      usedTokens: 12_500,
      maxTokens: 200_000,
      toolUses: 7,
      durationMs: 42_000,
      cost: { amount: 0.31, currency: "USD" },
    });
  });

  it("R13: tokens are the newest report of the chat's turns, as on the chat's own page", () => {
    const usage = boxChatUsage(
      [providerThread("p1", null)],
      [
        turn("p1", 40_000, "2026-12-30T10:00:00.000Z"),
        turn("p1", 80_722, "2026-12-30T10:05:00.000Z"),
      ],
      ProviderThreadId.make("p1"),
    );

    expect(usage).toEqual({
      usedTokens: 80_722,
      maxTokens: 1_000_000,
      toolUses: null,
      durationMs: null,
      cost: null,
    });
  });

  it("R13: a turn's tokens are shown with the cost the provider thread reported", () => {
    const usage = boxChatUsage(
      [providerThread("p1", 12_500)],
      [turn("p1", 20_000, "2026-12-30T10:05:00.000Z")],
      ProviderThreadId.make("p1"),
    );

    expect(usage?.usedTokens).toBe(20_000);
    expect(usage?.cost).toEqual({ amount: 0.31, currency: "USD" });
    expect(usage?.toolUses).toBe(7);
  });

  it("R13: after a provider switch the numbers are the active provider thread's", () => {
    const usage = boxChatUsage(
      [providerThread("old", 90_000), providerThread("new", 1_000)],
      [turn("old", 95_000, "2026-12-30T10:05:00.000Z")],
      ProviderThreadId.make("new"),
    );

    expect(usage?.usedTokens).toBe(1_000);
  });

  it("R13: a chat with no usage report yet has no numbers", () => {
    expect(boxChatUsage([providerThread("p1", null)], [], ProviderThreadId.make("p1"))).toBeNull();
    expect(boxChatUsage([], [], null)).toBeNull();
  });

  describe("R35: the numbers follow what the usage subscription sends", () => {
    const sent = (id: string, usedTokens: number, time = "10:05:00") => ({
      providerThreadId: ProviderThreadId.make(id),
      contextUsage: providerThread(id, 12_500).contextUsage,
      updatedAt,
      tokenUsage: { usedTokens, maxTokens: 1_000_000, updatedAt: `2026-12-30T${time}.000Z` },
    });

    it("R35: the first thing sent replaces what was held, and so does one sent after a reconnect", () => {
      const first = reduceBoxChatUsage(NO_BOX_CHAT_USAGE, {
        type: "snapshot",
        usage: [sent("p1", 20_000)],
      });
      const again = reduceBoxChatUsage([sent("gone", 1)], { type: "snapshot", usage: [] });

      expect(first).toEqual([sent("p1", 20_000)]);
      expect(again).toEqual([]);
    });

    it("R35: a change replaces the usage of its provider thread and leaves the others", () => {
      const held = [sent("p1", 20_000), sent("p2", 5_000)];

      const next = reduceBoxChatUsage(held, { type: "usage", usage: sent("p1", 31_000) });
      const added = reduceBoxChatUsage(held, { type: "usage", usage: sent("p3", 700) });

      expect(next).toEqual([sent("p1", 31_000), sent("p2", 5_000)]);
      expect(next[1]).toBe(held[1]);
      expect(added).toEqual([...held, sent("p3", 700)]);
    });

    it("R35: the numbers are the active provider thread's, under the same rule as before", () => {
      const held = [sent("p1", 20_000), { ...sent("p2", 0), tokenUsage: null }];

      expect(boxLiveChatUsage(held, ProviderThreadId.make("p1"))).toEqual({
        usedTokens: 20_000,
        maxTokens: 1_000_000,
        toolUses: 7,
        durationMs: 42_000,
        cost: { amount: 0.31, currency: "USD" },
      });
      expect(boxLiveChatUsage(held, ProviderThreadId.make("p2"))?.usedTokens).toBe(12_500);
      expect(boxLiveChatUsage(NO_BOX_CHAT_USAGE, ProviderThreadId.make("p1"))).toBeNull();
    });
  });

  it("R13: a finished turn's duration is from its start to its end", () => {
    expect(
      boxFinishedRunMs({
        startedAt: "2026-12-30T10:00:00.000Z",
        completedAt: "2026-12-30T10:01:30.000Z",
      }),
    ).toBe(90_000);
    expect(
      boxFinishedRunMs({ startedAt: "2026-12-30T10:00:00.000Z", completedAt: null }),
    ).toBeNull();
    expect(boxFinishedRunMs(null)).toBeNull();
  });
});

describe("the Board's relation to its chats", () => {
  const ownGroup = { id: "mine", name: "Release work" };

  it("R5: a chat that comes onto the Board joins the Board's thread group", () => {
    expect(boardGroupChange(null, true)).toEqual({
      group: BOARD_THREAD_GROUP,
      expectedGroup: null,
    });
    expect(boardGroupChange(undefined, true)).toEqual({
      group: BOARD_THREAD_GROUP,
      expectedGroup: null,
    });
  });

  it("R5: nothing is replaced, so a chat in a group of the owner's stays in it", () => {
    expect(boardGroupChange(ownGroup, true)).toBeNull();
    expect(boardGroupChange(BOARD_THREAD_GROUP, true)).toBeNull();
  });

  it("R5: a chat that leaves the Board leaves the Board's group and no other", () => {
    expect(boardGroupChange(BOARD_THREAD_GROUP, false)).toEqual({
      group: null,
      expectedGroup: BOARD_THREAD_GROUP,
    });
    expect(boardGroupChange(ownGroup, false)).toBeNull();
    expect(boardGroupChange(null, false)).toBeNull();
  });
});
