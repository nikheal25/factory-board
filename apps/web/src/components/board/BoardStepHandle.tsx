import { boardSteps } from "@t3tools/client-runtime/board/canvas";
import { stepName } from "@t3tools/client-runtime/board/lines";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { BoardBox, BoardStep, BoardStepId } from "@t3tools/contracts/board";
import { beginsFlow, isBoardBox } from "@t3tools/shared/board";
import { T, useGT } from "gt-react";
import { type ReactNode, useState } from "react";

import { cn } from "../../lib/utils";
import { textDirection } from "../../textDirection";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemDetail,
  MenuItemLabel,
  MenuPopup,
  MenuTrigger,
} from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { BoardId, type BoardIdOwner } from "./BoardId";
import { useShownBoard } from "./useBoard";
import { BOARD_CONTROL_PROPS } from "./useBoardPointerDrag";
import { useDrawLine, useLineDrag } from "./useBoardSteps";

/**
 * The controls of a step: its id (R48), then `children`. They lie over the step, and show and take
 * presses only while the pointer or focus is on it, so the step carries `group/step`. `className`
 * places them.
 */
export function BoardStepControls(props: {
  readonly id: BoardStepId;
  readonly what: BoardIdOwner;
  readonly className: string;
  readonly children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "pointer-events-none absolute flex w-max items-center rounded-md bg-card opacity-0 group-focus-within/step:pointer-events-auto group-focus-within/step:opacity-100 group-hover/step:pointer-events-auto group-hover/step:opacity-100",
        props.className,
      )}
    >
      <BoardId id={props.id} what={props.what} />
      {props.children}
    </div>
  );
}

/** Returns what a step is called where a Line names it: its own words, or its kind when it has none. */
export function useStepLabel() {
  const gt = useGT();
  return (step: BoardBox | BoardStep): string => {
    const name = stepName(step);
    if (name !== "") return name;
    if (isBoardBox(step)) return gt`Empty Box`;
    switch (step.kind) {
      case "check":
        return gt`Check`;
      case "humanApproval":
        return gt`Human approval`;
      case "start":
        return gt`Start`;
      case "trigger":
        return gt`Trigger`;
    }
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
  const joined = new Set(
    board?.lines.filter((line) => line.from === props.from).map((line) => line.to),
  );
  const targets = (board === null ? [] : boardSteps(board)).filter(
    (step) => step.id !== props.from && !beginsFlow(step) && !joined.has(step.id),
  );
  const subCanvasNames = new Map(
    board?.subCanvases.map((subCanvas) => [subCanvas.id, subCanvas.name.trim()]),
  );
  return (
    <MenuGroup>
      <MenuGroupLabel>
        <T>Draw a Line to</T>
      </MenuGroupLabel>
      {targets.length === 0 ? (
        <MenuItem disabled>
          <T>No step a Line can go to</T>
        </MenuItem>
      ) : (
        targets.map((step) => {
          const name = label(step);
          const subCanvasName =
            step.subCanvasId === null ? "" : (subCanvasNames.get(step.subCanvasId) ?? "");
          return (
            <SharedTooltipTrigger
              key={step.id}
              label={
                <div className="flex flex-col gap-0.5 text-muted-foreground">
                  <span className="text-foreground" dir={textDirection(name)}>
                    {name}
                  </span>
                  {subCanvasName === "" ? null : (
                    <span dir={textDirection(subCanvasName)}>{subCanvasName}</span>
                  )}
                </div>
              }
              render={<MenuItem onClick={() => props.onChoose(step.id)} />}
              side="right"
            >
              <MenuItemLabel dir={textDirection(name)}>{name}</MenuItemLabel>
              {subCanvasName === "" ? null : (
                <MenuItemDetail>
                  <span className="block max-w-28 truncate" dir={textDirection(subCanvasName)}>
                    {subCanvasName}
                  </span>
                </MenuItemDetail>
              )}
            </SharedTooltipTrigger>
          );
        })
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
  /** The step's kind and name, so a screen reader tells one step's handle from another's. */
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
      <SharedTooltipTrigger
        label={gt`Draw a Line. Drag to another step, or press to choose one.`}
        render={
          <MenuTrigger
            render={
              <button
                {...BOARD_CONTROL_PROPS}
                {...drag.handlers}
                aria-label={gt`Draw a Line from ${{ name }}. Drag to another step, or press to choose one.`}
                className="absolute top-1/2 -right-2 size-4 -translate-y-1/2 cursor-crosshair touch-none rounded-full border-2 border-primary bg-background opacity-0 outline-none group-focus-within/step:opacity-100 group-hover/step:opacity-100 focus-visible:bg-primary focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-background focus-visible:ring-inset data-popup-open:opacity-100"
                type="button"
                onClick={(event) => {
                  if (!drag.consumeDragClick(event)) setOpen(true);
                }}
              />
            }
          />
        }
        side="right"
      />
      <MenuPopup align="start" className="max-w-72" side="right">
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
