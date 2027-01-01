import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  resolveProjectDisplayTitle,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { BoardSubCanvasId } from "@t3tools/contracts/board";
import { useGT } from "gt-react";

import { useClientSettings } from "../../hooks/useSettings";
import { useProject, useProjects } from "../../state/entities";
import { useProjectIconFallbacks } from "../../state/projects";
import { ProjectFavicon } from "../ProjectFavicon";
import { useSubCanvasLocations } from "./useBoard";

// One location, drawn as T3 Code's chat header draws the project a chat is in: its icon and its
// name (../chat/ChatHeader.tsx).
function LocationLabel(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}) {
  const project = useProject(scopeProjectRef(props.environmentId, props.projectId));
  const projects = useProjects();
  const grouping = useClientSettings(selectProjectGroupingSettings);
  const iconFallbacks = useProjectIconFallbacks(project, grouping);
  if (project === null) return <span className="truncate">{props.projectId}</span>;
  return (
    <span className="flex min-w-0 items-center gap-1">
      <ProjectFavicon className="size-3.5" fallbackProjects={iconFallbacks} project={project} />
      <span className="truncate">{resolveProjectDisplayTitle(project, projects, grouping)}</span>
    </span>
  );
}

/**
 * R29, R32: where a Sub-canvas is, shown in its header the way T3 Code shows where a chat is, to
 * a connection that cannot change the Board: the locations of its Boxes, else the project picked
 * for it. Nothing is drawn while it has neither.
 */
export function BoardSubCanvasLocation(props: {
  readonly environmentId: EnvironmentId;
  readonly subCanvasId: BoardSubCanvasId;
}) {
  const gt = useGT();
  const locations = useSubCanvasLocations(props.environmentId, props.subCanvasId);
  if (locations.length === 0) return null;
  return (
    <div
      aria-label={gt`Location`}
      className="flex min-w-0 shrink items-center gap-2 overflow-hidden px-1 text-xs text-muted-foreground"
      role="group"
    >
      {locations.map((projectId) => (
        <LocationLabel key={projectId} environmentId={props.environmentId} projectId={projectId} />
      ))}
    </div>
  );
}
