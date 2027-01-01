import { useAtomValue } from "@effect/atom-react";
import { shownBoard, unconfirmedBatches } from "@t3tools/client-runtime/board/overlay";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { subCanvasLocations, subCanvasSelectedProject } from "@t3tools/client-runtime/board/canvas";
import { stepName } from "@t3tools/client-runtime/board/lines";
import { type EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type {
  Board,
  BoardBoxId,
  BoardEditOperation,
  BoardRun,
  BoardSubCanvasId,
} from "@t3tools/contracts/board";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react";

import { randomUUID } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { boardEnvironment, boardRunsAtom } from "../../state/board";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { toastManager } from "../ui/toast";
import { selectBoardPending, useBoardStore } from "./boardStore";

const boardAtom = (environmentId: EnvironmentId) =>
  boardEnvironment.board({ environmentId, input: {} });

const selectBoard = (result: AsyncResult.AsyncResult<Board, unknown>): Board | null =>
  AsyncResult.getOrElse(result, () => null);

/**
 * The Board to draw for an environment: the server's with this client's unconfirmed changes on
 * top. Null until the server has sent it.
 */
export function useShownBoard(environmentId: EnvironmentId): Board | null {
  const server = useAtomValue(boardAtom(environmentId), selectBoard);
  const pending = useBoardStore(selectBoardPending(environmentId));
  return server === null ? null : shownBoard(server, pending);
}

/**
 * The Board as it is drawn right now, for an event handler that needs more of the Board than the
 * thing it belongs to. Reading it in the handler keeps that thing from redrawing on every change.
 */
export function readShownBoard(environmentId: EnvironmentId): Board | null {
  const server = selectBoard(appAtomRegistry.get(boardAtom(environmentId)));
  return server === null
    ? null
    : shownBoard(server, selectBoardPending(environmentId)(useBoardStore.getState()));
}

/**
 * The Board as the server last sent it, without this client's unconfirmed changes: what a handler
 * reads when it must act only on what the server has accepted.
 */
export function readServerBoard(environmentId: EnvironmentId): Board | null {
  return selectBoard(appAtomRegistry.get(boardAtom(environmentId)));
}

/**
 * R33: the history of every Sub-canvas, as the server last sent it (`boardRunsAtom`). A component
 * that reads it redraws when a run starts or a Box gets its chat, so read it only in what is
 * drawn for a moment, such as an open history.
 */
export function useBoardRuns(environmentId: EnvironmentId): ReadonlyArray<BoardRun> {
  return useAtomValue(boardRunsAtom(environmentId));
}

// A text read off the Board as it is drawn. The component redraws when the text changes, through
// the server's Board or through this client's unconfirmed changes, and on no other change.
function useShownBoardText(environmentId: EnvironmentId, read: (board: Board) => string): string {
  const pendingOf = selectBoardPending(environmentId);
  const text = (server: Board | null, pending: ReturnType<typeof pendingOf>) =>
    server === null ? "" : read(shownBoard(server, pending));
  useAtomValue(boardAtom(environmentId), (result) =>
    text(selectBoard(result), pendingOf(useBoardStore.getState())),
  );
  return useBoardStore((state) => text(readServerBoard(environmentId), pendingOf(state)));
}

/**
 * R33: the name of each Box on the Board, by its id, for naming the chats of a history while it
 * is open. It follows every change to the Board, so use it only in what is drawn for a moment.
 */
export function useBoxNames(environmentId: EnvironmentId): ReadonlyMap<BoardBoxId, string> {
  const board = useShownBoard(environmentId);
  const names = new Map<BoardBoxId, string>();
  for (const box of board?.boxes ?? []) {
    const name = stepName(box);
    // A Box with nothing written has no name to go by.
    if (name !== "") names.set(box.id, name);
  }
  return names;
}

/**
 * R32: where a Sub-canvas is: the project picked for it and the locations of its Boxes, each
 * once (`subCanvasLocations`). The component that shows them redraws only when they change, not
 * on every change to the Board.
 */
export function useSubCanvasLocations(
  environmentId: EnvironmentId,
  id: BoardSubCanvasId,
): ReadonlyArray<ProjectId> {
  // A project id has no line break in it, so the ids are told apart again below.
  const joined = useShownBoardText(environmentId, (board) =>
    subCanvasLocations(board, id).join("\n"),
  );
  return joined === "" ? [] : joined.split("\n").map((location) => ProjectId.make(location));
}

/**
 * R32: the project a Sub-canvas's dropdown shows as the selected one, or null when the
 * Sub-canvas and its Boxes are not all in one project (`subCanvasSelectedProject`).
 */
export function useSubCanvasSelectedProject(
  environmentId: EnvironmentId,
  id: BoardSubCanvasId,
): ProjectId | null {
  const selected = useShownBoardText(
    environmentId,
    (board) => subCanvasSelectedProject(board, id) ?? "",
  );
  return selected === "" ? null : ProjectId.make(selected);
}

/** Whether this connection may change the Board. */
export function useCanEditBoard(environmentId: EnvironmentId): boolean {
  return useAtomValue(boardEnvironment.apply.permissionAtom(environmentId));
}

/**
 * Returns the function that changes the Board. The change shows at once and is sent to the
 * server; if the server refuses it, it is taken back and the owner is told. The promise resolves
 * to which operations changed the Board, or null when the request failed.
 */
export function useApplyBoard(environmentId: EnvironmentId) {
  const gt = useGT();
  const m = useMessages();
  const send = useOrchestrationCommand(boardEnvironment.apply, { reportFailure: false });
  return async (
    operations: ReadonlyArray<BoardEditOperation>,
  ): Promise<ReadonlyArray<boolean> | null> => {
    if (operations.length === 0) return [];
    const { setPending } = useBoardStore.getState();
    const id = randomUUID();
    setPending(environmentId, (pending) => [...pending, { id, operations, revision: undefined }]);
    const result = await send({ environmentId, input: { operations } });
    const server = readServerBoard(environmentId);
    setPending(environmentId, (pending) => {
      const answered =
        result._tag === "Success"
          ? pending.map((batch) =>
              batch.id === id ? { ...batch, revision: result.value.revision } : batch,
            )
          : pending.filter((batch) => batch.id !== id);
      return server === null ? answered : unconfirmedBatches(server, answered);
    });
    if (result._tag === "Success") return result.value.applied;
    toastManager.add({
      type: "error",
      title: gt`The Board could not be changed`,
      description:
        thrownErrorMessage(squashAtomCommandFailure(result), m) ??
        gt`Check the connection and try again.`,
    });
    return null;
  };
}
