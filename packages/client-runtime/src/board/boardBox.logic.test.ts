import { ProjectId, ProviderThreadId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { BoardBoxId } from "@t3tools/contracts/board";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import { BOARD_THREAD_GROUP, boxStartIds, boxStartMessage } from "@t3tools/shared/board";

import {
  boardGroupChange,
  boxCanStart,
  boxChatUsage,
  boxFinishedRunMs,
  boxStartSettlement,
} from "./boardBox.logic.ts";

const ready = {
  prompt: "analyse the code\nand create understanding.md",
  skill: null,
  location: ProjectId.make("project-1"),
  model: { instanceId: ProviderInstanceId.make("claude"), model: "haiku" },
  threadId: null,
};

describe("starting a Box", () => {
  it("R4: the chat starts with the Box's prompt, every line of it", () => {
    expect(boxStartMessage(ready)).toBe("analyse the code\nand create understanding.md");
  });

  it("R18: a Box with a skill starts its chat by invoking that skill, as T3 Code's composer does", () => {
    expect(boxStartMessage({ prompt: "the login flow", skill: "review" })).toBe(
      "$review the login flow",
    );
  });

  it("R7: a Box can start once it has a message, a location and a model", () => {
    expect(boxCanStart(ready)).toBe(true);
    expect(boxCanStart({ ...ready, location: null })).toBe(false);
    expect(boxCanStart({ ...ready, model: null })).toBe(false);
    expect(boxCanStart({ ...ready, prompt: "   " })).toBe(false);
  });

  it("R18: a skill alone is a message, so the Box can start without a prompt", () => {
    expect(boxCanStart({ ...ready, prompt: "", skill: "setup" })).toBe(true);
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
