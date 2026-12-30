import type { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { BoardChatReadError } from "@t3tools/contracts/board";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";

/** What the Board takes from an existing chat when the chat becomes a Box (R15). */
export interface BoardChat {
  /** The chat's starting message, exactly as it was sent. Empty when the chat has no message yet. */
  readonly prompt: string;
  readonly location: ProjectId;
  readonly model: ModelSelection;
}

/**
 * Reads the parts of a T3 thread that a Box copies. It is its own service so the Board's rules can
 * be tested without a running orchestrator.
 */
export class BoardChatReader extends Context.Service<
  BoardChatReader,
  {
    /** Null when no thread has this id. */
    readonly read: (threadId: ThreadId) => Effect.Effect<BoardChat | null, BoardChatReadError>;
  }
>()("t3/board/BoardChatReader") {}

const make = Effect.gen(function* () {
  const threads = yield* ThreadManagementService.ThreadManagementService;

  const read = Effect.fn("BoardChatReader.read")(
    function* (threadId: ThreadId) {
      const shell = yield* threads.getThreadShell(threadId);
      if (shell === null) return null;
      // T3 Code returns a thread's messages oldest first (ProjectionStore.getThreadRecords in
      // ../orchestration-v2/ProjectionStore.ts), so the first user message is the starting message.
      const { messages } = yield* threads.getThreadRecords(threadId, ["messages"], {
        messageRoles: ["user"],
      });
      return {
        prompt: messages[0]?.text ?? "",
        location: shell.projectId,
        model: shell.modelSelection,
      };
    },
    (effect, threadId) =>
      Effect.mapError(effect, (cause) => new BoardChatReadError({ threadId, cause })),
  );

  return BoardChatReader.of({ read });
});

/** Reads chats from T3 Code's own thread store. Needs `ThreadManagementService`. */
export const layer = Layer.effect(BoardChatReader, make);
