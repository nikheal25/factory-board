import type { Board, BoardStreamItem } from "@t3tools/contracts/board";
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
import { NO_BOX_CHAT_USAGE, reduceBoxChatUsage } from "./boardBox.logic.ts";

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
 * client with that client's atom runtime.
 */
export function createBoardEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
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
     * R13, R35: the usage of a Box's chat, which carries its tokens, cost, tool uses and
     * duration. The server sends what T3 Code holds once, then each change as T3 Code reports
     * it, so the numbers move while the chat works and nothing is read again or polled.
     */
    chatUsage: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:board:chat-usage",
      tag: WS_METHODS.boardSubscribeChatUsage,
      // As T3 Code's own thread subscription (state/orchestration.ts): nothing is sent for a
      // Box that is no longer drawn.
      idleTtlMs: 0,
      // `scan` emits its seed first; skipping it keeps the numbers empty until the snapshot.
      transform: (items) =>
        items.pipe(
          Stream.scan(() => NO_BOX_CHAT_USAGE, reduceBoxChatUsage),
          Stream.filter((usage) => usage !== NO_BOX_CHAT_USAGE),
        ),
    }),
    /**
     * R37: how a program on the server's machine reaches its Board, for what is offered to copy.
     * It is asked for when something to copy is shown, and is the same for as long as the
     * server runs.
     */
    commandLine: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:board:command-line",
      tag: WS_METHODS.boardCommandLine,
      staleTimeMs: Number.POSITIVE_INFINITY,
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
