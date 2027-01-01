import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as WorkflowRuntime from "../workflows/WorkflowRuntime.ts";
import * as Workflows from "../workflows/Workflows.ts";
import { HUMAN_APPROVAL_WORKFLOW } from "./BoardFlow.logic.ts";

/** T3 Code did not do what the Board asked. `reason` is what T3 Code said, shown on the step. */
export class BoardT3CodeError extends Schema.TaggedError<BoardT3CodeError>()("BoardT3CodeError", {
  operation: Schema.Literals(["turns", "launch", "send", "answerCheck", "ask"]),
  reason: Schema.String,
}) {
  override get message(): string {
    return this.reason;
  }
}

const refusedAs =
  (operation: BoardT3CodeError["operation"]) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.catchCause(effect, (cause) => {
      const error = Cause.squash(cause);
      return Effect.fail(
        new BoardT3CodeError({
          operation,
          reason: error instanceof Error ? error.message : String(error),
        }),
      );
    });

const ENDED_WORKFLOW_STATUSES: ReadonlySet<string> = new Set([
  "completed",
  "stopped",
  "skipped",
  "cancelled",
]);

/** R12: how the owner answered a Human approval, or null when the question ended unanswered. */
export interface BoardHumanAnswer {
  readonly answer: "approved" | "no" | null;
  readonly reason: string;
}

/**
 * R1: what the Board's flows ask of T3 Code, each done by the T3 Code feature named on it. It is
 * its own service so the flow's rules can be tested without a running orchestrator.
 */
export class BoardT3Code extends Context.Service<
  BoardT3Code,
  {
    /** Each change of a turn of any chat, as T3 Code reports it. Nothing polls. */
    readonly turns: Stream.Stream<
      { readonly threadId: ThreadId; readonly run: OrchestrationV2Run },
      BoardT3CodeError
    >;
    /** R7: starts a chat as T3 Code starts any thread. Asked again with the same ids, it is the same chat. */
    readonly launch: (
      input: ThreadLaunchService.ThreadLaunchInput,
    ) => Effect.Effect<void, BoardT3CodeError>;
    /** R10: a message into a chat. Sent again with the same ids, it is the same message. */
    readonly send: (
      input: ThreadManagementService.ThreadManagementSendInput,
    ) => Effect.Effect<void, BoardT3CodeError>;
    /** R11: one LLM call with T3 Code's own text generation. The reply as the model gave it. */
    readonly answerCheck: (input: {
      readonly prompt: string;
      readonly modelSelection: ModelSelection;
    }) => Effect.Effect<string, BoardT3CodeError>;
    /**
     * R12: asks the owner with T3 Code's own question that waits on a person. The same `key` is
     * the same question, however often it is asked.
     */
    readonly ask: (input: {
      readonly key: string;
      readonly text: string;
      readonly output: string;
      readonly from: string;
    }) => Effect.Effect<{ readonly questionId: string }, BoardT3CodeError>;
    /**
     * R12: how a question ended, once it has. `answer` is null when it ended without the owner
     * answering, and `reason` is then what T3 Code says happened.
     */
    readonly answered: (questionId: string) => Effect.Effect<BoardHumanAnswer>;
    /** Takes a question back, so the owner is no longer asked. */
    readonly withdraw: (questionId: string) => Effect.Effect<void>;
  }
>()("t3/board/BoardT3Code") {}

const make = Effect.gen(function* () {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const launches = yield* ThreadLaunchService.ThreadLaunchService;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const workflows = yield* Workflows.Workflows;
  const definitions = yield* WorkflowRuntime.WorkflowDefinitions;
  const fileSystem = yield* FileSystem.FileSystem;

  // T3 Code's lifecycle events for background reactors (`streamReactorEvents` in
  // ../orchestration-v2/Orchestrator.ts), which leave out streaming progress.
  const turns = threads.streamReactorEvents("lifecycle").pipe(
    Stream.filterMap((event) =>
      event.type === "run.updated"
        ? Result.succeed({ threadId: event.threadId, run: event.payload })
        : Result.failVoid,
    ),
    Stream.mapError((error) => new BoardT3CodeError({ operation: "turns", reason: error.message })),
  );

  const launch = Effect.fn("BoardT3Code.launch")(function* (
    input: ThreadLaunchService.ThreadLaunchInput,
  ) {
    yield* launches.launch(input);
  }, refusedAs("launch"));

  const send = Effect.fn("BoardT3Code.send")(function* (
    input: ThreadManagementService.ThreadManagementSendInput,
  ) {
    yield* threads.sendToThread(input);
  }, refusedAs("send"));

  const answerCheck = Effect.fn("BoardT3Code.answerCheck")(
    function* (input: { readonly prompt: string; readonly modelSelection: ModelSelection }) {
      // Providers run in a working directory; a Check must not read a checkout.
      const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-board-check-" });
      const reply = yield* textGeneration.generateTranscriptionPostProcessing({ cwd, ...input });
      return reply.transcription;
    },
    Effect.scoped,
    refusedAs("answerCheck"),
  );

  // A server that has never asked has no such workflow, and one that asked before the Board
  // offered No has a file without that choice. The file is made this Board's once per server.
  let saved = false;
  const saveWorkflow = Effect.fn("BoardT3Code.saveWorkflow")(function* () {
    if (saved) return;
    const { file, source } = HUMAN_APPROVAL_WORKFLOW;
    const { files } = yield* definitions.read;
    saved =
      files.some((candidate) => candidate.name === file && candidate.source === source) ||
      (yield* definitions.save(file, source)).changed;
  });

  const ask = Effect.fn("BoardT3Code.ask")(function* (input: {
    readonly key: string;
    readonly text: string;
    readonly output: string;
    readonly from: string;
  }) {
    yield* saveWorkflow();
    const started = yield* workflows.start(
      HUMAN_APPROVAL_WORKFLOW.name,
      { text: input.text, output: input.output, from: input.from },
      { idempotencyKey: input.key },
    );
    return { questionId: started.runId };
  }, refusedAs("ask"));

  const answered = Effect.fn("BoardT3Code.answered")(function* (questionId: string) {
    const run = yield* workflows.waitFor(questionId, (candidate) =>
      ENDED_WORKFLOW_STATUSES.has(candidate.status),
    );
    const result = run.status === "completed" ? run.result : null;
    const chose = (key: "approved" | "no") =>
      typeof result === "object" && result !== null && key in result && Reflect.get(result, key);
    return {
      answer: chose("approved") === true ? "approved" : chose("no") === true ? "no" : null,
      reason: run.detail ?? `The question ended as ${run.status} and was not answered.`,
    } as const;
  });

  const withdraw = Effect.fn("BoardT3Code.withdraw")(function* (questionId: string) {
    yield* Effect.ignore(
      workflows.cancel(questionId, "The Board no longer waits for this answer."),
    );
  });

  return BoardT3Code.of({ turns, launch, send, answerCheck, ask, answered, withdraw });
});

/**
 * T3 Code's own threads, launches, text generation and workflows. Needs those services and a
 * file system.
 */
export const layer = Layer.effect(BoardT3Code, make);
