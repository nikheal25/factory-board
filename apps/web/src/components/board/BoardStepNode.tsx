import { useAtomValue } from "@effect/atom-react";
import { stepSize } from "@t3tools/client-runtime/board/canvas";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  BoardCheck,
  BoardDelivery,
  BoardHook,
  BoardHumanApproval,
  BoardStart,
  BoardStep,
  BoardStepId,
} from "@t3tools/contracts/board";
import { BOARD_HUMAN_APPROVAL } from "@t3tools/shared/board";
import { T, useGT, useLocale, useMessages } from "gt-react";
import { ClockIcon, PencilIcon, Trash2Icon } from "lucide-react";
import { memo, type ReactNode } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import ChatMarkdown from "../ChatMarkdown";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { textDirection } from "../../textDirection";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { hookWaitsFor } from "./boardHook.logic";
import { BoardStepHandle } from "./BoardStepHandle";
import { stepMoveGesture, useBoardStore } from "./boardStore";
import { BOARD_CONTROL_PROPS } from "./useBoardPointerDrag";
import { useRemoveStep, useRunBoard, useStepMove } from "./useBoardSteps";

interface StepNodeProps<Step extends BoardStep> {
  readonly environmentId: EnvironmentId;
  readonly step: Step;
  readonly canEdit: boolean;
  /** What `stepDeliveries` gives for this step. */
  readonly arriving: BoardDelivery | undefined;
  readonly failed: BoardDelivery | undefined;
  /** Opens the dialog that edits this step. Keep its identity stable across renders. */
  readonly onEdit: (id: BoardStepId) => void;
}

// What every step that is not a Box shares: its place, its drag, moving with the arrow keys
// while it has focus, Enter opening its editor as on a Box, and the handle Lines are drawn from.
function StepFrame(props: {
  readonly environmentId: EnvironmentId;
  readonly step: BoardStep;
  readonly canEdit: boolean;
  readonly label: string;
  readonly onEdit: ((id: BoardStepId) => void) | null;
  readonly className: string;
  readonly children: ReactNode;
}) {
  const { environmentId, step, canEdit } = props;
  const move = useBoardStore((state) => stepMoveGesture(state.gesture, step.id));
  const { drag, onMoveKey } = useStepMove(environmentId, step, canEdit);
  return (
    <article
      aria-label={props.label}
      className={cn(
        "group/step absolute touch-none outline-none select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        canEdit && "cursor-grab",
        move !== null && "z-10 cursor-grabbing",
        props.className,
      )}
      data-board-item=""
      style={{ left: step.x + (move?.dx ?? 0), top: step.y + (move?.dy ?? 0), ...stepSize(step) }}
      tabIndex={canEdit ? 0 : undefined}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key !== "Enter" || props.onEdit === null) return onMoveKey(event);
        event.preventDefault();
        props.onEdit(step.id);
      }}
      {...drag.handlers}
    >
      {props.children}
      {canEdit ? (
        <BoardStepHandle environmentId={environmentId} name={props.label} stepId={step.id} />
      ) : null}
    </article>
  );
}

// The edit and remove controls of a step, shown while the pointer or focus is on it. `name` is
// the step's own label, so a screen reader tells one step's controls from another's.
function StepControls(props: {
  readonly environmentId: EnvironmentId;
  readonly step: BoardStep;
  readonly name: string;
  readonly onEdit: ((id: BoardStepId) => void) | null;
  readonly className: string;
}) {
  const gt = useGT();
  const removeStep = useRemoveStep(props.environmentId);
  const { onEdit, step, name } = props;
  return (
    <div
      className={cn(
        "flex items-center opacity-0 group-focus-within/step:opacity-100 group-hover/step:opacity-100",
        props.className,
      )}
    >
      {onEdit === null ? null : (
        <SharedTooltipTrigger
          label={gt`Edit`}
          render={
            <Button
              {...BOARD_CONTROL_PROPS}
              aria-label={gt`Edit ${{ name }}`}
              size="icon-xs"
              variant="ghost"
              onClick={() => onEdit(step.id)}
            >
              <PencilIcon />
            </Button>
          }
        />
      )}
      <SharedTooltipTrigger
        label={gt`Remove`}
        render={
          <Button
            {...BOARD_CONTROL_PROPS}
            aria-label={gt`Remove ${{ name }}`}
            size="icon-xs"
            variant="ghost-destructive"
            onClick={() => void removeStep(step.id)}
          >
            <Trash2Icon />
          </Button>
        }
      />
    </div>
  );
}

/**
 * A Check (R11), drawn as the design's diamond with its question. It shows "checking" while the
 * LLM call is out, then the answer the call gave and its reason. A call that failed, or did not
 * say yes or no, shows as failed: it is never shown as a yes or a no.
 */
export const BoardCheckNode = memo(function BoardCheckNode(props: StepNodeProps<BoardCheck>) {
  const { environmentId, step, canEdit, arriving, failed } = props;
  const gt = useGT();
  const checking = arriving !== undefined;
  const answer = step.last?.answer;
  const shown = checking
    ? gt`checking`
    : answer === "yes"
      ? gt`yes`
      : answer === "no"
        ? gt`no`
        : answer === "failed" || failed !== undefined
          ? gt`failed`
          : null;
  const reason = checking ? null : (failed?.failed ?? step.last?.reason ?? null);
  const isFailed = !checking && (answer === "failed" || failed !== undefined);
  const label = gt`Check: ${{ question: step.question }}`;
  return (
    <StepFrame
      canEdit={canEdit}
      className="grid place-items-center text-center"
      environmentId={environmentId}
      label={label}
      step={step}
      onEdit={canEdit ? props.onEdit : null}
    >
      <span
        aria-hidden
        className={cn(
          "absolute inset-4 rotate-45 rounded-lg border bg-card shadow-xs",
          checking
            ? "border-primary motion-safe:animate-status-pulse"
            : isFailed
              ? "border-destructive/70"
              : answer === undefined
                ? "border-border"
                : "border-primary/50",
        )}
      />
      <span className="relative flex max-w-[4.75rem] flex-col text-xs leading-tight font-semibold">
        <span className="line-clamp-3" dir={textDirection(step.question)}>
          {step.question}
        </span>
        {shown === null ? null : (
          <span
            className={cn("text-2xs", isFailed ? "text-destructive-foreground" : "text-primary")}
          >
            {shown}
          </span>
        )}
      </span>
      {reason === null || reason === "" ? null : (
        // The reason is cut to fit under the step; T3 Code's tooltip shows all of it.
        <SharedTooltipTrigger
          label={reason}
          render={
            <p
              className={cn(
                "absolute top-full left-1/2 line-clamp-3 w-52 -translate-x-1/2 text-2xs leading-snug",
                isFailed ? "text-destructive-foreground" : "text-muted-foreground",
              )}
              dir={textDirection(reason)}
            />
          }
        >
          {reason}
        </SharedTooltipTrigger>
      )}
      {canEdit ? (
        <StepControls
          className="absolute -top-3 left-1/2 -translate-x-1/2"
          environmentId={environmentId}
          name={label}
          step={step}
          onEdit={props.onEdit}
        />
      ) : null}
    </StepFrame>
  );
});

/**
 * A Human approval (R12): the step where the owner is required. It shows whether an OUTPUT has
 * reached it, is waiting for him, or how he answered, and the OUTPUT he is asked about. The
 * question is T3 Code's own workflow question, which T3 Code also shows in its Workflows inbox;
 * Approve and No here answer that same question with T3 Code's `workflows.answer`.
 */
export const BoardHumanApprovalNode = memo(function BoardHumanApprovalNode(
  props: StepNodeProps<BoardHumanApproval>,
) {
  const { environmentId, step, canEdit, arriving, failed } = props;
  const gt = useGT();
  const m = useMessages();
  const canAnswer = useAtomValue(
    serverEnvironment.answerWorkflowQuestion.permissionAtom(environmentId),
  );
  const answer = useAtomCommand(serverEnvironment.answerWorkflowQuestion, {
    label: "board human approval",
    reportFailure: false,
  });
  const waiting = arriving !== undefined;
  const runId = arriving?.workflowRunId;
  const label = gt`Human approval: ${{ text: step.text }}`;
  const answerWith = async (choice: string) => {
    if (runId === undefined) return;
    const result = await answer({
      environmentId,
      input: { runId, name: BOARD_HUMAN_APPROVAL.question, choice },
    });
    if (result._tag === "Success") return;
    toastManager.add({
      type: "error",
      title: gt`The Human approval was not recorded`,
      description:
        thrownErrorMessage(squashAtomCommandFailure(result), m) ??
        gt`Check the connection and try again.`,
    });
  };
  return (
    <StepFrame
      canEdit={canEdit}
      className={cn(
        // The tint lies over the card's own colour, so what is under the step does not show.
        "flex flex-col gap-1.5 rounded-xl border bg-card bg-linear-to-b from-warning/4 to-warning/4 px-2.5 py-2 shadow-xs",
        waiting ? "border-warning ring-3 ring-warning/20" : "border-warning/40",
        (failed !== undefined || step.no === true) && !waiting && "border-destructive/60",
      )}
      environmentId={environmentId}
      label={label}
      step={step}
      onEdit={canEdit ? props.onEdit : null}
    >
      <div className="flex h-5 items-center gap-1.5">
        {waiting ? (
          <Badge variant="warning">
            <T>Waiting</T>
          </Badge>
        ) : failed !== undefined ? (
          <Badge variant="error">
            <T>Failed</T>
          </Badge>
        ) : step.approved ? (
          <Badge variant="success">
            <T>Approved</T>
          </Badge>
        ) : step.no === true ? (
          <Badge variant="error">
            <T>No</T>
          </Badge>
        ) : (
          <Badge variant="secondary">
            <T>Not reached</T>
          </Badge>
        )}
        <span className="flex-1" />
        {canEdit ? (
          <StepControls
            className=""
            environmentId={environmentId}
            name={label}
            step={step}
            onEdit={props.onEdit}
          />
        ) : null}
      </div>
      <p
        className={cn(
          "text-sm leading-snug font-medium",
          // The buttons, the failure or what No did takes the second line's room.
          waiting || failed !== undefined || step.no === true ? "line-clamp-1" : "line-clamp-2",
        )}
        dir={textDirection(step.text)}
      >
        {step.text}
      </p>
      {waiting ? (
        <div className="flex items-center gap-1" {...BOARD_CONTROL_PROPS}>
          <Button
            disabled={!canAnswer || runId === undefined}
            size="xs"
            onClick={() => void answerWith(BOARD_HUMAN_APPROVAL.choice)}
          >
            <T>Approve</T>
          </Button>
          <Button
            disabled={!canAnswer || runId === undefined}
            size="xs"
            variant="outline"
            onClick={() => void answerWith(BOARD_HUMAN_APPROVAL.no)}
          >
            <T>No</T>
          </Button>
          <span className="flex-1" />
          <Popover>
            <PopoverTrigger render={<Button size="xs" variant="ghost" />}>
              <T>OUTPUT</T>
            </PopoverTrigger>
            <PopoverPopup align="start" aria-label={gt`The OUTPUT to approve`} width="md">
              <div
                className="max-h-72 overflow-y-auto text-sm select-text"
                dir={textDirection(arriving.text)}
              >
                {/* R9: the OUTPUT is a chat's final response, so it is shown as T3 Code shows one. */}
                <ChatMarkdown cwd={undefined} text={arriving.text} />
              </div>
            </PopoverPopup>
          </Popover>
        </div>
      ) : failed?.failed !== undefined ? (
        <SharedTooltipTrigger
          label={failed.failed}
          render={<p className="line-clamp-2 text-2xs leading-snug text-destructive-foreground" />}
        >
          {failed.failed}
        </SharedTooltipTrigger>
      ) : step.no === true ? (
        <p className="text-2xs leading-snug text-muted-foreground">
          <T>The flow stopped here.</T>
        </p>
      ) : null}
    </StepFrame>
  );
});

/**
 * A Start, as in the design: the step a flow is started from by hand (R20). Run sends along its
 * Lines, so the steps after it start.
 */
export const BoardStartNode = memo(function BoardStartNode(props: StepNodeProps<BoardStart>) {
  const { environmentId, step, canEdit } = props;
  const gt = useGT();
  const { runStart } = useRunBoard(environmentId);
  return (
    <StepFrame
      canEdit={canEdit}
      className="flex items-center gap-2 rounded-full border border-border bg-card ps-3 pe-2 shadow-xs"
      environmentId={environmentId}
      label={gt`Start`}
      step={step}
      onEdit={null}
    >
      <ClockIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate text-sm font-semibold">
        <T>Manual start</T>
      </span>
      {canEdit ? (
        <>
          <SharedTooltipTrigger
            label={gt`Run the steps after this now, in new chats`}
            render={
              <Button
                {...BOARD_CONTROL_PROPS}
                size="xs"
                variant="outline"
                onClick={() => void runStart(step.id)}
              >
                <T>Run</T>
              </Button>
            }
          />
          <StepControls
            className="absolute end-3 -top-6"
            environmentId={environmentId}
            name={gt`Start`}
            step={step}
            onEdit={null}
          />
        </>
      ) : null}
    </StepFrame>
  );
});

/**
 * R39: a Hook, drawn as the design draws a Start that has one: its name, what it waits for when
 * pointed at, "Paused" while it starts nothing by itself, and a Run that starts its steps by hand.
 * R38: what it starts is where its Lines lead.
 */
export const BoardHookNode = memo(function BoardHookNode(props: StepNodeProps<BoardHook>) {
  const { environmentId, step, canEdit } = props;
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { runHook } = useRunBoard(environmentId);
  const waitsFor = hookWaitsFor(step.trigger, timestampFormat, messages, locale);
  return (
    <StepFrame
      canEdit={canEdit}
      className="flex items-center gap-2 rounded-full border border-border bg-card ps-3 pe-2 shadow-xs"
      environmentId={environmentId}
      label={gt`Hook ${{ name: step.name }}: ${{ waitsFor }}`}
      step={step}
      onEdit={canEdit ? props.onEdit : null}
    >
      <ClockIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <SharedTooltipTrigger
        label={waitsFor}
        render={
          <span
            className="min-w-0 flex-1 truncate text-sm font-semibold"
            dir={textDirection(step.name)}
          >
            {step.name}
          </span>
        }
      />
      {step.paused ? (
        <Badge variant="secondary">
          <T>Paused</T>
        </Badge>
      ) : null}
      {canEdit ? (
        <>
          <SharedTooltipTrigger
            label={gt`Run the steps after this now, in new chats`}
            render={
              <Button
                {...BOARD_CONTROL_PROPS}
                size="xs"
                variant="outline"
                onClick={() => void runHook(step.id)}
              >
                <T>Run</T>
              </Button>
            }
          />
          <StepControls
            className="absolute end-3 -top-6"
            environmentId={environmentId}
            name={step.name}
            step={step}
            onEdit={props.onEdit}
          />
        </>
      ) : null}
    </StepFrame>
  );
});
