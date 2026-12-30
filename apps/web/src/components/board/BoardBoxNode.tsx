import { useAtomValue } from "@effect/atom-react";
import { boxCanStart, boxChatUsage, boxFinishedRunMs } from "@t3tools/client-runtime/board/box";
import { arrowKeyStep, BOARD_BOX_SIZE } from "@t3tools/client-runtime/board/canvas";
import { secondTick, toServerClock } from "@t3tools/client-runtime/clock";
import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import {
  formatWorkingDurationLabel,
  resolveThreadWorkingStartedAt,
  workingDurationShownMs,
} from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { BoardBox, BoardBoxId } from "@t3tools/contracts/board";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { formatModelSlugName } from "@t3tools/shared/model";
import { formatCount, formatUsd } from "@t3tools/shared/usageFormat";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { GripVerticalIcon, PencilIcon, PlayIcon, Trash2Icon } from "lucide-react";
import { memo, type ReactNode, useSyncExternalStore } from "react";

import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { cn } from "../../lib/utils";
import { visibleClock } from "../../lib/visibleClock";
import { boardEnvironment } from "../../state/board";
import { useProject, useQuietThreadShell } from "../../state/entities";
import { useEnvironmentQueryData } from "../../state/query";
import { providersIgnoringCheckedAtAtom } from "../../state/server";
import { textDirection } from "../../textDirection";
import { buildThreadRouteParams } from "../../threadRoutes";
import type { ThreadShell } from "../../types";
import { useUiStateStore } from "../../uiStateStore";
import { getTriggerDisplayModelName } from "../chat/providerIconUtils";
import { resolveThreadLastVisitedAt, resolveThreadStatusPill } from "../Sidebar.logic";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { boxMoveGesture, useBoardStore } from "./boardStore";
import { readShownBoard, useApplyBoard } from "./useBoard";
import { useRemoveBox, useStartBox } from "./useBoardChats";
import { BOARD_CONTROL_PROPS, useBoardPointerDrag } from "./useBoardPointerDrag";

/**
 * R13: the chat's status in T3 Code's own words, from the same rule the left-hand list uses
 * (`resolveThreadStatusPill` in apps/web/src/components/Sidebar.logic.ts). Like the list, it
 * shows nothing for a chat that is at rest and has been read.
 */
function BoxChatStatus({ shell }: { readonly shell: ThreadShell }) {
  const m = useMessages();
  const localLastVisitedAt = useUiStateStore(
    (state) =>
      state.threadLastVisitedAtById[scopedThreadKey(scopeThreadRef(shell.environmentId, shell.id))],
  );
  const status = resolveThreadStatusPill({
    thread: {
      ...shell,
      lastVisitedAt: resolveThreadLastVisitedAt(shell.lastVisitedAt, localLastVisitedAt),
    },
    goal: shell.goal?.status === "active",
  });
  if (status === null) return null;
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1.5 text-xs", status.colorClass)}>
      <span
        aria-hidden
        className={cn(
          "size-1.5 shrink-0 rounded-full",
          status.dotClass,
          status.pulse && "motion-safe:animate-status-pulse",
        )}
      />
      <span className="truncate">{m(status.label)}</span>
    </span>
  );
}

// The time a working chat has been at work, as the left-hand list shows it: it ticks on T3 Code's
// shared clock and redraws only when the shown text changes (WorkingDurationLabel in
// apps/web/src/components/sidebar/SidebarThreadRow.tsx).
function BoxWorkingDuration(props: {
  readonly environmentId: EnvironmentId;
  readonly startedMs: number;
}) {
  const readShownMs = () =>
    workingDurationShownMs(
      toServerClock(props.environmentId, secondTick.getSnapshot()) - props.startedMs,
    );
  const clock = visibleClock(secondTick, useOwnerWindow());
  const shownMs = useSyncExternalStore(clock.subscribe, readShownMs, readShownMs);
  const m = useMessages();
  return <>{formatWorkingDurationLabel(shownMs, m)}</>;
}

function BoxNumber({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="truncate font-medium tabular-nums">{children}</dd>
    </div>
  );
}

/**
 * R13: the numbers T3 Code knows about the chat, at the side of the Box: tokens, cost, tool uses
 * and duration. A number the provider has not reported is left out, never made up.
 */
function BoxChatNumbers({ shell }: { readonly shell: ThreadShell }) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const projection = useEnvironmentQueryData(
    boardEnvironment.chatUsage({
      environmentId: shell.environmentId,
      input: { threadId: shell.id, fields: ["providerThreads", "providerTurns"] },
    }),
  );
  const usage =
    projection === null
      ? null
      : boxChatUsage(
          projection.providerThreads,
          projection.providerTurns,
          shell.activeProviderThreadId,
        );
  const workingSince = resolveThreadWorkingStartedAt(shell);
  const workingSinceMs = workingSince === null ? Number.NaN : Date.parse(workingSince);
  const finishedMs = boxFinishedRunMs(shell.latestRun) ?? usage?.durationMs ?? null;
  const hasDuration = !Number.isNaN(workingSinceMs) || finishedMs !== null;
  if (usage === null && !hasDuration) return null;
  return (
    <dl
      aria-label={gt`Chat numbers`}
      className="absolute top-0 left-full ml-2 flex w-36 flex-col gap-1 rounded-lg border border-border/60 bg-card/80 p-2 text-xs"
    >
      {usage === null ? null : (
        <BoxNumber label={gt`Tokens`}>
          {usage.maxTokens == null
            ? formatContextWindowTokens(usage.usedTokens, locale)
            : `${formatContextWindowTokens(usage.usedTokens, locale)} / ${formatContextWindowTokens(usage.maxTokens, locale)}`}
        </BoxNumber>
      )}
      {usage?.cost == null ? null : (
        <BoxNumber label={gt`Cost`}>
          {usage.cost.currency === "USD"
            ? formatUsd(usage.cost.amount, locale)
            : `${usage.cost.amount} ${usage.cost.currency}`}
        </BoxNumber>
      )}
      {usage?.toolUses == null ? null : (
        <BoxNumber label={gt`Tool uses`}>{formatCount(usage.toolUses, locale)}</BoxNumber>
      )}
      {hasDuration ? (
        <BoxNumber label={gt`Duration`}>
          {Number.isNaN(workingSinceMs) ? (
            formatWorkingDurationLabel(finishedMs ?? 0, m)
          ) : (
            <BoxWorkingDuration environmentId={shell.environmentId} startedMs={workingSinceMs} />
          )}
        </BoxNumber>
      ) : null}
    </dl>
  );
}

// The model's name as T3 Code shows it on a thread (apps/web/src/components/ThreadChipHoverCard.tsx).
function BoxModel(props: {
  readonly environmentId: EnvironmentId;
  readonly selection: Pick<ModelSelection, "instanceId" | "model"> | null;
}) {
  const { selection } = props;
  const provider = useAtomValue(providersIgnoringCheckedAtAtom(props.environmentId), (providers) =>
    selection === null
      ? null
      : (providers.find((entry) => entry.instanceId === selection.instanceId) ?? null),
  );
  if (selection === null) {
    return (
      <span className="text-muted-foreground/70">
        <T>No model</T>
      </span>
    );
  }
  const model = provider?.models.find((entry) => entry.slug === selection.model);
  const name = model
    ? getTriggerDisplayModelName(model, provider?.driver)
    : formatModelSlugName(selection.model);
  return (
    <span className="truncate">
      {provider?.displayName === undefined ? name : `${provider.displayName} · ${name}`}
    </span>
  );
}

function BoxLocation(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
}) {
  const project = useProject(
    props.projectId === null ? null : scopeProjectRef(props.environmentId, props.projectId),
  );
  if (props.projectId === null) {
    return (
      <span className="text-muted-foreground/70">
        <T>No location</T>
      </span>
    );
  }
  return (
    <span className="truncate" dir={textDirection(project?.title ?? "")}>
      {project?.title ?? props.projectId}
    </span>
  );
}

/**
 * One Box on the Board. Before it is started it shows its prompt, skill, location and model and
 * can be edited and started. Once it has its chat it is that chat (R4): it shows the chat's own
 * model, location, status and numbers, live, and a click goes to the chat's page (R6).
 *
 * It is memoised and reads only its own Box, so a change to another Box does not redraw it.
 */
export const BoardBoxNode = memo(function BoardBoxNode(props: {
  readonly environmentId: EnvironmentId;
  readonly box: BoardBox;
  readonly canEdit: boolean;
  /** Opens the dialog that edits this Box. Keep its identity stable across renders. */
  readonly onEdit: (id: BoardBoxId) => void;
}) {
  const { environmentId, box, canEdit } = props;
  const gt = useGT();
  const navigate = useNavigate();
  const move = useBoardStore((state) => boxMoveGesture(state.gesture, box.id));
  const apply = useApplyBoard(environmentId);
  const startBox = useStartBox(environmentId);
  const removeBox = useRemoveBox(environmentId);
  const chatId = box.threadId ?? box.startingThreadId;
  const threadRef = chatId === undefined ? null : scopeThreadRef(environmentId, chatId);
  const shell = useQuietThreadShell(threadRef);
  // R4: while a start is still unanswered, the Box is that chat only once T3 Code shows the chat.
  const chatRef = box.threadId !== null || shell !== null ? threadRef : null;
  // Reads the Box's place when it moves: it may have been moved from another client meanwhile.
  const moveBy = (dx: number, dy: number) => {
    const current = readShownBoard(environmentId)?.boxes.find(
      (candidate) => candidate.id === box.id,
    );
    if (current === undefined) return;
    void apply([{ type: "box.update", id: box.id, x: current.x + dx, y: current.y + dy }]);
  };
  const drag = useBoardPointerDrag(environmentId, {
    begin: () =>
      canEdit ? { kind: "move", boxIds: new Set([box.id]), subCanvasId: null, dx: 0, dy: 0 } : null,
    commit: (gesture) => moveBy(gesture.dx, gesture.dy),
  });

  const prompt = (
    <p
      className={cn(
        "text-start text-sm whitespace-pre-wrap",
        // A Box with a chat also shows the chat's title, which leaves room for one line less.
        chatRef === null ? "line-clamp-4" : "line-clamp-3",
        box.prompt === "" && "text-muted-foreground/70",
      )}
      dir={textDirection(box.prompt)}
    >
      {box.prompt === "" ? gt`No prompt` : box.prompt}
    </p>
  );

  return (
    <article
      aria-label={shell === null ? gt`Box` : gt`Box: ${{ title: shell.title }}`}
      className={cn(
        "absolute flex touch-none flex-col rounded-lg border border-border bg-card text-card-foreground shadow-sm select-none",
        canEdit && "cursor-grab",
        move !== null && "z-10 cursor-grabbing shadow-lg",
      )}
      data-board-item=""
      style={{
        left: box.x + (move?.dx ?? 0),
        top: box.y + (move?.dy ?? 0),
        width: BOARD_BOX_SIZE.width,
        height: BOARD_BOX_SIZE.height,
      }}
      {...drag.handlers}
    >
      <header className="flex h-9 shrink-0 items-center gap-1 border-b border-border/60 px-1.5">
        {canEdit ? (
          <SharedTooltipTrigger
            label={gt`Move with the arrow keys`}
            render={
              <Button
                aria-label={gt`Move Box`}
                size="icon-xs"
                variant="ghost-muted"
                onKeyDown={(event) => {
                  const step = arrowKeyStep(event.key);
                  if (step === null) return;
                  event.preventDefault();
                  moveBy(step.x, step.y);
                }}
              >
                <GripVerticalIcon />
              </Button>
            }
          />
        ) : null}
        <div className="flex min-w-0 flex-1 items-center">
          {chatRef === null ? (
            <span className="truncate text-xs text-muted-foreground">
              <T>Not started</T>
            </span>
          ) : shell === null ? null : (
            <BoxChatStatus shell={shell} />
          )}
        </div>
        {canEdit && chatRef === null ? (
          <SharedTooltipTrigger
            label={gt`Start`}
            render={
              <Button
                {...BOARD_CONTROL_PROPS}
                aria-label={gt`Start Box`}
                disabled={!boxCanStart(box)}
                size="icon-xs"
                variant="ghost"
                onClick={() => void startBox(box)}
              >
                <PlayIcon />
              </Button>
            }
          />
        ) : null}
        {/* R4: what a start asked T3 Code for is what its chat starts with, so it is not edited. */}
        {canEdit && chatRef === null && box.startingThreadId === undefined ? (
          <SharedTooltipTrigger
            label={gt`Edit`}
            render={
              <Button
                {...BOARD_CONTROL_PROPS}
                aria-label={gt`Edit Box`}
                size="icon-xs"
                variant="ghost"
                onClick={() => props.onEdit(box.id)}
              >
                <PencilIcon />
              </Button>
            }
          />
        ) : null}
        {canEdit ? (
          <SharedTooltipTrigger
            label={chatRef === null ? gt`Remove` : gt`Remove from the Board. The chat stays.`}
            render={
              <Button
                {...BOARD_CONTROL_PROPS}
                aria-label={gt`Remove Box`}
                size="icon-xs"
                variant="ghost-destructive"
                onClick={() => void removeBox(box)}
              >
                <Trash2Icon />
              </Button>
            }
          />
        ) : null}
      </header>
      {chatRef === null ? (
        <div className="min-h-0 flex-1 overflow-hidden px-2.5 py-2">{prompt}</div>
      ) : (
        <button
          aria-label={shell === null ? gt`Open chat` : gt`Open chat: ${{ title: shell.title }}`}
          className="flex min-h-0 flex-1 cursor-pointer flex-col overflow-hidden px-2.5 py-2 text-start outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          type="button"
          onClick={(event) => {
            if (drag.consumeDragClick(event)) return;
            // R6: the chat's own page, not a panel beside the Board.
            void navigate({
              to: "/$environmentId/$threadId",
              params: buildThreadRouteParams(chatRef),
            });
          }}
        >
          {shell === null ? null : (
            <span
              className="mb-1 block truncate text-xs font-medium text-muted-foreground"
              dir={textDirection(shell.title)}
            >
              {shell.title}
            </span>
          )}
          {prompt}
        </button>
      )}
      <footer className="flex h-7 shrink-0 items-center gap-1.5 border-t border-border/60 px-2.5 text-xs text-muted-foreground">
        {box.skill === null ? null : (
          <span className="max-w-24 shrink-0 truncate rounded bg-muted px-1 font-mono">
            {`$${box.skill}`}
          </span>
        )}
        <BoxLocation environmentId={environmentId} projectId={shell?.projectId ?? box.location} />
        <span aria-hidden>·</span>
        <BoxModel environmentId={environmentId} selection={shell?.modelSelection ?? box.model} />
      </footer>
      {shell === null ? null : <BoxChatNumbers shell={shell} />}
    </article>
  );
});
