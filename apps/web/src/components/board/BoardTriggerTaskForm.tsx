import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react";

import { useProjects } from "../../state/entities";
import {
  ScheduledTaskEditorDialog,
  type ScheduledTaskTriggerForm,
} from "../settings/ScheduledTasksSettings";
import { SettingsScopeProvider } from "../settings/SettingsScopeContext";
import { TRIGGER_PAUSED_NOTE, TriggerId } from "./BoardTriggerDialogParts";
import {
  newTriggerDraft,
  triggerDraft,
  triggerDraftProblems,
  triggerOfDraft,
} from "./boardTriggerForm.logic";
import { type OpenedTrigger, useSaveTrigger } from "./useSaveTrigger";

// An empty search is T3 Code's scope for every project (../settings/settingsScope.ts).
const EVERY_PROJECT = {};
const keepScope = () => {};

/**
 * R40, R46: T3 Code's own task form (../settings/ScheduledTasksSettings.tsx) set up for a
 * `webhook` or a `schedule` Trigger. `words` is what the dialog of that one type says and adds.
 * It opens with the Trigger the Board holds, never with the task T3 Code watches with.
 */
export function BoardTriggerTaskForm(props: {
  readonly environmentId: EnvironmentId;
  readonly opened: OpenedTrigger<"webhook" | "schedule">;
  readonly words: Omit<
    ScheduledTaskTriggerForm,
    "projectId" | "triggerId" | "saveLabel" | "enabledNote" | "onSubmit"
  >;
  readonly onClose: () => void;
}) {
  const { environmentId, opened, onClose } = props;
  const gt = useGT();
  const messages = useMessages();
  const save = useSaveTrigger(environmentId, opened);
  const projects = useProjects().filter((project) => project.environmentId === environmentId);
  const location = opened.mode === "add" ? opened.project : opened.trigger.location;
  return (
    <SettingsScopeProvider search={EVERY_PROJECT} onChange={keepScope}>
      <ScheduledTaskEditorDialog
        finalFocus={undefined}
        initialEnvironmentId={environmentId}
        task={null}
        template={
          opened.mode === "add"
            ? newTriggerDraft(opened.preset, messages(opened.preset.title), opened.openedAt)
            : triggerDraft({ ...opened.trigger, on: opened.on })
        }
        trigger={{
          ...props.words,
          projectId: projects.find((project) => project.id === location)?.id ?? "",
          triggerId: opened.mode === "add" ? null : <TriggerId id={opened.trigger.id} />,
          saveLabel: opened.mode === "add" ? gt`Add` : gt`Save`,
          enabledNote: messages(TRIGGER_PAUSED_NOTE),
          onSubmit: (base, draft) => {
            const before = opened.mode === "add" ? null : triggerOfDraft(base);
            return save({
              before,
              after: triggerOfDraft(draft),
              problems: triggerDraftProblems(before, draft, projects, Date.now(), messages),
            });
          },
        }}
        onClose={onClose}
      />
    </SettingsScopeProvider>
  );
}
