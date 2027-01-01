import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { isElectron } from "~/env";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { boardEnvironment } from "../../state/board";
import {
  useConnectedEnvironmentIds,
  useEnvironment,
  usePrimaryEnvironmentId,
} from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { SidebarInset } from "../ui/sidebar";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { BoardCanvas } from "./BoardCanvas";
import { useCanEditBoard, useShownBoard } from "./useBoard";

function BoardMessage({ children }: { readonly children: React.ReactNode }) {
  return (
    <p className="flex min-h-0 flex-1 items-center justify-center px-6 text-center text-sm text-muted-foreground">
      {children}
    </p>
  );
}

function EnvironmentBoard({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const board = useShownBoard(environmentId);
  const canEdit = useCanEditBoard(environmentId);
  const { error } = useEnvironmentQuery(boardEnvironment.board({ environmentId, input: {} }));
  if (board !== null) {
    return <BoardCanvas board={board} canEdit={canEdit} environmentId={environmentId} />;
  }
  return (
    <BoardMessage>{error === null ? <T>Opening the Board…</T> : <span>{error}</span>}</BoardMessage>
  );
}

/**
 * The Board with its header, to fill the main area: the one Board of the environment this client
 * is on. It shows the primary environment's Board; a client with no primary shows the first
 * environment that connects and stays on it.
 */
export function BoardPageBody() {
  const gt = useGT();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const connectedIds = useConnectedEnvironmentIds();
  const primaryIsKnown = useEnvironment(primaryEnvironmentId) !== null;
  // The Board that is open stays open while its environment reconnects, so a Box that is being
  // written is not lost to a server restart. Only an environment that is gone is left.
  const [openId, setOpenId] = useState<EnvironmentId | null>(null);
  const openIsKnown = useEnvironment(openId) !== null;
  const environmentId = primaryIsKnown
    ? primaryEnvironmentId
    : openIsKnown
      ? openId
      : (connectedIds[0] ?? null);
  if (!primaryIsKnown && environmentId !== openId) setOpenId(environmentId);
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <WorkspacePageHeader electron={isElectron} className="relative bg-background">
        <WorkspaceBreadcrumb ariaLabel={gt`Board breadcrumb`}>
          <WorkspaceBreadcrumbItem current>
            <h1 className="truncate">
              <T context="page title, the Factory Board">Board</T>
            </h1>
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
      </WorkspacePageHeader>
      {environmentId === null ? (
        <BoardMessage>
          <T>Connect to a T3 Code server to open the Board.</T>
        </BoardMessage>
      ) : (
        <EnvironmentBoard key={environmentId} environmentId={environmentId} />
      )}
    </div>
  );
}

/**
 * The Board page (R2): the Board drawn in the main area beside the left-hand list, which stays
 * as it is (R5).
 */
export function BoardPage() {
  const gt = useGT();
  return (
    <SidebarInset
      {...workspaceAreaProps("board", 1, gt`Board`)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <BoardPageBody />
    </SidebarInset>
  );
}
