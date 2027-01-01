import { boardSteps } from "@t3tools/client-runtime/board/canvas";
import { stepName } from "@t3tools/client-runtime/board/lines";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { BoardBox, BoardStep, BoardStepId } from "@t3tools/contracts/board";
import { isBoardBox } from "@t3tools/shared/board";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { textDirection } from "../../textDirection";
import { Menu, MenuGroup, MenuGroupLabel, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { useShownBoard } from "./useBoard";
import { BOARD_CONTROL_PROPS } from "./useBoardPointerDrag";
import { useDrawLine, useLineDrag } from "./useBoardSteps";

// What a step is called in a list of steps: its own words, or its kind when it has none.
function useStepLabel() {
  const gt = useGT();
  return (step: BoardBox | BoardStep): string => {
    const name = stepName(step);
    if (name !== "") return name;
    if (isBoardBox(step)) return gt`Empty Box`;
    return step.kind === "check"
      ? gt`Check`
      : step.kind === "humanApproval"
        ? gt`Human approval`
        : gt`Start`;
  };
}

// The list is only read while the menu is open, so a closed handle does not redraw on a change
// to any other step.
function LineTargets(props: {
  readonly environmentId: EnvironmentId;
  readonly from: BoardStepId;
  readonly onChoose: (to: BoardStepId) => void;
}) {
  const board = useShownBoard(props.environmentId);
  const label = useStepLabel();
  // A Start begins a flow, so no Line points to one.
  const targets = (board === null ? [] : boardSteps(board)).filter(
    (step) => step.id !== props.from && (isBoardBox(step) || step.kind !== "start"),
  );
  return (
    <MenuGroup>
      <MenuGroupLabel>
        <T>Draw a Line to</T>
      </MenuGroupLabel>
      {targets.length === 0 ? (
        <MenuItem disabled>
          <T>No other step on the Board</T>
        </MenuItem>
      ) : (
        targets.map((step) => (
          <MenuItem key={step.id} onClick={() => props.onChoose(step.id)}>
            <span className="truncate" dir={textDirection(label(step))}>
              {label(step)}
            </span>
          </MenuItem>
        ))
      )}
    </MenuGroup>
  );
}

/**
 * The handle on a step's right edge that Lines are drawn from (R10): drag it onto another step,
 * as in the design, or press it to pick the step from a list, which is the keyboard's way.
 */
export function BoardStepHandle(props: {
  readonly environmentId: EnvironmentId;
  readonly stepId: BoardStepId;
  /** The step's own label, so a screen reader tells one step's handle from another's. */
  readonly name: string;
}) {
  const { environmentId, stepId, name } = props;
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const drawLine = useDrawLine(environmentId);
  const drag = useLineDrag(environmentId, stepId, true);
  return (
    // The handle opens its list itself, on a click that did not end a drag. The menu's own
    // opening on a press is not taken, because a press on the handle is how a drag begins.
    <Menu
      open={open}
      onOpenChange={(next) => {
        if (!next) setOpen(false);
      }}
    >
      <MenuTrigger
        render={
          <button
            {...BOARD_CONTROL_PROPS}
            {...drag.handlers}
            aria-label={gt`Draw a Line from ${{ name }}. Drag to another step, or press to choose one.`}
            className="absolute top-1/2 -right-2 size-4 -translate-y-1/2 cursor-crosshair touch-none rounded-full border-2 border-primary bg-background opacity-0 outline-none group-focus-within/step:opacity-100 group-hover/step:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-popup-open:opacity-100"
            type="button"
            onClick={(event) => {
              if (!drag.consumeDragClick(event)) setOpen(true);
            }}
          />
        }
      />
      <MenuPopup align="start" side="right">
        {open ? (
          <LineTargets
            environmentId={environmentId}
            from={stepId}
            onChoose={(to) => drawLine(stepId, to)}
          />
        ) : null}
      </MenuPopup>
    </Menu>
  );
}
