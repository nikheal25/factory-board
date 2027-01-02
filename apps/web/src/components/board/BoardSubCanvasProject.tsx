import { useAtomValue } from "@effect/atom-react";
import { scopedProjectKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  isPickableProjectMember,
  pickableProjectGroups,
  resolveProjectDisplayTitle,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { BoardSubCanvasId } from "@t3tools/contracts/board";
import { resolveEnvironmentMachineKind } from "@t3tools/contracts/server";

import { openCommandPalette } from "../../commandPaletteBus";
import { useScratchProject } from "../../hooks/useScratchProject";
import { useClientSettings } from "../../hooks/useSettings";
import { projectGroupsSpanEnvironments } from "../../sidebarProjectGrouping";
import { useProjects } from "../../state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { DraftHeroProjectPicker } from "../chat/DraftHeroHeadline";
import { useSortedProjectGroups } from "../CommandPaletteLookups";
import { useApplyBoard, useSubCanvasLocations, useSubCanvasSelectedProject } from "./useBoard";
import { BOARD_CONTROL_PROPS } from "./useBoardPointerDrag";

/**
 * R32: the project of a Sub-canvas, as T3 Code's own project dropdown of the new-chat page
 * (`DraftHeroProjectPicker` in ../chat/DraftHeroHeadline.tsx), fed as that page feeds it. Picking
 * a project is the Board operation `subCanvas.update` with `location`. Draw it only for a
 * connection that may change the Board.
 */
export function BoardSubCanvasProject(props: {
  readonly environmentId: EnvironmentId;
  readonly subCanvasId: BoardSubCanvasId;
}) {
  const { environmentId, subCanvasId } = props;
  const locations = useSubCanvasLocations(environmentId, subCanvasId);
  const selected = useSubCanvasSelectedProject(environmentId, subCanvasId);
  const apply = useApplyBoard(environmentId);
  const projects = useProjects();
  const projectGroupingSettings = useClientSettings(selectProjectGroupingSettings);
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { scratchWorkspaceRootFor } = useScratchProject();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const environmentLabelById = new Map(
    environments.map((environment) => [environment.environmentId, environment.label] as const),
  );
  const projectGroups = useSortedProjectGroups(environmentLabelById);
  // A Box starts its chat on the machine its Board is on, so only that machine's projects are
  // offered. T3 Code lists two checkouts of one repository as one project, and so does this.
  const onBoardMachine = (project: EnvironmentProject) =>
    project.environmentId === environmentId && isPickableProjectMember(project);
  const pickableGroups = pickableProjectGroups(projectGroups).filter((group) =>
    group.memberProjects.some(onBoardMachine),
  );
  const environmentMachineById = new Map(
    environments.map(
      (environment) =>
        [
          environment.environmentId,
          resolveEnvironmentMachineKind(environment.serverConfig),
        ] as const,
    ),
  );
  const projectOf = (location: (typeof locations)[number]) =>
    projects.find((project) => project.environmentId === environmentId && project.id === location);
  // The one project everything is in is the selected one. Otherwise the projects are named
  // together and none is the selected one, so picking any of them puts every Box there.
  const activeProject = selected === null ? undefined : projectOf(selected);
  const activeProjectRef = selected === null ? null : scopeProjectRef(environmentId, selected);
  const activeProjectKey =
    activeProjectRef === null
      ? ""
      : (projectGroups.find((group) =>
          group.memberProjectRefs.some(
            (projectRef) => scopedProjectKey(projectRef) === scopedProjectKey(activeProjectRef),
          ),
        )?.projectKey ?? "");
  // T3 Code names two checkouts of one repository alike, so a name is shown once.
  const titles = [
    ...new Set(
      locations.map((location) => {
        const project = projectOf(location);
        return project === undefined
          ? location
          : resolveProjectDisplayTitle(project, projects, projectGroupingSettings);
      }),
    ),
  ];
  const putAt = (location: ProjectId) =>
    void apply([{ type: "subCanvas.update", id: subCanvasId, location }]);

  const selectProject = (picked: EnvironmentProject) => {
    // T3 Code can name the project on another machine; the Board takes the one on its own.
    const here = onBoardMachine(picked)
      ? picked
      : pickableGroups
          .find((group) =>
            group.memberProjectRefs.some(
              (projectRef) =>
                projectRef.environmentId === picked.environmentId &&
                projectRef.projectId === picked.id,
            ),
          )
          ?.memberProjects.find(onBoardMachine);
    if (here !== undefined) putAt(here.id);
  };

  return (
    <div className="flex min-w-14 shrink items-center px-1 text-xs" {...BOARD_CONTROL_PROPS}>
      <DraftHeroProjectPicker
        pickableGroups={pickableGroups}
        activeProjectRef={activeProjectRef}
        activeProjectKey={activeProjectKey}
        resolvedProjectTitle={titles.length === 0 ? null : titles.join(", ")}
        isScratchDraft={
          activeProject !== undefined &&
          isScratchProject(activeProject, scratchWorkspaceRootFor(activeProject.environmentId))
        }
        showProjectEnvironments={projectGroupsSpanEnvironments(pickableGroups)}
        primaryEnvironmentId={primaryEnvironmentId}
        environmentMachineById={environmentMachineById}
        keybindings={keybindings}
        scratchWorkspaceRootFor={scratchWorkspaceRootFor}
        onSelectProject={selectProject}
        // T3 Code's own "Add project". As on the new-chat page, the project that is added is the
        // one picked: here for the Sub-canvas, when it is on the Board's machine.
        onOpenAddProject={() =>
          openCommandPalette({
            open: "add-project",
            onProjectAdded: (added) => {
              if (added.environmentId === environmentId) putAt(added.projectId);
            },
          })
        }
      />
    </div>
  );
}
