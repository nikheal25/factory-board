// oxlint-disable-next-line effecttsgo/node-builtin-import -- A synchronous digest inside a pure function that makes an id.
import * as NodeCrypto from "node:crypto";

import { CommandId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  BoardBox,
  BoardCheckAnswer,
  BoardDelivery,
  BoardDeliveryId,
} from "@t3tools/contracts/board";
import { BOARD_HUMAN_APPROVAL } from "@t3tools/shared/board";
import * as DateTime from "effect/DateTime";

// The words and ids the Board uses when work flows along a Line (R9 to R12). Kept apart from the
// service that asks T3 Code, so each rule is tested by itself.

/**
 * The thread a delivery starts when it reaches a Box that has no chat. It is made from the
 * delivery, so a start that is asked again after a restart asks T3 Code for the same thread.
 */
export function deliveryThreadId(id: BoardDeliveryId): ThreadId {
  const hash = NodeCrypto.createHash("sha256").update(id).digest("hex");
  return ThreadId.make(
    `${hash.slice(0, 8)}-${hash.slice(8, 12)}-${hash.slice(12, 16)}-${hash.slice(16, 20)}-${hash.slice(20, 32)}`,
  );
}

/**
 * The ids a delivery's message is sent with. T3 Code answers a command it has seen before with
 * what that command did (`sendToThread` in ../orchestration-v2/ThreadManagementService.ts), so a
 * delivery that is sent again after a restart never puts a second message in the chat.
 */
export function deliveryMessageIds(id: BoardDeliveryId): {
  readonly commandId: CommandId;
  readonly messageId: MessageId;
} {
  const key = `board-delivery:${deliveryThreadId(id)}`;
  return { commandId: CommandId.make(key), messageId: MessageId.make(key) };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * R30: when a run started, in the words its group is named with in the left-hand list, such as
 * "1 Jan 14:05". It is the server's own time, and is stored with the run, so every client shows
 * the one name.
 */
export function runStartedAt(time: DateTime.Zoned): string {
  const { day, month, hour, minute } = DateTime.toParts(time);
  const clock = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  return `${day} ${MONTHS[month - 1]} ${clock}`;
}

/** What a Box is called where it is named: the first line of its prompt that has words. */
export function boxTitle(box: Pick<BoardBox, "prompt">): string {
  return (
    box.prompt
      .split(/[\r\n\u2028\u2029]/)
      .find((line) => line.trim().length > 0)
      ?.trim() ?? ""
  );
}

// Ticket 03: a message that came along a Line is marked as coming from the Board and names the
// Box it came from. The mark is part of the message, as T3 Code's own sender notes are.
function outputMessage(delivery: Pick<BoardDelivery, "text">, fromTitle: string | null): string {
  const mark =
    fromTitle === null || fromTitle === ""
      ? "[Board: OUTPUT that came along a Line]"
      : `[Board: OUTPUT of the Box "${fromTitle}", which came along a Line]`;
  return `${mark}\n\n${delivery.text}`;
}

/**
 * R10: the message a delivery puts in a Box's chat. A Box that has not run starts with its prompt
 * and the OUTPUT as input. A Box that has run gets the OUTPUT as a message in its same chat. A
 * delivery with no OUTPUT is a run (R20): the Box's own prompt, to start it or to run it again.
 */
export function boxDeliveryMessage(
  box: Pick<BoardBox, "prompt" | "threadId">,
  delivery: Pick<BoardDelivery, "text">,
  fromTitle: string | null,
): string {
  const { prompt } = box;
  if (delivery.text === "") return prompt;
  const output = outputMessage(delivery, fromTitle);
  if (box.threadId !== null) return output;
  return prompt.trim() === "" ? output : `${prompt}\n\n${output}`;
}

/** R11: what a Check's one LLM call is asked: its question and the OUTPUT that reached it. */
export function checkPrompt(question: string, output: string): string {
  return [
    "You decide one yes/no question about the OUTPUT of an agent. Decide from the OUTPUT only.",
    `Question: ${question}`,
    `OUTPUT:\n${output}`,
    'Reply with only the word "yes" or the word "no" on the first line, then the reason in one or two sentences on the next line.',
    // T3 Code asks some providers for a "transcription" (textGenerationOperations.ts).
    'If you are asked to return a "transcription", it is that reply and nothing else.',
  ].join("\n\n");
}

/**
 * R11: reads what a Check's call replied. The first line must be the word yes or the word no and
 * nothing else. Any other reply is `failed`: it is never turned into a yes or a no.
 */
export function readCheckAnswer(reply: string): {
  readonly answer: BoardCheckAnswer;
  readonly reason: string;
} {
  const match = /^\s*["'*`]*(yes|no)["'*`.!]*[ \t]*(?:\r?\n|$)/i.exec(reply);
  const word = match?.[1]?.toLowerCase();
  if (match === null || (word !== "yes" && word !== "no")) {
    return { answer: "failed", reason: reply.trim() };
  }
  return { answer: word, reason: reply.slice(match[0].length).trim() };
}

/**
 * R12: Human approval asks the owner with T3 Code's own tool for a question that waits on a
 * person, `ask` in a workflow (../workflows/workflowAgent.ts), so it is shown where T3 Code shows
 * such questions and it survives a restart. This is that workflow, saved as a definition file.
 */
export const HUMAN_APPROVAL_WORKFLOW = {
  name: "factory-board-human-approval",
  file: "factory-board-human-approval.ts",
  ...BOARD_HUMAN_APPROVAL,
  // A run keeps the version it started with (../workflows/workflow.ts), so version 1, which
  // offered approving only, stays for the questions that were asked with it.
  source: `const { workflow, ask, title } = T3;

// Written by the Factory Board. A Human approval step starts one run of this each time an OUTPUT
// reaches it. Approve sends the OUTPUT on. No stops it at the step.
const payload = Schema.Struct({ text: Schema.String, output: Schema.String, from: Schema.String });

const asking = (choices) =>
  Effect.fn(function* (asked) {
    yield* title(\`Human approval: \${asked.text}\`);
    const answer = yield* ask("${BOARD_HUMAN_APPROVAL.question}", {
      title: asked.text,
      choices,
      data: { from: asked.from, output: asked.output },
    });
    const choice = Option.isSome(answer) ? answer.value.choice : null;
    return { approved: choice === "${BOARD_HUMAN_APPROVAL.choice}", no: choice === "${BOARD_HUMAN_APPROVAL.no}" };
  });

export const approveOnly = workflow(
  "factory-board-human-approval",
  { version: 1, payload },
  asking(["${BOARD_HUMAN_APPROVAL.choice}"]),
);

export default workflow(
  "factory-board-human-approval",
  { version: 2, payload },
  asking(["${BOARD_HUMAN_APPROVAL.choice}", "${BOARD_HUMAN_APPROVAL.no}"]),
);
`,
} as const;
