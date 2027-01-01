import { NodeId, ProviderThreadId, ProviderTurnId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ProviderTurn } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { describe, expect, it } from "@effect/vitest";

import {
  type ChatUsageEvent,
  chatUsageHeld,
  chatUsageItems,
  type ChatUsageState,
  NO_CHAT_USAGE,
  withProviderThread,
  withProviderTurn,
} from "./BoardChatUsage.logic.ts";

const at = (time: string) => DateTime.makeUnsafe(`2027-01-01T${time}.000Z`);
const thread = (id: string, time: string, usedTokens: number | null = null) => ({
  id: ProviderThreadId.make(id),
  updatedAt: at(time),
  contextUsage:
    usedTokens === null ? null : { usedTokens, cost: { amount: 0.31, currency: "USD" } },
});
const turn = (
  id: string,
  providerThread: string,
  usedTokens: number | null,
  time = "10:00:00",
  overrides: Partial<OrchestrationV2ProviderTurn> = {},
): OrchestrationV2ProviderTurn => ({
  id: ProviderTurnId.make(id),
  providerThreadId: ProviderThreadId.make(providerThread),
  nodeId: NodeId.make(`node-${id}`),
  runAttemptId: null,
  nativeTurnRef: null,
  ordinal: 1,
  status: "running",
  startedAt: at(time),
  completedAt: null,
  ...(usedTokens === null
    ? {}
    : { tokenUsage: { usedTokens, maxTokens: 200_000, updatedAt: `2027-01-01T${time}.000Z` } }),
  ...overrides,
});
const tokensOf = (state: ChatUsageState) =>
  chatUsageHeld(state).map((usage) => [usage.providerThreadId, usage.tokenUsage?.usedTokens]);
// What T3 Code holds when the client subscribes: one provider thread and its newest turn.
const held = withProviderTurn(
  withProviderThread(NO_CHAT_USAGE, thread("p1", "10:00:00")).state,
  turn("turn-1", "p1", 40_000),
).state;

describe("the usage of a Box's chat as T3 Code reports it", () => {
  it("R35: what T3 Code holds is sent first, also when it holds nothing", () => {
    expect(chatUsageHeld(NO_CHAT_USAGE)).toEqual([]);
    expect(chatUsageHeld(held)).toEqual([
      {
        providerThreadId: "p1",
        contextUsage: null,
        updatedAt: at("10:00:00"),
        tokenUsage: {
          usedTokens: 40_000,
          maxTokens: 200_000,
          updatedAt: "2027-01-01T10:00:00.000Z",
        },
      },
    ]);
  });

  it("R35: a report of more tokens is sent as that provider thread's usage alone", () => {
    const step = withProviderTurn(held, turn("turn-1", "p1", 52_000, "10:00:05"));

    expect(step.changed?.tokenUsage?.usedTokens).toBe(52_000);
    expect(step.changed?.providerThreadId).toBe("p1");
  });

  it("R35: a report that changes nothing of the usage sends nothing", () => {
    const again = withProviderTurn(held, turn("turn-1", "p1", 40_000));
    const status = withProviderTurn(
      held,
      turn("turn-1", "p1", 40_000, "10:00:00", {
        status: "completed",
      }),
    );

    // T3 Code reports the provider thread on every change of it; most change no number.
    const touched = withProviderThread(held, thread("p1", "10:00:09"));

    expect(again.changed).toBeNull();
    expect(status.changed).toBeNull();
    expect(touched.changed).toBeNull();
  });

  it("R35: a provider thread that is new is sent, also before it has any number", () => {
    const step = withProviderThread(held, thread("p2", "10:10:00"));

    expect(step.changed).toEqual({
      providerThreadId: "p2",
      contextUsage: null,
      updatedAt: at("10:10:00"),
      tokenUsage: null,
    });
  });

  it("R35: a report that arrives after a newer one is left out", () => {
    const newer = withProviderTurn(held, turn("turn-2", "p1", 90_000, "10:05:00")).state;

    const older = withProviderTurn(newer, turn("turn-1", "p1", 41_000, "10:00:30"));
    const olderThread = withProviderThread(
      withProviderThread(newer, thread("p1", "10:06:00", 95_000)).state,
      thread("p1", "10:01:00", 10_000),
    );

    expect(older.changed).toBeNull();
    expect(tokensOf(older.state)).toEqual([["p1", 90_000]]);
    expect(olderThread.changed).toBeNull();
    expect(chatUsageHeld(olderThread.state)[0]?.contextUsage?.usedTokens).toBe(95_000);
  });

  it("R35: a report of the turn that leaves the tokens out keeps the tokens it had", () => {
    const step = withProviderTurn(
      held,
      turn("turn-1", "p1", null, "10:00:10", { status: "completed" }),
    );

    expect(step.changed).toBeNull();
    expect(tokensOf(step.state)).toEqual([["p1", 40_000]]);
  });

  it("R35: tokens T3 Code cleared are cleared on the Board too", () => {
    const compacted = turn("turn-1", "p1", null, "10:00:10", {
      status: "completed",
      completedAt: at("10:00:10"),
      nativeTurnRef: {
        driver: ProviderDriverKind.make("opencode"),
        nativeId: "native-1",
        strength: "strong",
      },
      turnTokenUsage: {
        usageScope: "main_agent",
        usageStatus: "complete",
        hasSubagents: false,
        inputTokens: 10,
        outputTokens: 5,
      },
    });

    const step = withProviderTurn(held, compacted);

    expect(step.changed?.tokenUsage).toBeNull();
  });

  it("R35: the provider thread's own cost and tokens are sent when they change", () => {
    const step = withProviderThread(held, thread("p1", "10:02:00", 61_000));

    expect(step.changed?.contextUsage).toEqual({
      usedTokens: 61_000,
      cost: { amount: 0.31, currency: "USD" },
    });
    expect(step.changed?.tokenUsage?.usedTokens).toBe(40_000);
  });

  it("R35: after a provider switch each provider thread has its own usage", () => {
    const early = withProviderTurn(held, turn("turn-9", "p2", 1_000, "10:10:00"));
    // The turn's report can arrive before its provider thread's: it is sent once the thread is.
    expect(early.changed).toBeNull();

    const switched = withProviderThread(early.state, thread("p2", "10:10:01"));

    expect(switched.changed?.providerThreadId).toBe("p2");
    expect(tokensOf(switched.state)).toEqual([
      ["p1", 40_000],
      ["p2", 1_000],
    ]);
  });

  it.effect(
    "R35: a client is sent what is held once, then only the reports that change a number",
    () =>
      Effect.gen(function* () {
        const events: ReadonlyArray<ChatUsageEvent> = [
          { type: "provider-turn.updated", payload: turn("turn-1", "p1", 55_000, "10:00:20") },
          // T3 Code reports the provider thread on every change of it; this changes no number.
          { type: "provider-thread.updated", payload: thread("p1", "10:00:21") },
          { type: "provider-thread.updated", payload: thread("p1", "10:00:30", 56_000) },
        ];

        const sent = yield* Stream.runCollect(chatUsageItems(held, Stream.fromIterable(events)));

        expect(
          sent.map((item) =>
            item.type === "snapshot"
              ? ["snapshot", item.usage.map((usage) => usage.tokenUsage?.usedTokens)]
              : [item.usage.tokenUsage?.usedTokens, item.usage.contextUsage?.usedTokens],
          ),
        ).toEqual([
          ["snapshot", [40_000]],
          [55_000, undefined],
          [55_000, 56_000],
        ]);
      }),
  );
});
