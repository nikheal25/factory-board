import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type PointerEvent as ReactPointerEvent, useRef } from "react";

import { type BoardGesture, selectBoardViewport, useBoardStore } from "./boardStore";

// A press that moves less than this is a click, so opening a Box's chat does not nudge the Box.
const DRAG_THRESHOLD_PX = 4;

/** Marks a control inside a draggable thing: a press on it uses the control and starts no drag. */
export const BOARD_CONTROL_PROPS = { "data-board-control": "" } as const;

/**
 * Drags a thing on the Board with the pointer. `begin` returns the gesture at no distance, or
 * null when nothing may move; `commit` gets the gesture at the drop and sends the change. While
 * the pointer moves only the store's gesture changes, so only the dragged things redraw.
 */
export function useBoardPointerDrag(
  environmentId: EnvironmentId,
  options: {
    readonly begin: () => BoardGesture | null;
    /** Called once, at the drop. Read the thing's place then: it may have changed since the press. */
    readonly commit: (gesture: BoardGesture) => void;
  },
) {
  const stopListening = useRef<(() => void) | null>(null);
  const dragged = useRef(false);

  return {
    handlers: {
      onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
        // A second finger on a thing whose press is still followed starts nothing of its own.
        if (stopListening.current !== null) return;
        dragged.current = false;
        if (event.button !== 0 || !(event.target instanceof Element)) return;
        // React also sends presses inside a popup here, when the popup was opened from the thing.
        if (!event.currentTarget.contains(event.target)) return;
        // A control inside the thing is used, not dragged. A control that is itself the thing
        // dragged, as the handle a Line is drawn from is, starts its own drag.
        const control = event.target.closest("[data-board-control]");
        if (control !== null && control !== event.currentTarget) return;
        const base = options.begin();
        if (base === null) return;
        const { pointerId, clientX: startX, clientY: startY } = event;
        const view = event.currentTarget.ownerDocument.defaultView;
        if (view === null) return;
        let moved = false;

        const finish = (commit: boolean) => {
          stopListening.current?.();
          if (!moved) return;
          dragged.current = true;
          const { gesture, setGesture } = useBoardStore.getState();
          // The change is added to the Board in the same update that ends the gesture, so the
          // thing does not jump back for a frame.
          if (commit && gesture !== null) options.commit(gesture);
          setGesture(null);
        };
        const onMove = (moveEvent: PointerEvent) => {
          if (moveEvent.pointerId !== pointerId) return;
          // The button was let go where no pointerup reached this window.
          if (moveEvent.buttons === 0) {
            finish(true);
            return;
          }
          const dx = moveEvent.clientX - startX;
          const dy = moveEvent.clientY - startY;
          const state = useBoardStore.getState();
          if (!moved) {
            if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
            // The Board follows one drag at a time: a second pointer's drag would overwrite it.
            if (state.gesture !== null) {
              stopListening.current?.();
              return;
            }
          }
          moved = true;
          const { zoom } = selectBoardViewport(environmentId)(state);
          state.setGesture({ ...base, dx: dx / zoom, dy: dy / zoom });
        };
        const onUp = (upEvent: PointerEvent) => {
          if (upEvent.pointerId === pointerId) finish(true);
        };
        const onCancel = (cancelEvent: PointerEvent) => {
          if (cancelEvent.pointerId === pointerId) finish(false);
        };
        // On the window for the length of the press: a fast pointer leaves the thing before the
        // thing has caught up with it, and the thing itself would then never hear the drop.
        view.addEventListener("pointermove", onMove);
        view.addEventListener("pointerup", onUp);
        view.addEventListener("pointercancel", onCancel);
        stopListening.current = () => {
          stopListening.current = null;
          view.removeEventListener("pointermove", onMove);
          view.removeEventListener("pointerup", onUp);
          view.removeEventListener("pointercancel", onCancel);
        };
      },
    },
    /**
     * True once after a drag, for the click a browser may send to the thing that was dragged:
     * that click ends a drag and must not open anything. A click made with the keyboard
     * (`detail` 0) is never that click.
     */
    consumeDragClick: (click: { readonly detail: number }) => {
      const wasDragged = dragged.current;
      dragged.current = false;
      return wasDragged && click.detail !== 0;
    },
  };
}
