import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { isBoardGroup } from "@t3tools/shared/board";
import { Link } from "@tanstack/react-router";
import { T } from "gt-react";

import { useQuietThreadShellSelector } from "../../state/entities";
import {
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";

/**
 * The way back to the Board from one of its chats, as the design's breadcrumb (R24). T3 Code's
 * chat header (../chat/ChatHeader.tsx) puts it first in its own breadcrumb. R5: a chat is one of
 * the Board's by its thread group, so nothing of the Board is loaded to show it.
 */
export function BoardChatCrumb(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const ofBoard = useQuietThreadShellSelector(
    scopeThreadRef(props.environmentId, props.threadId),
    (shell) => isBoardGroup(shell?.group),
  );
  if (!ofBoard) return null;
  return (
    <>
      <WorkspaceBreadcrumbItem>
        <Link
          to="/board"
          className="inline-flex min-w-0 max-w-full items-center rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden focus-visible:ring-inset"
          // T3 Code's header: leaving by a breadcrumb button abandons an unfinished title.
          data-abandons-rename
        >
          <WorkspaceBreadcrumbText>
            <T context="page title, the Factory Board">Board</T>
          </WorkspaceBreadcrumbText>
        </Link>
      </WorkspaceBreadcrumbItem>
      <WorkspaceBreadcrumbSeparator>
        <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
      </WorkspaceBreadcrumbSeparator>
    </>
  );
}
