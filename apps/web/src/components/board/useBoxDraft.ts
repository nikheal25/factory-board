import {
  type BoxDraftRequest,
  boxDraftGroup,
  boxDraftHoldsWriting,
  boxDraftOperations,
  boxDraftRefusal,
  isBoxDraftGroup,
  replacedBoxDraftGroups,
} from "@t3tools/client-runtime/board/box";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { BoardBox } from "@t3tools/contracts/board";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ThreadGroup } from "@t3tools/contracts/orchestrationV2";
import { subCanvasProject } from "@t3tools/shared/board";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useRef } from "react";

import { openCommandPalette } from "../../commandPaletteBus";
import {
  composerDraftHasUserContent,
  DraftId,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { pickHomeProject } from "../../homeDraft";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { discardComposerDraftContent } from "../../lib/discardComposerDraft";
import { randomUUID } from "../../lib/utils";
import { requestWorkspaceFocus } from "../../lib/workspaceFocus";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { readProjects, readVisibleThreadShells } from "../../state/entities";
import { readEnvironment, readPrimaryEnvironmentId } from "../../state/environments";
import { environmentSummaries } from "../../state/presentation";
import type { ComposerSendSnapshot } from "../ChatView.logic";
import { toastManager } from "../ui/toast";
import { useBoxDraftStore } from "./boxDraftStore";
import { readShownBoard, useApplyBoard } from "./useBoard";

/**
 * Before a Box is written: drops the Box drafts that were left with nothing written, and the
 * earlier draft of a Box that is opened to edit again, so none piles up in T3 Code's list of
 * unsent drafts. A Box that was left half written keeps its draft.
 */
function discardLeftBoxDrafts(request: BoxDraftRequest): void {
  const drafts = useComposerDraftStore.getState();
  const { requests, forget } = useBoxDraftStore.getState();
  const replaced = new Set(replacedBoxDraftGroups(requests, request));
  const kept = new Set<string>();
  for (const [key, session] of Object.entries(drafts.draftThreadsByThreadKey)) {
    if (!isBoxDraftGroup(session.group)) continue;
    const draftId = DraftId.make(key);
    const draft = drafts.getComposerDraft(draftId);
    if (
      !replaced.has(session.group.id) &&
      boxDraftHoldsWriting(
        requests[session.group.id],
        draft?.prompt,
        composerDraftHasUserContent(draft),
      )
    ) {
      kept.add(session.group.id);
      continue;
    }
    discardComposerDraftContent(draftId);
    drafts.clearDraftThread(draftId);
  }
  for (const groupId of Object.keys(requests)) {
    if (!kept.has(groupId)) forget(groupId);
  }
}

/**
 * The project T3 Code's home page opens on (homeDraft.ts), among the projects of the machine the
 * Board is on. Null when that machine has no project.
 */
export function readBoardHomeProject(environmentId: EnvironmentId): EnvironmentProject | null {
  const primaryId = readPrimaryEnvironmentId();
  return pickHomeProject({
    projects: readProjects().filter((project) => project.environmentId === environmentId),
    threads: readVisibleThreadShells(),
    connectedEnvironmentIds: appAtomRegistry.get(environmentSummaries.connectedEnvironmentIdsAtom),
    primary: primaryId === null ? null : readEnvironment(primaryId),
  });
}

/**
 * R18: returns the function that opens T3 Code's own new-chat view (components/ChatView.tsx) to
 * write a Box. Pass the Box to edit, or null for a new Box. The view opens on the Box's location.
 * R32: a new Box opens on its Sub-canvas's project (`subCanvasProject`), else where T3 Code's
 * home page opens, among the projects of the Board's machine.
 */
export function useOpenBoxDraft(environmentId: EnvironmentId) {
  const openDraft = useNewThreadHandler();
  return async (request: BoxDraftRequest, box: BoardBox | null): Promise<void> => {
    const board = readShownBoard(environmentId);
    const wanted =
      box?.location ??
      (request.mode === "add" && board !== null
        ? subCanvasProject(board, request.subCanvasId)
        : null);
    const project =
      readProjects().find(
        (candidate) => candidate.environmentId === environmentId && candidate.id === wanted,
      ) ?? readBoardHomeProject(environmentId);
    if (project === null) {
      // No project to open the page on: T3 Code's own "Add project" is how one is added.
      openCommandPalette({ open: "add-project" });
      return;
    }
    discardLeftBoxDrafts(request);
    const group = boxDraftGroup(randomUUID());
    useBoxDraftStore.getState().remember(group.id, request);
    const opened = await openDraft(scopeProjectRef(project.environmentId, project.id), {
      group,
      // The Box belongs to this machine's Board, so T3 Code does not route its draft to another.
      environmentSelection: "manual",
      // R7: a Box's chat starts in the project's own folder.
      envMode: "local",
      ...(box === null ? {} : { prompt: box.prompt }),
    });
    if (opened === null || box === null) return;
    const drafts = useComposerDraftStore.getState();
    if (box.model !== null) {
      // The Box's own options and no others: the draft starts with the ones that were used last.
      drafts.setModelSelection(opened.draftId, box.model, { explicit: true, replaceOptions: true });
    }
    // R7: the composer shows the access its draft holds, so the Box's access is put there.
    if (box.runtimeMode !== undefined) drafts.setRuntimeMode(opened.draftId, box.runtimeMode);
  };
}

/**
 * Where focus goes once the panel a Box was written in has closed, asked of T3 Code's own focus
 * (lib/workspaceFocus.ts): the Box, or the "+ Box" that was used when no Box was saved.
 */
export function focusAfterBoxDraft(request: BoxDraftRequest, saved: boolean): void {
  const selector =
    saved || request.mode === "edit"
      ? `[data-board-box="${request.id}"]`
      : request.subCanvasId === null
        ? undefined
        : `[data-board-add-box="${request.subCanvasId}"]`;
  requestWorkspaceFocus({ area: "board", ...(selector === undefined ? {} : { selector }) });
}

// R4: a Box has a prompt, a location and a model. Anything else the composer can attach to a
// message has nowhere to go in a Box.
const holdsTextOnly = (snapshot: ComposerSendSnapshot) =>
  snapshot.replyTo === null &&
  snapshot.attachments.length +
    snapshot.terminalContexts.length +
    snapshot.previewAnnotations.length +
    snapshot.reviewComments.length +
    snapshot.threadContexts.length +
    snapshot.environmentContexts.length ===
    0;

/**
 * R18: returns the function T3 Code's send calls for a draft that is a Box being written
 * (apps/web/src/components/chat/useComposerSend.ts). It saves the Box to the Board with the
 * operations any agent can send, starts no chat, and goes back to the Board. A Box that could not
 * be saved stays on the page with what was written. `environmentId` is the draft's machine.
 */
export function useSaveBoxDraft(environmentId: EnvironmentId) {
  const gt = useGT();
  const apply = useApplyBoard(environmentId);
  const navigate = useNavigate();
  // Send can be pressed again while the Board is still answering.
  const saving = useRef(false);
  return async (input: {
    readonly draftId: DraftId;
    readonly group: ThreadGroup;
    readonly snapshot: ComposerSendSnapshot;
    readonly location: ProjectId;
    readonly model: ModelSelection;
  }): Promise<void> => {
    if (saving.current) return;
    const refuse = (description: string) => {
      toastManager.add({ type: "error", title: gt`The Box was not saved`, description });
    };
    const { requests, forget } = useBoxDraftStore.getState();
    const request = requests[input.group.id];
    const drafts = useComposerDraftStore.getState();
    const refusal = boxDraftRefusal({
      request,
      environmentId,
      textOnly: holdsTextOnly(input.snapshot),
      startsInProjectFolder: drafts.getDraftSession(input.draftId)?.envMode !== "worktree",
    });
    if (request === undefined || refusal !== null) {
      refuse(
        refusal === "elsewhere"
          ? gt`Choose a project on the machine this Board is on.`
          : refusal === "attached"
            ? gt`A Box holds text only. Remove what is attached.`
            : refusal === "worktree"
              ? gt`A Box starts in the project's own folder. Choose the current checkout.`
              : gt`Add or edit it from the Board again.`,
      );
      return;
    }
    // R7: the access chosen in T3 Code's composer is the access the Box's chat starts with. None
    // chosen: the Box holds none, and its chat starts with the location's default.
    const runtimeMode = drafts.getComposerDraft(input.draftId)?.runtimeMode ?? undefined;
    const operations = boxDraftOperations(
      request,
      {
        prompt: input.snapshot.messageText,
        location: input.location,
        model: input.model,
        ...(runtimeMode === undefined ? {} : { runtimeMode }),
      },
      readShownBoard(environmentId),
    );
    if (operations.length > 0) {
      saving.current = true;
      const applied = await apply(operations);
      saving.current = false;
      // A failed request has already told the owner why.
      if (applied === null) return;
      if (applied.at(-1) !== true) {
        refuse(
          request.mode === "edit"
            ? gt`It was started or removed on another client.`
            : gt`Add or edit it from the Board again.`,
        );
        return;
      }
      const saved = operations.at(-1);
      if (saved?.type === "box.add") {
        useBoxDraftStore.getState().setAdded(environmentId, { x: saved.box.x, y: saved.box.y });
      }
    }
    forget(input.group.id);
    await navigate({ to: "/board" });
    focusAfterBoxDraft(request, true);
    // T3 Code leaves a draft's page when its draft is gone (ThreadRouteView.tsx), so the draft is
    // removed once the Board is showing.
    useComposerDraftStore.getState().clearDraftThread(input.draftId);
  };
}
