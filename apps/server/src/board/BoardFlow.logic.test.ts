import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { BoardDeliveryId } from "@t3tools/contracts/board";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  boxDeliveryMessage,
  boxTitle,
  checkPrompt,
  deliveryMessageIds,
  deliveryThreadId,
  HUMAN_APPROVAL_WORKFLOW,
  readCheckAnswer,
  runStartedAt,
} from "./BoardFlow.logic.ts";

const notRun = { prompt: "Fix what the scan found", threadId: null };
const hasRun = { ...notRun, threadId: ThreadId.make("thread-1") };

describe("How R9 and R10 are applied", () => {
  it("R10: when it arrives at a Box that has not run, that Box's chat starts with its prompt and the OUTPUT as input", () => {
    const message = boxDeliveryMessage(notRun, { text: "CVE-2026-1 in lodash" }, "Scan the repo");

    expect(message).toBe(
      'Fix what the scan found\n\n[Board: OUTPUT of the Box "Scan the repo", which came along a Line]\n\nCVE-2026-1 in lodash',
    );
  });

  it("R10: when it arrives at a Box that has already run, it is sent as a message into that Box's same chat", () => {
    const message = boxDeliveryMessage(hasRun, { text: "Two problems left." }, "Review the fix");

    expect(message).toBe(
      '[Board: OUTPUT of the Box "Review the fix", which came along a Line]\n\nTwo problems left.',
    );
  });

  it("R18: a skill named in the prompt starts the chat as it was typed, then the OUTPUT", () => {
    const driven = { ...notRun, prompt: "$tdd Fix what the scan found" };
    const message = boxDeliveryMessage(driven, { text: "spec" }, "Plan");

    expect(message.startsWith("$tdd Fix what the scan found\n\n[Board: OUTPUT")).toBe(true);
  });

  it("R20: a run carries no OUTPUT, so the Box gets its own prompt, to start or to run again", () => {
    expect(boxDeliveryMessage(notRun, { text: "" }, null)).toBe("Fix what the scan found");
    expect(boxDeliveryMessage(hasRun, { text: "" }, null)).toBe("Fix what the scan found");
  });

  it("ticket 03: a message that came along a Line is marked as the Board's and names its Box", () => {
    expect(boxDeliveryMessage(hasRun, { text: "x" }, "Scan the repo")).toContain(
      '[Board: OUTPUT of the Box "Scan the repo"',
    );
    // The Box that sent it was removed while the OUTPUT was on its way.
    expect(boxDeliveryMessage(hasRun, { text: "x" }, null)).toContain("[Board: OUTPUT");
  });

  it("a Box is named by the first line of its prompt that has words", () => {
    expect(boxTitle({ prompt: "\n  Scan the repo  \nand list every CVE" })).toBe("Scan the repo");
    expect(boxTitle({ prompt: "" })).toBe("");
  });
});

describe("a delivery's ids", () => {
  const id = BoardDeliveryId.make("run-1>line-1");

  it("R10: the same delivery always asks T3 Code with the same ids, so none arrives twice", () => {
    expect(deliveryThreadId(id)).toBe(deliveryThreadId(id));
    expect(deliveryMessageIds(id)).toEqual(deliveryMessageIds(id));
  });

  it("R10: two deliveries never share an id", () => {
    const other = BoardDeliveryId.make("run-1>line-2");

    expect(deliveryThreadId(id)).not.toBe(deliveryThreadId(other));
    expect(deliveryMessageIds(id).commandId).not.toBe(deliveryMessageIds(other).commandId);
  });
});

describe("Check", () => {
  it("R11: the call is asked the Check's question about the OUTPUT that reached it", () => {
    const prompt = checkPrompt("Vuln present?", "CVE-2026-1 in lodash");

    expect(prompt).toContain("Question: Vuln present?");
    expect(prompt).toContain("OUTPUT:\nCVE-2026-1 in lodash");
  });

  it("R11: a reply whose first line is yes is yes, with the reason the call gave", () => {
    expect(readCheckAnswer("yes\nThe OUTPUT names CVE-2026-1.")).toEqual({
      answer: "yes",
      reason: "The OUTPUT names CVE-2026-1.",
    });
    expect(readCheckAnswer("  **Yes.**\n\nIt lists one.")).toEqual({
      answer: "yes",
      reason: "It lists one.",
    });
  });

  it("R11: a reply whose first line is no is no", () => {
    expect(readCheckAnswer("No\nNothing was found.")).toEqual({
      answer: "no",
      reason: "Nothing was found.",
    });
    expect(readCheckAnswer("no")).toEqual({ answer: "no", reason: "" });
  });

  it("R11: a failed call, a reply that does not say yes or no, is never a yes or a no", () => {
    expect(readCheckAnswer("I cannot tell from this.")).toEqual({
      answer: "failed",
      reason: "I cannot tell from this.",
    });
    expect(readCheckAnswer("")).toEqual({ answer: "failed", reason: "" });
    // A word that only starts like an answer is not one.
    expect(readCheckAnswer("Nothing to report.").answer).toBe("failed");
    expect(readCheckAnswer("Yesterday's scan was clean.").answer).toBe("failed");
  });

  it("R11: a sentence that only begins with yes or no is not an answer", () => {
    expect(readCheckAnswer("No way to tell from this OUTPUT.").answer).toBe("failed");
    expect(readCheckAnswer("Yes or no cannot be decided from this.").answer).toBe("failed");
    // An OUTPUT that came back in place of an answer.
    expect(readCheckAnswer("no errors were found in the build, all tests pass").answer).toBe(
      "failed",
    );
  });
});

describe("Human approval", () => {
  it("R12: the step is named Human approval, and the owner is asked with T3 Code's own ask", () => {
    expect(HUMAN_APPROVAL_WORKFLOW.source).toContain('ask("human-approval"');
    expect(HUMAN_APPROVAL_WORKFLOW.source).toContain("Human approval");
    expect(HUMAN_APPROVAL_WORKFLOW.source.toLowerCase()).not.toContain("needs you");
  });

  it("R28: the question offers Approve and No, and nothing else", () => {
    expect(HUMAN_APPROVAL_WORKFLOW.source).toContain(
      '{ version: 2, payload },\n  asking(["Approve", "No"]),',
    );
  });

  it("R28: a question asked before No was offered keeps the workflow version it was asked with", () => {
    expect(HUMAN_APPROVAL_WORKFLOW.source).toContain(
      '{ version: 1, payload },\n  asking(["Approve"]),',
    );
  });
});

describe("R30: the runs of a Sub-canvas", () => {
  it("a run is named with the day and the time it started, in the server's own time", () => {
    const inMelbourne = (utc: string) =>
      DateTime.makeZonedUnsafe(utc, { timeZone: "Australia/Melbourne" });

    expect(runStartedAt(inMelbourne("2027-01-01T03:05:00Z"))).toBe("1 Jan 14:05");
    expect(runStartedAt(inMelbourne("2026-12-30T22:00:00Z"))).toBe("31 Dec 09:00");
  });
});
