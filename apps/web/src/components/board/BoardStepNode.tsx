import { useAtomValue } from "@effect/atom-react";
import { stepSize } from "@t3tools/client-runtime/board/canvas";
import { boardTriggerTypeTitle, triggerNotWatched } from "@t3tools/client-runtime/board/triggers";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  BoardCheck,
  BoardDelivery,
  BoardHumanApproval,
  BoardStart,
  BoardStep,
  BoardStepId,
  BoardTrigger,
} from "@t3tools/contracts/board";
import type { ScheduledTaskListResult } from "@t3tools/contracts/scheduledTask";
import {
  BOARD_HUMAN_APPROVAL,
  boardTriggerHasTask,
  boardTriggerTaskId,
} from "@t3tools/shared/board";
import * as Equal from "effect/Equal";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { T, useGT, useLocale, useMessages } from "gt-react";
import { ClockIcon, PauseIcon, PencilIcon, Trash2Icon, TriangleAlertIcon } from "lucide-react";
import {
  type ComponentProps,
  memo,
  type ReactNode,
  type SyntheticEvent,
  useId,
  useRef,
} from "react";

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
import { BoardStepControls, BoardStepHandle } from "./BoardStepHandle";
import { triggerFiltersInFull, triggerNotice, triggerWaitsFor } from "./boardTriggerStep.logic";
import { BoardTriggerTypeIcon } from "./BoardTriggerTypeIcon";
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

// Not on a control of the step, and not in a popup opened from it, whose events React sends here.
const isOnStepItself = (event: SyntheticEvent<HTMLElement>) =>
  event.target instanceof Element &&
  event.currentTarget.contains(event.target) &&
  event.target.closest("[data-board-control]") === null;

// What every step that is not a Box shares: its place, its drag, moving with the arrow keys
// while it has focus, a click or Enter opening its editor, its controls, and the handle Lines
// are drawn from. While its controls show it is raised, so a step drawn later does not cover them.
function StepFrame(props: {
  readonly environmentId: EnvironmentId;
  readonly step: BoardStep;
  readonly canEdit: boolean;
  /** The step's kind and its own words, so one step's controls are told from another's. */
  readonly name: string;
  /** The step's accessible name, when it says more than `name`. */
  readonly label?: string;
  readonly describedBy?: string | undefined;
  /** Null for a step that has no editor. */
  readonly onEdit: ((id: BoardStepId) => void) | null;
  readonly className: string;
  /** Places the controls. */
  readonly controlsClassName: string;
  readonly children: ReactNode;
}) {
  const { environmentId, step, canEdit, name } = props;
  const onEdit = canEdit ? props.onEdit : null;
  const move = useBoardStore((state) => stepMoveGesture(state.gesture, step.id));
  const { drag, onMoveKey } = useStepMove(environmentId, step, canEdit);
  // A press that begins on a control and ends beside it is a click on the step for the browser.
  const pressed = useRef(false);
  return (
    <article
      aria-describedby={props.describedBy}
      aria-label={props.label ?? name}
      className={cn(
        "group/step absolute touch-none outline-none select-none focus-within:z-10 hover:z-10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        canEdit && (onEdit === null ? "cursor-grab" : "cursor-pointer"),
        move !== null && "z-10 cursor-grabbing",
        props.className,
      )}
      data-board-item=""
      style={{ left: step.x + (move?.dx ?? 0), top: step.y + (move?.dy ?? 0), ...stepSize(step) }}
      tabIndex={canEdit ? 0 : undefined}
      onClick={(event) => {
        if (!pressed.current || !isOnStepItself(event) || drag.consumeDragClick(event)) return;
        onEdit?.(step.id);
      }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key !== "Enter" || onEdit === null) return onMoveKey(event);
        event.preventDefault();
        onEdit(step.id);
      }}
      onPointerDownCapture={(event) => {
        pressed.current = isOnStepItself(event);
      }}
      {...drag.handlers}
    >
      {props.children}
      {canEdit ? (
        <>
          <StepControls
            className={props.controlsClassName}
            environmentId={environmentId}
            name={name}
            step={step}
            onEdit={onEdit}
          />
          <BoardStepHandle environmentId={environmentId} name={name} stepId={step.id} />
        </>
      ) : null}
    </article>
  );
}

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
    <BoardStepControls className={props.className} id={step.id} what={step.kind}>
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
    </BoardStepControls>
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
  return (
    <StepFrame
      canEdit={canEdit}
      className="grid place-items-center text-center"
      controlsClassName="-top-3 left-1/2 -translate-x-1/2"
      environmentId={environmentId}
      name={gt`Check: ${{ question: step.question }}`}
      step={step}
      onEdit={props.onEdit}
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
        <SharedTooltipTrigger
          disabled={step.question === ""}
          label={step.question}
          render={<span className="line-clamp-3" dir={textDirection(step.question)} />}
          side="bottom"
        >
          {step.question}
        </SharedTooltipTrigger>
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
          side="bottom"
        >
          {reason}
        </SharedTooltipTrigger>
      )}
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
      controlsClassName="inset-x-1 top-1 w-auto justify-end"
      environmentId={environmentId}
      name={gt`Human approval: ${{ text: step.text }}`}
      step={step}
      onEdit={props.onEdit}
    >
      <div className="flex h-5 items-center">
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
      </div>
      <SharedTooltipTrigger
        disabled={step.text === ""}
        label={step.text}
        render={
          <p
            className={cn(
              "text-sm leading-snug font-medium",
              // The buttons, the failure or what No did takes the second line's room.
              waiting || failed !== undefined || step.no === true ? "line-clamp-1" : "line-clamp-2",
            )}
            dir={textDirection(step.text)}
          />
        }
        // Its controls are above the text, and Approve and No are below it.
        side="left"
      >
        {step.text}
      </SharedTooltipTrigger>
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
          side="bottom"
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

// R20, R39: the design's Start, which a Trigger is drawn as too: a pill with Run at its end.
function PillStep(
  props: Omit<ComponentProps<typeof StepFrame>, "className" | "controlsClassName"> & {
    readonly onRun: () => void;
  },
) {
  const { children, onRun, ...frame } = props;
  const gt = useGT();
  return (
    <StepFrame
      {...frame}
      className="flex items-center gap-2 rounded-full border border-border bg-card ps-3 pe-2.5 shadow-xs"
      // On the pill's straight edge, so the pointer gets to them without leaving the step.
      controlsClassName="end-8 -top-6"
    >
      {children}
      {frame.canEdit ? (
        <SharedTooltipTrigger
          label={gt`Run the steps after this now, in new chats`}
          render={
            <Button
              {...BOARD_CONTROL_PROPS}
              aria-label={gt`Run ${{ name: frame.name }}`}
              size="xs"
              variant="outline"
              onClick={onRun}
            >
              <T>Run</T>
            </Button>
          }
          side="bottom"
        />
      ) : null}
    </StepFrame>
  );
}

/**
 * A Start, as in the design: the step a flow is started from by hand (R20). Run sends along its
 * Lines, so the steps after it start.
 */
export const BoardStartNode = memo(function BoardStartNode(props: StepNodeProps<BoardStart>) {
  const { environmentId, step, canEdit } = props;
  const gt = useGT();
  const { runStart } = useRunBoard(environmentId);
  return (
    <PillStep
      canEdit={canEdit}
      environmentId={environmentId}
      name={gt`Start`}
      step={step}
      onEdit={null}
      onRun={() => void runStart(step.id)}
    >
      <ClockIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate text-sm font-semibold">
        <T>Manual start</T>
      </span>
    </PillStep>
  );
});

// A family is keyed by one value, and neither id has a line break in it.
const triggerTaskKey = (environmentId: EnvironmentId, trigger: BoardStepId) =>
  `${environmentId}\n${trigger}`;

// T3 Code's task list with only the task of one Trigger in it, or null while it is not known. It is
// compared by value, so a run of another task does not redraw the Trigger's step.
const triggerTaskAtom = Atom.family((key: string) => {
  const [environmentId, trigger] = key.split("\n") as [EnvironmentId, BoardStepId];
  const taskId = boardTriggerTaskId(trigger);
  const list = serverEnvironment.scheduledTasksLive({ environmentId, input: {} });
  return Atom.make((get): ScheduledTaskListResult | null => {
    const held = AsyncResult.getOrElse(get(list), () => null);
    return held === null
      ? null
      : { ...held, tasks: held.tasks.filter((task) => task.id === taskId) };
  }).pipe(
    Atom.withEquality<ScheduledTaskListResult | null>(Equal.equals),
    Atom.withLabel(`board:trigger-task:${key}`),
  );
});

const NO_TASK_ATOM = Atom.make((): ScheduledTaskListResult | null => null).pipe(
  Atom.withLabel("board:trigger-task:none"),
);

/**
 * R39: a Trigger, drawn as the design draws a Start. R46: its icon and the line under its name say
 * its type and what it waits for. A mark says that it is paused, or why T3 Code does not watch.
 */
export const BoardTriggerNode = memo(function BoardTriggerNode(props: StepNodeProps<BoardTrigger>) {
  const { environmentId, step, canEdit } = props;
  const { on, paused } = step;
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const noticeId = useId();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const workflowsEnabled = useAtomValue(
    serverEnvironment.settingsValueAtom(environmentId),
    (settings) => settings?.workflowsEnabled,
  );
  const { runTrigger } = useRunBoard(environmentId);
  const list = useAtomValue(
    boardTriggerHasTask(on)
      ? triggerTaskAtom(triggerTaskKey(environmentId, step.id))
      : NO_TASK_ATOM,
  );
  const task = list?.tasks[0];
  // Until the server's settings arrive, whether Workflows is off is not known, so it is not said.
  const notWatched = triggerNotWatched(step, workflowsEnabled !== false, list?.tasks ?? null);
  const notice =
    notWatched === null
      ? null
      : triggerNotice(notWatched, on.type, messages, task?.blockedByPolicy);
  const waitsFor = triggerWaitsFor(on, timestampFormat, messages, locale, {
    timeZone: list?.timeZone,
    nextRunAt: task?.nextRunAt,
  });
  const type = messages(boardTriggerTypeTitle(on.type));
  const line = gt`${{ type }} · ${{ waitsFor }}`;
  const inFull = gt`${{ type }} · ${{ waitsFor: triggerFiltersInFull(on, messages) ?? waitsFor }}`;
  return (
    <PillStep
      canEdit={canEdit}
      describedBy={notice === null ? undefined : noticeId}
      environmentId={environmentId}
      label={
        paused
          ? gt`Trigger ${{ name: step.name }}, paused: ${{ what: line }}`
          : gt`Trigger ${{ name: step.name }}: ${{ what: line }}`
      }
      name={gt`Trigger: ${{ name: step.name }}`}
      step={step}
      onEdit={props.onEdit}
      onRun={() => void runTrigger(step)}
    >
      <BoardTriggerTypeIcon
        className={cn(
          "size-4 shrink-0",
          paused ? "text-muted-foreground/50" : "text-muted-foreground",
        )}
        type={on.type}
      />
      <SharedTooltipTrigger
        label={
          <div className="flex flex-col gap-0.5 text-muted-foreground">
            <span className="text-foreground" dir={textDirection(step.name)}>
              {step.name}
            </span>
            <span>{inFull}</span>
            {notice === null ? null : (
              <>
                <span className="text-warning-foreground">{notice.mark}</span>
                <span>{notice.help}</span>
              </>
            )}
          </div>
        }
        render={<span className="flex min-w-0 flex-1 flex-col gap-0.5 leading-tight" />}
        side="bottom"
      >
        <span
          className={cn(
            "truncate text-sm leading-tight font-semibold",
            paused && "text-muted-foreground",
          )}
          dir={textDirection(step.name)}
        >
          {step.name}
        </span>
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="min-w-0 truncate text-2xs text-muted-foreground">{line}</span>
          {paused ? (
            <Badge size="sm" variant="outline">
              <PauseIcon />
              <T>Paused</T>
            </Badge>
          ) : notice === null ? null : (
            <Badge size="sm" variant="warning">
              <TriangleAlertIcon />
              <span className="max-w-24 truncate">{notice.mark}</span>
            </Badge>
          )}
        </span>
      </SharedTooltipTrigger>
      {notice === null ? null : (
        <span hidden id={noticeId}>
          {notice.description}
        </span>
      )}
    </PillStep>
  );
});
