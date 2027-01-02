// oxlint-disable-next-line effecttsgo/node-builtin-import -- A synchronous digest inside a pure function that makes an id.
import * as NodeCrypto from "node:crypto";

import { CommandId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  Board,
  BoardBox,
  BoardCheckAnswer,
  BoardDelivery,
  BoardDeliveryId,
  BoardOperation,
} from "@t3tools/contracts/board";
import { PROVIDER_SEND_TURN_MAX_INPUT_CHARS } from "@t3tools/contracts/chatAttachment";
import type { ThreadGroup } from "@t3tools/contracts/orchestrationV2";
import {
  applyBoardOperation,
  BOARD_HUMAN_APPROVAL,
  BOARD_THREAD_GROUP,
  BOARD_TRIGGER_RUN_ID_LENGTH,
  BOARD_TRIGGER_VARIABLE,
} from "@t3tools/shared/board";
import * as DateTime from "effect/DateTime";
import type * as Schema from "effect/Schema";

import {
  redactHeaders,
  redactQuery,
  type RenderedWebhookPrompt,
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
 * R41: the event a Trigger emits. It has the shape of T3 Code's webhook request
 * (../scheduledTasks/webhookTemplate.ts), so a Box names its values as T3 Code's own prompts do.
 */
export type BoardTriggerEvent = WebhookRequest;

const JSON_EVENT: BoardTriggerEvent = {
  method: "POST",
  path: "",
  query: "",
  headers: { "content-type": "application/json" },
  bodyText: "",
};

/** R41: the event of a Trigger that a program started with `trigger.fire` and this `body`. */
export function triggerEventOfBody(body: Schema.Json): BoardTriggerEvent {
  return { ...JSON_EVENT, bodyText: JSON.stringify(body) };
}

/**
 * R41: the event of a Trigger that a webhook request started. An event is kept on disk, so the
 * credentials in its headers and its query are redacted, as in T3 Code's own delivery log. The
 * body is kept as it was sent, also when there is a credential in it.
 */
export function triggerEventOfRequest(request: WebhookRequest): BoardTriggerEvent {
  return {
    method: request.method,
    path: request.path,
    query: redactQuery(request.query),
    headers: redactHeaders(request.headers),
    bodyText: request.bodyText,
  };
}

/**
 * The id of the run that one firing of T3 Code's scheduler starts. It is a digest of T3 Code's
 * key for the firing, short enough to be read whole in the id of the run's thread group: two
 * firings never share a group, and a firing that comes again with its key is the same run.
 */
export function triggerRunId(fireKey: string): string {
  return NodeCrypto.createHash("sha256")
    .update(fireKey)
    .digest("hex")
    .slice(0, BOARD_TRIGGER_RUN_ID_LENGTH);
}

/** An operation, and the event it emits when it starts a Trigger (R41). */
export interface BoardEmittingOperation {
  readonly operation: BoardOperation;
  readonly event: BoardTriggerEvent | null;
}

/**
 * R41: the events that operations emit when they are applied to `board` in order, each with the
 * thread group ids of the runs it started that can still start a Box once all are applied. A run
 * that was not started again, or that a later operation let go of, keeps no event.
 */
export function eventsOfRuns(
  board: Board,
  operations: ReadonlyArray<BoardEmittingOperation>,
): ReadonlyArray<{ readonly groups: ReadonlyArray<string>; readonly event: BoardTriggerEvent }> {
  if (operations.every(({ event }) => event === null)) return [];
  const emitted: Array<{ groups: ReadonlyArray<string>; event: BoardTriggerEvent }> = [];
  let current = board;
  for (const { operation, event } of operations) {
    const next = applyBoardOperation(current, operation);
    if (event !== null) {
      const before = new Set(current.deliveries.map((delivery) => delivery.id));
      const started = next.deliveries.flatMap((delivery) =>
        before.has(delivery.id) ? [] : (delivery.run?.id ?? []),
      );
      emitted.push({ groups: [...new Set(started)], event });
    }
    current = next;
  }
  const live = liveRunGroups(current);
  return emitted
    .map(({ groups, event }) => ({ groups: groups.filter((group) => live.has(group)), event }))
    .filter(({ groups }) => groups.length > 0);
}

/**
 * R41: the thread group ids of the runs whose events are needed. A Box counts, also once it has its
 * chat, until the next run reaches it or it is removed: every Box its run reaches has the event's
 * values, also one joined later. A delivery counts while it is on the Board.
 */
export function liveRunGroups(board: Board): ReadonlySet<string> {
  return new Set([...board.boxes, ...board.deliveries].flatMap(({ run }) => run?.id ?? []));
}

const OUTPUT_VARIABLE = /\$\{output\}/g;

/**
 * R41: what fills in the `${trigger.…}` of a Box: the event of its run, if a Trigger started it.
 * `frameId` marks each value as untrusted. It must be one nobody can guess, so that a value cannot
 * end its own frame.
 */
export interface BoardTriggerValues {
  readonly event: BoardTriggerEvent | null;
  readonly frameId: string;
}

// R41: a value the event does not have leaves nothing, and so does a run no Trigger started.
function withTriggerValues(prompt: string, trigger: BoardTriggerValues): RenderedWebhookPrompt {
  if (trigger.event !== null) {
    return renderWebhookPrompt(
      prompt,
      trigger.event,
      trigger.frameId,
      false,
      BOARD_TRIGGER_VARIABLE,
    );
  }
  const named = Array.from(prompt.matchAll(BOARD_TRIGGER_VARIABLE), ([, name = ""]) => name.trim());
  return { prompt: prompt.replace(BOARD_TRIGGER_VARIABLE, ""), missing: [...new Set(named)] };
}

/** What a delivery puts in a Box's chat. `missing` names the `${trigger.…}` its run has no value for. */
export interface BoardDeliveryMessage {
  readonly text: string;
  readonly missing: ReadonlyArray<string>;
}

/** R10: whether a delivery puts the Box's prompt in its chat. A Box with a chat gets an OUTPUT alone. */
export function deliveryUsesPrompt(
  box: Pick<BoardBox, "threadId">,
  delivery: Pick<BoardDelivery, "text">,
): boolean {
  return box.threadId === null || delivery.text === "";
}

/**
 * R10: the message a delivery puts in a Box's chat: the OUTPUT alone, or the Box's prompt and the
 * OUTPUT as input (`deliveryUsesPrompt`). A delivery with no OUTPUT is a run (R20).
 * R42: a prompt that names `${output}` has the OUTPUT there, and it is not added a second time.
 */
export function deliveryMessage(
  box: Pick<BoardBox, "prompt" | "threadId">,
  delivery: Pick<BoardDelivery, "text">,
  fromTitle: string | null,
  trigger: BoardTriggerValues,
): BoardDeliveryMessage {
  const output = delivery.text === "" ? "" : outputMessage(delivery, fromTitle);
  if (!deliveryUsesPrompt(box, delivery)) return { text: output, missing: [] };
  // The OUTPUT goes in last, at a mark nobody can guess, so no `${…}` in it or in the event is read.
  const slot = `<board-output-${trigger.frameId}>`;
  const filled = withTriggerValues(box.prompt.replace(OUTPUT_VARIABLE, slot), trigger);
  const { missing } = filled;
  // A function, so a `$` in the OUTPUT is not read as a replacement pattern.
  const prompt = filled.prompt.replaceAll(slot, () => delivery.text);
  if (output === "" || filled.prompt.includes(slot)) return { text: prompt, missing };
  return { text: prompt.trim() === "" ? output : `${prompt}\n\n${output}`, missing };
}

/** Whether T3 Code refuses a message for its length (../scheduledTasks/ScheduledTaskService.ts). */
export function isTooLongToSend(text: string): boolean {
  return text.trim().length > PROVIDER_SEND_TURN_MAX_INPUT_CHARS;
}

/**
 * R30: the thread group a chat starts in: its run's, while a Sub-canvas has that run in its
 * history (`runs`), or else the Board's own: "A Box in no sub-canvas stays in the "Board" group."
 */
export function chatGroup(runs: Board["runs"], run: ThreadGroup | undefined): ThreadGroup {
  return run !== undefined && runs.some((entry) => entry.group.id === run.id)
    ? run
    : BOARD_THREAD_GROUP;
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
