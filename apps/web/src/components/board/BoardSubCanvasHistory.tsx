import { useAtomValue } from "@effect/atom-react";
import {
  historyEntryIsWorking,
  isRunEntry,
  subCanvasHistory,
} from "@t3tools/client-runtime/board/runs";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { BoardSubCanvasId } from "@t3tools/contracts/board";
import { formatCount } from "@t3tools/shared/usageFormat";
import { useNavigate } from "@tanstack/react-router";
import { Plural, T, useGT, Var } from "gt-react";
import { HistoryIcon } from "lucide-react";
import { memo, useState } from "react";

import { useFormattingLocale } from "../../i18n/I18nProvider";
import {
  boardRunsOnTheirWayAtom,
  boardWorkingChatsAtom,
  boardWorkingRunCountAtom,
} from "../../state/board";
import { useQuietThreadShell } from "../../state/entities";
import { buildThreadRouteParams } from "../../threadRoutes";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { BoxChatStatus } from "./BoardBoxNode";
import { useBoardRuns, useBoxNames } from "./useBoard";
import { BOARD_CONTROL_PROPS } from "./useBoardPointerDrag";

// The dot a Box draws while something is on its way to it (BoardBoxNode.tsx).
function WorkingDot() {
  return (
    <span
      aria-hidden
      className="size-1.5 shrink-0 rounded-full bg-primary motion-safe:animate-status-pulse"
    />
  );
}

// One chat of an entry. R6: a click opens the chat's own page. It is named by its Box while the
// Box is on the Board, else by the title T3 Code holds for it.
function HistoryChat(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly boxName: string | undefined;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const chatRef = scopeThreadRef(props.environmentId, props.threadId);
  const shell = useQuietThreadShell(chatRef);
  const name =
    props.boxName ??
    (shell === null || shell.title.trim() === ""
      ? gt`A chat of a Box that was removed`
      : shell.title);
  return (
    <li>
      <Button
        className="w-full justify-between text-start"
        size="xs"
        variant="ghost"
        onClick={() =>
          void navigate({
            to: "/$environmentId/$threadId",
            params: buildThreadRouteParams(chatRef),
          })
        }
      >
        <span className="min-w-0 flex-1 truncate">{name}</span>
        {shell === null ? null : <BoxChatStatus shell={shell} />}
      </Button>
    </li>
  );
}

// R33: the history, newest entry first. It is drawn only while it is open, so a Board at rest
// reads neither the runs nor the chats for it.
function HistoryEntries(props: {
  readonly environmentId: EnvironmentId;
  readonly subCanvasId: BoardSubCanvasId;
}) {
  const gt = useGT();
  const boxNames = useBoxNames(props.environmentId);
  const history = subCanvasHistory(useBoardRuns(props.environmentId), props.subCanvasId);
  const workingChats = useAtomValue(boardWorkingChatsAtom(props.environmentId));
  const onTheirWay = useAtomValue(boardRunsOnTheirWayAtom(props.environmentId));
  if (history.length === 0) {
    return (
      <div className="px-1.5 py-1 text-xs text-muted-foreground">
        <p className="font-medium text-foreground">
          <T>No runs yet.</T>
        </p>
        <p>
          <T>Run this sub-canvas, and the run is listed here with its chats.</T>
        </p>
      </div>
    );
  }
  return (
    <ol className="flex max-h-80 flex-col gap-2 overflow-y-auto">
      {history.map((entry) => (
        <li key={entry.group.id} className="flex flex-col gap-0.5">
          <div className="flex items-start justify-between gap-2 px-1.5 text-xs font-medium">
            {/* A run is told from the others by when it started, at the end of its name: the
                name wraps, and is never cut. */}
            <span className="min-w-0 wrap-break-word">
              {isRunEntry(entry) ? entry.group.name : gt`Started without a run`}
            </span>
            {historyEntryIsWorking(entry, workingChats, onTheirWay) ? (
              <Badge variant="secondary">
                <span className="inline-flex items-center gap-1.5">
                  <WorkingDot />
                  <T>Working</T>
                </span>
              </Badge>
            ) : null}
          </div>
          {entry.chats.length === 0 ? (
            <p className="px-1.5 text-xs text-muted-foreground">
              <T>No chat of this run has started.</T>
            </p>
          ) : (
            <ul className="flex flex-col">
              {entry.chats.map((chat) => (
                <HistoryChat
                  key={chat.threadId}
                  boxName={boxNames.get(chat.boxId)}
                  environmentId={props.environmentId}
                  threadId={chat.threadId}
                />
              ))}
            </ul>
          )}
        </li>
      ))}
    </ol>
  );
}

/**
 * R33, R34: the history of a Sub-canvas, in its header, for anyone who can see the Board. At
 * rest it is one control that says how many of its runs are working, so two live runs show as
 * two; it reads that one number (`boardWorkingRunCountAtom`) and redraws only when it changes.
 * It opens the runs, newest first, one entry for each run, with the run's chats.
 */
export const BoardSubCanvasHistory = memo(function BoardSubCanvasHistory(props: {
  readonly environmentId: EnvironmentId;
  readonly subCanvasId: BoardSubCanvasId;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const [open, setOpen] = useState(false);
  const working = useAtomValue(boardWorkingRunCountAtom(props.environmentId, props.subCanvasId));
  return (
    <div className="flex shrink-0 items-center" {...BOARD_CONTROL_PROPS}>
      <Popover open={open} onOpenChange={setOpen}>
        <SharedTooltipTrigger
          label={gt`The runs of this sub-canvas`}
          render={
            <PopoverTrigger
              render={<Button data-board-history={props.subCanvasId} size="xs" variant="ghost" />}
            >
              <HistoryIcon />
              <T>History</T>
              {working === 0 ? null : (
                <span className="inline-flex items-center gap-1.5">
                  <WorkingDot />
                  <T>
                    <Var>{formatCount(working, locale)}</Var>{" "}
                    <Plural n={working} one="run working">
                      runs working
                    </Plural>
                  </T>
                </span>
              )}
            </PopoverTrigger>
          }
        />
        <PopoverPopup
          align="end"
          aria-label={gt`History of this sub-canvas`}
          className="w-80"
          padding="compact"
        >
          {open ? (
            <HistoryEntries environmentId={props.environmentId} subCanvasId={props.subCanvasId} />
          ) : null}
        </PopoverPopup>
      </Popover>
    </div>
  );
});
