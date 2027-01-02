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
import type * as Schema from "effect/Schema";

import {
  redactHeaders,
  redactQuery,
  renderWebhookPrompt,
  type WebhookRequest,
} from "../scheduledTasks/webhookTemplate.ts";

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
 * R41: the event a Hook emits, in the shape T3 Code gives a webhook request
 * (../scheduledTasks/webhookTemplate.ts), so a Box names its values as T3 Code's own prompts do:
 * `body.…`, `headers.…`, `query.…`, `body` and `request`.
 */
export type BoardHookEvent = WebhookRequest;

/** R41: the event of a Hook that a program started with `hook.fire`: `body` is what it sent. */
export function hookEventOfBody(body: Schema.Json): BoardHookEvent {
  return {
    method: "POST",
    path: "",
    query: "",
    headers: { "content-type": "application/json" },
    bodyText: JSON.stringify(body),
  };
}

/**
 * R41: the event of a Hook that a webhook request started. The Board keeps an event on disk, so
 * it keeps what T3 Code keeps of a request in its delivery log: no credential in a header or the query.
 */
export function hookEventOfRequest(request: WebhookRequest): BoardHookEvent {
  return {
    method: request.method,
    path: request.path,
    query: redactQuery(request.query),
    headers: redactHeaders(request.headers),
    bodyText: request.bodyText,
  };
}

/**
 * The id of the run a task of T3 Code's scheduler starts. T3 Code names one firing with a long
 * key, and a run's thread group keeps only the start of an id, so the id is a digest of the key:
 * two firings never share a group, and one firing that is asked twice is one run.
 */
export function hookRunId(fireKey: string): string {
  return NodeCrypto.createHash("sha256").update(fireKey).digest("hex").slice(0, 32);
}

// R41, R42: the two variables a Box's prompt can name. There are no others ("but no custom"), so
// any other `${…}`, such as one in code the prompt quotes, stays as it is written.
const HOOK_VARIABLE = /\$\{hook\.([^{}]*)\}/g;
const OUTPUT_VARIABLE = /\$\{output\}/g;
const NO_EVENT: BoardHookEvent = { method: "", path: "", query: "", headers: {}, bodyText: "" };

/**
 * R41: a Box's prompt with each `${hook.…}` filled in from the event that started its run. T3
 * Code's own renderer does it, so a value is framed and marked as untrusted the way a webhook
 * task's prompt is. A value the event does not have, or a run no Hook started, leaves nothing.
 */
function withHookValues(
  prompt: string,
  hook: { readonly event: BoardHookEvent | null; readonly frameId: string },
): string {
  return renderWebhookPrompt(prompt, hook.event ?? NO_EVENT, hook.frameId, false, HOOK_VARIABLE)
    .prompt;
}

/**
 * R10: the message a delivery puts in a Box's chat. A Box that has not run starts with its prompt
 * and the OUTPUT as input. A Box that has run gets the OUTPUT as a message in its same chat. A
 * delivery with no OUTPUT is a run (R20): the Box's own prompt, to start it or to run it again.
 * R42: a prompt that names `${output}` has the OUTPUT there, and it is not added a second time.
 */
export function boxDeliveryMessage(
  box: Pick<BoardBox, "prompt" | "threadId">,
  delivery: Pick<BoardDelivery, "text">,
  fromTitle: string | null,
  hook: { readonly event: BoardHookEvent | null; readonly frameId: string },
): string {
  const output = delivery.text === "" ? null : outputMessage(delivery, fromTitle);
  if (output !== null && box.threadId !== null) return output;
  const written = withHookValues(box.prompt, hook);
  // A function, so a `$` in the OUTPUT is not read as a replacement pattern.
  const prompt = written.replace(OUTPUT_VARIABLE, () => delivery.text);
  if (output === null || prompt !== written) return prompt;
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
