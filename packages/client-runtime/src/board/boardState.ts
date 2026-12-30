import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { Board, BoardStreamItem } from "@t3tools/contracts/board";
import { ORCHESTRATION_V2_WS_METHODS } from "@t3tools/contracts/orchestrationV2";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { applyBoardOperations, EMPTY_BOARD } from "@t3tools/shared/board";
import * as Stream from "effect/Stream";
import type * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "../state/runtime.ts";

/**
 * Folds what the server sends into the Board a client shows. A snapshot replaces the Board, which
 * is also what a reconnect sends first, so a client that was away needs no reload (R8). A batch
 * the Board already holds, by its revision, is not applied a second time.
 */
export function reduceBoardStream(board: Board, item: BoardStreamItem): Board {
  if (item.type === "snapshot") return item.board;
  if (item.revision <= board.revision) return board;
  return { ...applyBoardOperations(board, item.operations).board, revision: item.revision };
}

/**
 * The Board of each environment: its live state and the commands that change it. Call once per
 * client with that client's atom runtime. `chatActivity` returns an atom that changes whenever
 * the chat does something, which is when its usage numbers are read again.
 */
export function createBoardEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
  options: {
    readonly chatActivity: (environmentId: EnvironmentId, threadId: ThreadId) => Atom.Atom<unknown>;
  },
) {
  const scheduler = createAtomCommandScheduler();
  // The server applies operations in the order they arrive, so a client sends its own in order.
  const serialPerEnvironment = {
    mode: "serial" as const,
    key: ({ environmentId }: { readonly environmentId: string }) => environmentId,
  };
  return {
    /** The environment's Board, kept current by the operations the server sends. */
    board: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:board:live",
      tag: WS_METHODS.boardSubscribe,
      // `scan` emits its seed first; skipping it keeps the Board "loading" until the snapshot.
      transform: (items) =>
        items.pipe(
          Stream.scan(() => EMPTY_BOARD, reduceBoardStream),
          Stream.filter((board) => board !== EMPTY_BOARD),
        ),
    }),
    /** Applies operations to the Board. The result says which of them changed it. */
    apply: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:board:apply",
      tag: WS_METHODS.boardApply,
      scheduler,
      concurrency: serialPerEnvironment,
    }),
    /**
     * R13: the provider threads and turns of a Box's chat, which carry its tokens, cost, tool
     * uses and duration. Only those slices are asked for, and again when the chat does
     * something, so the numbers move while the chat works and nothing is polled.
     */
    chatUsage: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:board:chat-usage",
      tag: ORCHESTRATION_V2_WS_METHODS.getThreadProjection,
      refreshTrigger: ({ environmentId, input }) =>
        options.chatActivity(environmentId, input.threadId),
    }),
    /** R15: brings existing chats onto the Board, each as a Box. */
    addChats: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:board:add-chats",
      tag: WS_METHODS.boardAddChats,
      scheduler,
      concurrency: serialPerEnvironment,
    }),
  };
}
