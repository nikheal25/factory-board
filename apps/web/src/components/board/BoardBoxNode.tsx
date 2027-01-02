import { useAtomValue } from "@effect/atom-react";
import {
  boxCanStart,
  boxFinishedRunMs,
  boxLiveChatUsage,
  NO_BOX_CHAT_USAGE,
} from "@t3tools/client-runtime/board/box";
import { BOARD_BOX_SIZE } from "@t3tools/client-runtime/board/canvas";
import { stepName } from "@t3tools/client-runtime/board/lines";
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
import type { BoardBox, BoardBoxId, BoardChatUsage, BoardDelivery } from "@t3tools/contracts/board";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { formatModelSlugName } from "@t3tools/shared/model";
import { formatCount, formatUsd } from "@t3tools/shared/usageFormat";
import { useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { T, useGT, useMessages } from "gt-react";
import { PencilIcon, PlayIcon, RotateCwIcon, Trash2Icon } from "lucide-react";
import { memo, type ReactNode, useSyncExternalStore } from "react";

import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { cn } from "../../lib/utils";
import { visibleClock } from "../../lib/visibleClock";
import { boardEnvironment } from "../../state/board";
import { useProject, useQuietThreadShell } from "../../state/entities";
import { providersIgnoringCheckedAtAtom } from "../../state/server";
import { textDirection } from "../../textDirection";
import { buildThreadRouteParams } from "../../threadRoutes";
import type { ThreadShell } from "../../types";
import { useUiStateStore } from "../../uiStateStore";
import { getTriggerDisplayModelName } from "../chat/providerIconUtils";
import { resolveThreadLastVisitedAt, resolveThreadStatusPill } from "../Sidebar.logic";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { BoardStepControls, BoardStepHandle } from "./BoardStepHandle";
import { stepMoveGesture, useBoardStore } from "./boardStore";
import { useRemoveBox, useStartBox } from "./useBoardChats";
import { BOARD_CONTROL_PROPS } from "./useBoardPointerDrag";
import { useRunBoard, useStepMove } from "./useBoardSteps";

/**
 * R13: the chat's status in T3 Code's own words, from the same rule the left-hand list uses
 * (`resolveThreadStatusPill` in apps/web/src/components/Sidebar.logic.ts). Like the list, it
 * shows nothing for a chat that is at rest and has been read. R33: a Sub-canvas's history draws
 * it beside each chat too.
 */
export function BoxChatStatus({ shell }: { readonly shell: ThreadShell }) {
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
    <Badge variant="secondary">
      <span className={cn("inline-flex min-w-0 items-center gap-1.5", status.colorClass)}>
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
    </Badge>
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
    <div className="flex min-h-0 flex-1 flex-col justify-center border-border/60 not-first:border-t">
      <dt className="text-3xs leading-tight text-muted-foreground">{label}</dt>
      <dd className="truncate text-xs leading-tight font-semibold tabular-nums">{children}</dd>
    </div>
  );
}

// R13: the numbers T3 Code knows about the chat, at the side of the Box as the design draws
// them. A number the provider has not reported shows as a dash, never as a made-up value.
function BoxChatNumbers({ shell }: { readonly shell: ThreadShell | null }) {
  const gt = useGT();
  return (
    <dl
      aria-label={gt`Chat numbers`}
      className="flex w-24 shrink-0 flex-col rounded-e-xl border-s border-border/60 bg-muted/50 px-2 py-1"
    >
      {shell === null ? <BoxNoNumbers /> : <BoxLiveNumbers shell={shell} />}
    </dl>
  );
}

function BoxNoNumbers() {
  const gt = useGT();
  const none = gt`–`;
  return (
    <>
      <BoxNumber label={gt`Tokens`}>{none}</BoxNumber>
      <BoxNumber label={gt`Cost`}>{none}</BoxNumber>
      <BoxNumber label={gt`Tool uses`}>{none}</BoxNumber>
      <BoxNumber label={gt`Time`}>{none}</BoxNumber>
    </>
  );
}

const selectChatUsage = (
  result: AsyncResult.AsyncResult<ReadonlyArray<BoardChatUsage>, unknown>,
): ReadonlyArray<BoardChatUsage> => AsyncResult.getOrElse(result, () => NO_BOX_CHAT_USAGE);

// R35: the numbers are what the server's usage subscription last sent (`boardEnvironment.chatUsage`).
// This component alone redraws when one arrives; the Box around it and the Board do not.
function BoxLiveNumbers({ shell }: { readonly shell: ThreadShell }) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const none = gt`–`;
  const held = useAtomValue(
    boardEnvironment.chatUsage({
      environmentId: shell.environmentId,
      input: { threadId: shell.id },
    }),
    selectChatUsage,
  );
  const usage = boxLiveChatUsage(held, shell.activeProviderThreadId);
  const workingSince = resolveThreadWorkingStartedAt(shell);
  const workingSinceMs = workingSince === null ? Number.NaN : Date.parse(workingSince);
  const finishedMs = boxFinishedRunMs(shell.latestRun) ?? usage?.durationMs ?? null;
  return (
    <>
      <BoxNumber label={gt`Tokens`}>
        {usage === null
          ? none
          : usage.maxTokens == null
            ? formatContextWindowTokens(usage.usedTokens, locale)
            : `${formatContextWindowTokens(usage.usedTokens, locale)} / ${formatContextWindowTokens(usage.maxTokens, locale)}`}
      </BoxNumber>
      <BoxNumber label={gt`Cost`}>
        {usage?.cost == null
          ? none
          : usage.cost.currency === "USD"
            ? formatUsd(usage.cost.amount, locale)
            : `${usage.cost.amount} ${usage.cost.currency}`}
      </BoxNumber>
      <BoxNumber label={gt`Tool uses`}>
        {usage?.toolUses == null ? none : formatCount(usage.toolUses, locale)}
      </BoxNumber>
      <BoxNumber label={gt`Time`}>
        {!Number.isNaN(workingSinceMs) ? (
          <BoxWorkingDuration environmentId={shell.environmentId} startedMs={workingSinceMs} />
        ) : finishedMs === null ? (
          none
        ) : (
          formatWorkingDurationLabel(finishedMs, m)
        )}
      </BoxNumber>
    </>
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
  if (selection === null) return null;
  const model = provider?.models.find((entry) => entry.slug === selection.model);
  const name = model
    ? getTriggerDisplayModelName(model, provider?.driver)
    : formatModelSlugName(selection.model);
  return (
    <span className="min-w-0 truncate rounded-md border border-border bg-background px-1.5 text-2xs text-foreground/80">
      {name}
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
      <span className="text-muted-foreground">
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
 * One Box, drawn as the design draws it: status, model, title, location, latest OUTPUT
 * (R9) and the chat's numbers at its side (R13). Once it has its chat it is that chat (R4): a
 * click goes to the chat's page (R6). `arriving` and `failed` come from `stepDeliveries`.
 */
export const BoardBoxNode = memo(function BoardBoxNode(props: {
  readonly environmentId: EnvironmentId;
  readonly box: BoardBox;
  readonly canEdit: boolean;
  readonly arriving: BoardDelivery | undefined;
  readonly failed: BoardDelivery | undefined;
  /** Opens the panel to edit this Box. Keep its identity stable across renders. */
  readonly onEdit: (id: BoardBoxId) => void;
}) {
  const { environmentId, box, canEdit, arriving, failed } = props;
  const gt = useGT();
  const navigate = useNavigate();
  const move = useBoardStore((state) => stepMoveGesture(state.gesture, box.id));
  const startBox = useStartBox(environmentId);
  const removeBox = useRemoveBox(environmentId);
  const { runBox } = useRunBoard(environmentId);
  const chatId = box.threadId ?? box.startingThreadId;
  const threadRef = chatId === undefined ? null : scopeThreadRef(environmentId, chatId);
  const shell = useQuietThreadShell(threadRef);
  // R4: while a start is still unanswered, the Box is that chat only once T3 Code shows the chat.
  const chatRef = box.threadId !== null || shell !== null ? threadRef : null;
  const { drag, onMoveKey } = useStepMove(environmentId, box, canEdit);
  const title = stepName(box);
  const name = title === "" ? gt`Empty Box` : title;
  const rest = box.prompt.slice(box.prompt.indexOf(title) + title.length).trim();
  const working = shell !== null && resolveThreadWorkingStartedAt(shell) !== null;
  const openChat = () => {
    if (chatRef === null) return;
    // R6: the chat's own page, not a panel beside the Board.
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(chatRef) });
  };

  const note =
    failed?.failed !== undefined ? (
      // The reason is cut to one line; T3 Code's tooltip shows all of it.
      <SharedTooltipTrigger
        label={failed.failed}
        render={<span className="text-destructive-foreground" />}
        side="bottom"
      >
        {failed.failed}
      </SharedTooltipTrigger>
    ) : arriving !== undefined ? (
      arriving.text === "" ? (
        <T>Starting</T>
      ) : (
        <T>An OUTPUT is arriving along a Line</T>
      )
    ) : box.output !== undefined ? (
      <>
        <b className="me-1 rounded border border-success/30 bg-success/8 px-1 text-3xs tracking-wide text-success-foreground">
          <T>OUTPUT</T>
        </b>
        <span dir={textDirection(box.output.text)}>{box.output.text.replace(/\s+/g, " ")}</span>
      </>
    ) : chatRef === null ? (
      boxCanStart(box) ? (
        <T>No chat yet</T>
      ) : box.prompt.trim() === "" ? (
        <T>Needs a prompt</T>
      ) : box.location === null ? (
        <T>Needs a location</T>
      ) : (
        <T>Needs a model</T>
      )
    ) : null;

  return (
    <article
      aria-label={gt`Box: ${{ name }}`}
      className={cn(
        "group/step absolute flex touch-none rounded-xl border bg-card text-card-foreground shadow-sm outline-none select-none focus-within:z-10 hover:z-10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        chatRef === null ? "border-dashed border-muted-foreground/60" : "border-border",
        working && "border-primary/60",
        failed !== undefined && "border-destructive/60",
        canEdit && "cursor-grab",
        move !== null && "z-10 cursor-grabbing shadow-lg",
      )}
      data-board-item=""
      data-board-box={box.id}
      // The Box itself takes focus, so the arrow keys move it without a separate grip.
      tabIndex={canEdit ? 0 : undefined}
      style={{
        left: box.x + (move?.dx ?? 0),
        top: box.y + (move?.dy ?? 0),
        width: BOARD_BOX_SIZE.width,
        height: BOARD_BOX_SIZE.height,
      }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key !== "Enter") return onMoveKey(event);
        // The design: Enter on a Box opens its chat, or its editor while it has none.
        event.preventDefault();
        if (chatRef !== null) openChat();
        else if (box.startingThreadId === undefined) props.onEdit(box.id);
      }}
      {...drag.handlers}
    >
      <span
        aria-hidden
        className={cn(
          "absolute inset-y-2.5 -left-px w-[3px] rounded-full",
          failed !== undefined
            ? "bg-destructive"
            : working
              ? "bg-primary motion-safe:animate-status-pulse"
              : box.output !== undefined
                ? "bg-success"
                : "bg-border",
        )}
      />
      <div className="relative flex min-w-0 flex-1 flex-col gap-1 py-2 ps-3 pe-2">
        <div className="flex h-5 min-w-0 items-center gap-1.5">
          {chatRef === null ? (
            <Badge variant="secondary">
              <T>Not started</T>
            </Badge>
          ) : shell === null ? null : (
            <BoxChatStatus shell={shell} />
          )}
          <BoxModel environmentId={environmentId} selection={shell?.modelSelection ?? box.model} />
        </div>
        {canEdit ? (
          // As in the design, the controls lie over the row while they show, so the model's name
          // has the whole row the rest of the time.
          <BoardStepControls className="inset-x-1 top-1 w-auto justify-end" id={box.id} what="box">
            {chatRef === null ? (
              <SharedTooltipTrigger
                label={gt`Start`}
                render={
                  <Button
                    {...BOARD_CONTROL_PROPS}
                    aria-label={gt`Start Box: ${{ name }}`}
                    // The server is starting this Box with what came along a Line.
                    disabled={!boxCanStart(box) || arriving !== undefined}
                    size="icon-xs"
                    variant="ghost"
                    onClick={() => void startBox(box)}
                  >
                    <PlayIcon />
                  </Button>
                }
              />
            ) : (
              <SharedTooltipTrigger
                label={gt`Run again in a new chat`}
                render={
                  <Button
                    {...BOARD_CONTROL_PROPS}
                    aria-label={gt`Run Box again: ${{ name }}`}
                    disabled={working || box.threadId === null}
                    size="icon-xs"
                    variant="ghost"
                    onClick={() => void runBox(box.id)}
                  >
                    <RotateCwIcon />
                  </Button>
                }
              />
            )}
            {/* R4: what a start asked T3 Code for is what its chat starts with, so it is not edited. */}
            {chatRef === null && box.startingThreadId === undefined ? (
              <SharedTooltipTrigger
                label={gt`Edit`}
                render={
                  <Button
                    {...BOARD_CONTROL_PROPS}
                    aria-label={gt`Edit Box: ${{ name }}`}
                    size="icon-xs"
                    variant="ghost"
                    onClick={() => props.onEdit(box.id)}
                  >
                    <PencilIcon />
                  </Button>
                }
              />
            ) : null}
            <SharedTooltipTrigger
              label={chatRef === null ? gt`Remove` : gt`Remove from the Board. The chat stays.`}
              render={
                <Button
                  {...BOARD_CONTROL_PROPS}
                  aria-label={gt`Remove Box: ${{ name }}`}
                  size="icon-xs"
                  variant="ghost-destructive"
                  onClick={() => void removeBox(box)}
                >
                  <Trash2Icon />
                </Button>
              }
            />
          </BoardStepControls>
        ) : null}
        <button
          aria-label={
            chatRef === null
              ? gt`Edit Box: ${{ name }}`
              : shell === null
                ? gt`Open chat`
                : gt`Open chat: ${{ title: shell.title }}`
          }
          className="flex min-h-0 flex-1 cursor-pointer flex-col gap-0.5 overflow-hidden rounded-md text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-default"
          disabled={chatRef === null && (!canEdit || box.startingThreadId !== undefined)}
          type="button"
          onClick={(event) => {
            if (drag.consumeDragClick(event)) return;
            if (chatRef === null) props.onEdit(box.id);
            else openChat();
          }}
        >
          <span
            className={cn(
              "line-clamp-2 text-sm leading-snug font-semibold break-words",
              title === "" && "font-normal text-muted-foreground",
            )}
            dir={textDirection(title)}
          >
            {name}
          </span>
          {rest === "" ? null : (
            <span
              className="line-clamp-2 text-xs leading-snug break-words text-muted-foreground"
              dir={textDirection(rest)}
            >
              {rest.replace(/\s+/g, " ")}
            </span>
          )}
        </button>
        <div className="mt-auto flex min-w-0 flex-col gap-0.5 text-xs">
          <span className="truncate font-mono text-muted-foreground">
            <BoxLocation
              environmentId={environmentId}
              projectId={shell?.projectId ?? box.location}
            />
          </span>
          <span className="truncate text-2xs text-muted-foreground">{note}</span>
        </div>
      </div>
      <BoxChatNumbers shell={shell} />
      {canEdit ? (
        <BoardStepHandle
          environmentId={environmentId}
          name={gt`Box: ${{ name }}`}
          stepId={box.id}
        />
      ) : null}
    </article>
  );
});
