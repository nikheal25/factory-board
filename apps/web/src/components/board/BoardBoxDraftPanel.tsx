import { useNavigate } from "@tanstack/react-router";
import type { ThreadGroup } from "@t3tools/contracts/orchestrationV2";
import { T, useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { boxDraftHoldsWriting } from "@t3tools/client-runtime/board/box";
import { useId, useRef } from "react";

import { settlePromise } from "@t3tools/client-runtime/state/runtime";

import {
  composerDraftHasUserContent,
  type DraftId,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { discardComposerDraftContent } from "../../lib/discardComposerDraft";
import { readLocalApi } from "../../localApi";
import { Button } from "../ui/button";
import { BoardPageBody } from "./BoardPage";
import { useBoxDraftStore } from "./boxDraftStore";
import { focusAfterBoxDraft } from "./useBoxDraft";

/**
 * R18: how a Box is written without leaving the Board. T3 Code's draft route shows this in place
 * of its page for a draft that is a Box (components/ThreadRouteView.tsx): the Board behind, and
 * T3 Code's own new-chat view, passed as `children`, in a panel over it.
 */
export function BoardBoxDraftPanel(props: {
  readonly draftId: DraftId;
  readonly group: ThreadGroup;
  readonly children: React.ReactNode;
}) {
  const { draftId, group, children } = props;
  const gt = useGT();
  const titleId = useId();
  const navigate = useNavigate();
  const editing = useBoxDraftStore((store) => store.requests[group.id]?.mode === "edit");

  // Escape can be held: one question at a time.
  const cancelling = useRef(false);
  const cancel = async () => {
    if (cancelling.current) return;
    const request = useBoxDraftStore.getState().requests[group.id];
    const draft = useComposerDraftStore.getState().getComposerDraft(draftId);
    const written = boxDraftHoldsWriting(
      request,
      draft?.prompt,
      composerDraftHasUserContent(draft),
    );
    const api = readLocalApi();
    // What was written is asked about before it is dropped, in T3 Code's own confirm box.
    if (written && api) {
      cancelling.current = true;
      const confirmed = await settlePromise(() =>
        api.dialogs.confirm(gt`Discard what you wrote?`, { variant: "destructive" }),
      );
      cancelling.current = false;
      if (confirmed._tag === "Failure" || !confirmed.value) return;
    }
    await navigate({ to: "/board" });
    if (request !== undefined) focusAfterBoxDraft(request, false);
    // T3 Code leaves a draft's page when its draft is gone (ThreadRouteView.tsx), so what was
    // written is dropped once the Board's own page is showing.
    discardComposerDraftContent(draftId);
    useComposerDraftStore.getState().clearDraftThread(draftId);
    useBoxDraftStore.getState().forget(group.id);
  };

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      {/* Its own layer, so nothing of the Board shows above the panel's backdrop. */}
      <div inert className="relative z-0 flex min-h-0 min-w-0 flex-1 flex-col">
        <BoardPageBody />
      </div>
      <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/50 p-4">
        <div
          role="dialog"
          aria-labelledby={titleId}
          // T3 Code's chat header names a thread, and a Box is not one yet, so it takes no room.
          className="flex h-full max-h-[34rem] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-border bg-background shadow-2xl outline-none [--workspace-topbar-height:0px] [&_[data-chat-header]]:hidden"
          // The panel can hold focus itself, so Escape closes it wherever focus was in it.
          tabIndex={-1}
          onBlur={(event) => {
            // T3 Code's composer lets go of focus on Escape. Focus that goes nowhere stays in the
            // panel, so the next Escape closes it.
            if (event.relatedTarget === null) event.currentTarget.focus();
          }}
          onKeyDown={(event) => {
            // Escape first closes what T3 Code's composer has open, such as its skill list, and
            // what an input method shows while text is composed.
            if (event.key !== "Escape" || event.defaultPrevented) return;
            if (event.nativeEvent.isComposing) return;
            // The key stops here: it would go on to close the confirm box it has just opened.
            event.stopPropagation();
            void cancel();
          }}
        >
          <div className="flex shrink-0 items-center gap-3 border-b border-border px-4 py-2.5">
            <h2 id={titleId} className="text-sm font-medium">
              {editing ? gt`Edit Box` : gt`Add Box`}
            </h2>
            <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
              {editing ? (
                <T>Send saves the Box. No chat starts.</T>
              ) : (
                <T>Send adds the Box to the Board. No chat starts.</T>
              )}
            </p>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={gt`Cancel`}
              onClick={() => void cancel()}
            >
              <XIcon />
            </Button>
          </div>
          <div className="flex min-h-0 min-w-0 flex-1">{children}</div>
        </div>
      </div>
    </div>
  );
}
