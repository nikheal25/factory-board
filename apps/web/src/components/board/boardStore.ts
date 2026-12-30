import { type BoardViewport, INITIAL_BOARD_VIEWPORT } from "@t3tools/client-runtime/board/canvas";
import type { PendingBoardBatch } from "@t3tools/client-runtime/board/overlay";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { BoardBoxId, BoardSubCanvasId } from "@t3tools/contracts/board";
import { create } from "zustand";

/**
 * A pointer gesture that has not been dropped. It is kept out of the Board itself so that only
 * the things being moved redraw while the pointer moves, and nothing is sent until the drop.
 */
export type BoardGesture =
  | {
      readonly kind: "move";
      readonly boxIds: ReadonlySet<BoardBoxId>;
      readonly subCanvasId: BoardSubCanvasId | null;
      /** How far the things have been dragged, in Board units. */
      readonly dx: number;
      readonly dy: number;
    }
  | {
      readonly kind: "resize";
      readonly subCanvasId: BoardSubCanvasId;
      readonly dx: number;
      readonly dy: number;
    };

interface BoardStore {
  /** How each environment's Board is panned and zoomed on this client. Not shared: every client looks at its own part of the Board. */
  readonly viewports: Readonly<Record<string, BoardViewport>>;
  /** This client's operations the server has not sent back yet, per environment. */
  readonly pending: Readonly<Record<string, ReadonlyArray<PendingBoardBatch>>>;
  readonly gesture: BoardGesture | null;
  readonly setViewport: (
    environmentId: EnvironmentId,
    update: (viewport: BoardViewport) => BoardViewport,
  ) => void;
  readonly setPending: (
    environmentId: EnvironmentId,
    update: (pending: ReadonlyArray<PendingBoardBatch>) => ReadonlyArray<PendingBoardBatch>,
  ) => void;
  readonly setGesture: (gesture: BoardGesture | null) => void;
}

const NO_PENDING: ReadonlyArray<PendingBoardBatch> = [];

/** The Board page's client-only state: the view, unconfirmed changes and the gesture in progress. */
export const useBoardStore = create<BoardStore>((set) => ({
  viewports: {},
  pending: {},
  gesture: null,
  setViewport: (environmentId, update) =>
    set((state) => {
      const current = state.viewports[environmentId] ?? INITIAL_BOARD_VIEWPORT;
      const next = update(current);
      return next === current
        ? state
        : { viewports: { ...state.viewports, [environmentId]: next } };
    }),
  setPending: (environmentId, update) =>
    set((state) => {
      const current = state.pending[environmentId] ?? NO_PENDING;
      const next = update(current);
      return next === current ? state : { pending: { ...state.pending, [environmentId]: next } };
    }),
  setGesture: (gesture) => set({ gesture }),
}));

/** The viewport of an environment's Board on this client. */
export const selectBoardViewport =
  (environmentId: EnvironmentId) =>
  (state: BoardStore): BoardViewport =>
    state.viewports[environmentId] ?? INITIAL_BOARD_VIEWPORT;

/** This client's unconfirmed operations on an environment's Board. */
export const selectBoardPending =
  (environmentId: EnvironmentId) =>
  (state: BoardStore): ReadonlyArray<PendingBoardBatch> =>
    state.pending[environmentId] ?? NO_PENDING;

type MoveGesture = Extract<BoardGesture, { readonly kind: "move" }>;

/** The move a Box is part of right now, or null. Its `dx` and `dy` say how far it has gone. */
export function boxMoveGesture(gesture: BoardGesture | null, id: BoardBoxId): MoveGesture | null {
  return gesture?.kind === "move" && gesture.boxIds.has(id) ? gesture : null;
}

/** The gesture a Sub-canvas is part of right now, or null. */
export function subCanvasGesture(
  gesture: BoardGesture | null,
  id: BoardSubCanvasId,
): BoardGesture | null {
  return gesture !== null && gesture.subCanvasId === id ? gesture : null;
}
