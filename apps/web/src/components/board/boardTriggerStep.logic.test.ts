import type { BoardTriggerNotWatched } from "@t3tools/client-runtime/board/triggers";
import type { BoardTriggerOn } from "@t3tools/contracts/board";
import { managedPolicyDeniedMessage } from "@t3tools/contracts/managedPolicy";
import type { ScheduledTaskWebhookFilter } from "@t3tools/contracts/scheduledTask";
import { mSource } from "gt-react";
import { describe, expect, it } from "vite-plus/test";

import { triggerFiltersInFull, triggerNotice, triggerWaitsFor } from "./boardTriggerStep.logic";

const HOSTILE = "a \"b\" 'c' `d` ${trigger.body.e} {f} <g> ../h";

describe("what a Trigger says it waits for", () => {
  const waitsFor = (
    on: BoardTriggerOn,
    format: "12-hour" | "24-hour" = "24-hour",
    server?: Parameters<typeof triggerWaitsFor>[4],
  ) => triggerWaitsFor(on, format, mSource, "en", server);

  it("R39: a schedule has T3 Code's words for it, in the reader's time format and the server's time zone", () => {
    const daily: BoardTriggerOn = {
      type: "schedule",
      schedule: { type: "fixed_time", timeOfDay: "14:30" },
    };
    const server = { timeZone: "America/New_York", nextRunAt: "2027-01-15T19:30:00.000Z" };

    expect(waitsFor(daily, "12-hour", server)).toMatch(/^Daily at 2:30\spm EST$/i);
  });

  it.each(["./scripts/check.sh", HOSTILE])(
    "R39: a schedule with the gate script %s says the script only decides whether it starts",
    (gateScript) => {
      expect(
        waitsFor({
          type: "schedule",
          schedule: { type: "interval", everyMs: 900_000 },
          gateScript,
        }),
      ).toBe(`Every 15 min, only if ${gateScript} exits 0`);
    },
  );

  const event: ScheduledTaskWebhookFilter = {
    path: "headers.x-github-event",
    op: "equals",
    value: "status",
  };
  const oneOf: ScheduledTaskWebhookFilter = {
    path: "body.state",
    op: "in",
    value: ["failure", "error"],
  };
  it.each<readonly [string, ReadonlyArray<ScheduledTaskWebhookFilter> | undefined, string]>([
    ["nothing", undefined, "Any request"],
    ["an empty list", [], "Any request"],
    ["several things", [event, oneOf], "status · failure, error"],
    [
      "a true",
      [event, { path: "body.pull_request.merged", op: "equals", value: "true" }],
      "status · merged: true",
    ],
    [
      "a true or a false",
      [{ path: "body.pull_request.draft", op: "in", value: ["true", "false"] }],
      "draft: true, false",
    ],
    ["a true at a path of one part", [{ path: "body", op: "equals", value: "true" }], "body: true"],
    [
      "a word that only begins as true does",
      [{ path: "body.state", op: "equals", value: "true-ish" }],
      "true-ish",
    ],
    [
      "anything but a true",
      [{ path: "body.pull_request.merged", op: "notEquals", value: "true" }],
      "body.pull_request.merged does not equal true",
    ],
    ["an empty value", [{ path: "body.ref", op: "equals", value: "" }], 'body.ref equals ""'],
    ["a blank value", [{ path: "body.ref", op: "equals", value: " " }], 'body.ref equals " "'],
    ["hostile text", [{ path: "body.title", op: "equals", value: HOSTILE }], HOSTILE],
  ])("R46: a webhook whose filters ask for %s says so", (_what, filters, words) => {
    expect(waitsFor({ type: "webhook", ...(filters === undefined ? {} : { filters }) })).toBe(
      words,
    );
  });

  it.each<readonly [BoardTriggerOn, string]>([
    [
      { type: "workflow", event: "pullRequests", query: "release notes" },
      'New pull request · "release notes"',
    ],
    [{ type: "workflow", event: "issues", labels: [] }, "New issue"],
    [
      { type: "workflow", event: "issues", labels: ["bug", "help wanted"], query: "crash" },
      'New issue · bug · help wanted · "crash"',
    ],
  ])("R46: %j tells its event, its labels and its quoted query apart", (on, words) => {
    expect(waitsFor(on)).toBe(words);
  });

  it("R47: a custom Trigger waits for the owner's own command, not for a start by hand", () => {
    expect(waitsFor({ type: "custom" })).toBe("Your own command");
  });
});

describe("the filters of a webhook Trigger in full", () => {
  const inFull = (...filters: ReadonlyArray<ScheduledTaskWebhookFilter>) =>
    triggerFiltersInFull({ type: "webhook", filters }, mSource);

  it("R46: every filter is given with its path, its test and its value, in their order", () => {
    expect(
      inFull(
        { path: "body.action", op: "equals", value: "closed" },
        { path: "body.ref", op: "notEquals", value: "main" },
        { path: "body.ref", op: "startsWith", value: "refs/" },
        { path: "body.state", op: "in", value: ["failure", "error"] },
        { path: "body.pull_request", op: "exists" },
      ),
    ).toBe(
      "body.action equals closed · body.ref does not equal main · body.ref starts with refs/ · body.state is one of failure, error · body.pull_request exists",
    );
  });

  it.each(["equals", "notEquals", "startsWith"] as const)(
    'R46: an empty value of %s is shown as ""',
    (op) => {
      expect(inFull({ path: "body.ref", op, value: "" })).toMatch(/ ""$/);
    },
  );

  it("R46: hostile text is given as it is written", () => {
    expect(inFull({ path: "body.title", op: "equals", value: HOSTILE })).toBe(
      `body.title equals ${HOSTILE}`,
    );
  });

  it.each<BoardTriggerOn>([
    { type: "webhook" },
    { type: "webhook", filters: [] },
    { type: "custom" },
    { type: "workflow", event: "issues", query: "crash" },
  ])("R46: %j has no filters to give", (on) => {
    expect(triggerFiltersInFull(on, mSource)).toBeNull();
  });
});

describe("why T3 Code does not watch for a Trigger", () => {
  const notice = (reason: BoardTriggerNotWatched, type: "webhook" | "schedule", policy?: string) =>
    triggerNotice(reason, type, mSource, policy);

  it.each(["webhook", "schedule"] as const)(
    "R46: a %s that is not scheduled is changed with Edit, as the Board writes over Settings",
    (type) => {
      const { mark, help } = notice("notScheduled", type);

      expect(mark).toBe("Not scheduled");
      expect(help).toMatch(/^Open it with Edit and change what it waits for/);
      expect(help).not.toContain("Settings");
    },
  );

  it("R46: only a schedule is told of a time that has passed", () => {
    expect(notice("notScheduled", "schedule").help).toContain("a time that has passed");
    expect(notice("notScheduled", "webhook").help).not.toContain("time");
  });

  it("R36: a mark and its help are read out as two sentences", () => {
    expect(notice("noProject", "webhook").description).toBe(
      "No project. Edit it to pick a project.",
    );
  });

  it("R36: a policy is the mark in its own words, with one stop before the help", () => {
    const policy = managedPolicyDeniedMessage("Example Corp", "webhook tasks");
    const { mark, description } = notice("blockedByPolicy", "webhook", policy);

    expect(mark).toBe(policy);
    expect(description).toBe(
      "Example Corp's policy does not allow webhook tasks. Use a schedule Trigger instead, or pause this one.",
    );
  });
});
