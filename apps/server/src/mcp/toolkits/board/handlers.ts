import type { BoardStorageError } from "@t3tools/contracts/board";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";

import * as BoardService from "../../../board/BoardService.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { BoardToolkit } from "./tools.ts";

const toFailure = (error: BoardStorageError) =>
  new OrchestratorMcpFailure({ code: "orchestration_error", message: error.message });

/**
 * Answers the Board tools from the same service the web client's requests go to. Changing the
 * Board needs the broadest access, as `t3_workflow` does (../workflow/handlers.ts): a Box and a
 * Trigger's `gateScript` run for the owner in modes the operations pick.
 */
export const layer = McpToolAccess.toLayer(BoardToolkit, {
  t3_board_read: McpToolAccess.reads(() =>
    BoardService.BoardService.pipe(
      Effect.flatMap((boards) => boards.read),
      Effect.map((board) => ({ board })),
      Effect.mapError(toFailure),
    ),
  ),
  t3_board_apply: McpToolAccess.writesOwnerWork(
    "change this environment's Board",
    ({ operations }) =>
      BoardService.BoardService.pipe(
        Effect.flatMap((boards) => boards.apply(operations)),
        Effect.mapError(toFailure),
      ),
  ),
});
