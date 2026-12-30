import type { Board, BoardOperation } from "@t3tools/contracts/board";
import { applyBoardOperations } from "@t3tools/shared/board";

// What a client shows is the server's Board plus the client's own changes that the server has not
// sent back yet. Without them a moved Box would jump back to where it was until the answer came.

/** Operations this client sent. */
export interface PendingBoardBatch {
  readonly id: string;
  readonly operations: ReadonlyArray<BoardOperation>;
  /**
   * Undefined until the server answers. Then the revision the server's Board had once it applied
   * the operations, which says whether this client's Board stream has brought them yet.
   */
  readonly revision: number | undefined;
}

/**
 * The batches still to show on top of the server's Board: those not answered, and those answered
 * that the stream has not brought. A batch is dropped once the server's Board is at its revision,
 * whichever of the answer and the stream comes first, so it never hides a newer change.
 */
export function unconfirmedBatches(
  server: Board,
  pending: ReadonlyArray<PendingBoardBatch>,
): ReadonlyArray<PendingBoardBatch> {
  return pending.filter(
    (batch) => batch.revision === undefined || server.revision < batch.revision,
  );
}

/**
 * The Board to draw: the server's, then this client's unconfirmed operations. With nothing
 * unconfirmed it is the server's Board itself, so nothing redraws.
 */
export function shownBoard(server: Board, pending: ReadonlyArray<PendingBoardBatch>): Board {
  let board = server;
  for (const batch of unconfirmedBatches(server, pending)) {
    board = applyBoardOperations(board, batch.operations).board;
  }
  return board;
}
