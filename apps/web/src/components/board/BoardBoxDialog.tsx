import { useAtomValue } from "@effect/atom-react";
import type { BoardPoint } from "@t3tools/client-runtime/board/canvas";
import { resolveProviderSkillsForCwd } from "@t3tools/client-runtime/providerSkills";
import { scheduledTaskDefaultModel } from "@t3tools/client-runtime/scheduled-task-model";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { type BoardBox, BoardBoxId, type BoardOperation } from "@t3tools/contracts/board";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { formatProviderSkillDisplayName } from "@t3tools/shared/inlineSkills";
import { createModelSelection } from "@t3tools/shared/model";
import { T, useGT } from "gt-react";
import { useId, useState } from "react";

import { useEnvironmentSettings } from "../../hooks/useSettings";
import { randomUUID } from "../../lib/utils";
import { getCustomModelOptionsByInstance, selectsPlanAgent } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { searchProviderSkills } from "../../providerSkillSearch";
import { useProjects } from "../../state/entities";
import { useManagedPolicy } from "../../state/managedPolicy";
import { providersIgnoringCheckedAtAtom } from "../../state/server";
import { textDirection } from "../../textDirection";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { TraitsPicker } from "../chat/TraitsPicker";
import { useProviderWorkspaceSnapshotRefresh } from "../chat/useProviderWorkspaceSnapshotRefresh";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "../settings/settingsLayout";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { useApplyBoard } from "./useBoard";

/** What the Box dialog was opened for: a new Box at a point of the Board, or a Box to edit. */
export type BoardBoxDialogRequest =
  | { readonly mode: "add"; readonly at: BoardPoint }
  | { readonly mode: "edit"; readonly box: BoardBox };

// R4: the four things a Box has, and nothing else.
type BoxDraft = Pick<BoardBox, "prompt" | "skill" | "location" | "model">;

const EMPTY_DRAFT: BoxDraft = { prompt: "", skill: null, location: null, model: null };

const sameModel = (a: ModelSelection | null, b: ModelSelection | null) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * The dialog that adds a Box or edits one that has not been started. R4: it asks for a prompt, a
 * skill, a location and a model, and the model is chosen with T3 Code's own model picker
 * (apps/web/src/components/chat/ProviderModelPicker.tsx), which starts on the location's default
 * model as T3 Code's composer does.
 */
export function BoardBoxDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly request: BoardBoxDialogRequest;
  readonly onClose: () => void;
}) {
  const { environmentId, request, onClose } = props;
  const gt = useGT();
  const formId = useId();
  const apply = useApplyBoard(environmentId);
  const opened: BoxDraft = request.mode === "edit" ? request.box : EMPTY_DRAFT;
  const [draft, setDraft] = useState<BoxDraft>(opened);
  const [saving, setSaving] = useState(false);

  const settings = useEnvironmentSettings(environmentId);
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(environmentId));
  const managedPolicy = useManagedPolicy(environmentId);
  // A location that was archived after it was chosen stays listed, so the Box still shows it.
  const projects = useProjects().filter(
    (project) =>
      project.environmentId === environmentId &&
      (project.archivedAt == null || project.id === draft.location),
  );
  const project = projects.find((candidate) => candidate.id === draft.location) ?? null;

  const instanceEntries = providerInstanceEntriesFor(providers, settings, project?.id ?? null);
  const draftModel = draft.model;
  const selection =
    draftModel !== null &&
    instanceEntries.some((entry) => entry.instanceId === draftModel.instanceId && entry.enabled)
      ? draftModel
      : scheduledTaskDefaultModel({ settings, providers, managedPolicy }, project);
  const activeEntry = instanceEntries.find((entry) => entry.instanceId === selection?.instanceId);
  const modelOptionsByInstance = getCustomModelOptionsByInstance(
    settings,
    providers,
    selection?.instanceId,
    selection?.model,
    { keepHiddenSelection: true },
  );

  // R18: the skills T3 Code lists for the chosen provider in the chosen location, as its composer
  // offers them. The folder's own skills are scanned while the dialog is open.
  const provider = providers.find((entry) => entry.instanceId === selection?.instanceId);
  useProviderWorkspaceSnapshotRefresh({
    environmentId,
    gitCwd: project?.workspaceRoot ?? null,
    instanceId: selection?.instanceId,
  });
  const listedSkills =
    provider === undefined
      ? []
      : searchProviderSkills(resolveProviderSkillsForCwd(provider, project?.workspaceRoot), "");
  const skill = draft.skill;
  // A skill the Box already has stays listed when another provider or folder does not offer it.
  const skills =
    skill === null || listedSkills.some((entry) => entry.name === skill)
      ? listedSkills.map((entry) => ({
          name: entry.name,
          label: formatProviderSkillDisplayName(entry),
        }))
      : [
          { name: skill, label: skill },
          ...listedSkills.map((entry) => ({
            name: entry.name,
            label: formatProviderSkillDisplayName(entry),
          })),
        ];

  const save = async () => {
    const next: BoxDraft = { ...draft, model: selection };
    // Only what was changed is sent, so a change another client made meanwhile is kept.
    const changes = {
      ...(next.prompt === opened.prompt ? {} : { prompt: next.prompt }),
      ...(next.skill === opened.skill ? {} : { skill: next.skill }),
      ...(next.location === opened.location ? {} : { location: next.location }),
      ...(sameModel(next.model, opened.model) ? {} : { model: next.model }),
    };
    const operation: BoardOperation =
      request.mode === "add"
        ? {
            type: "box.add",
            box: { id: BoardBoxId.make(randomUUID()), ...request.at, ...next, threadId: null },
          }
        : { type: "box.update", id: request.box.id, ...changes };
    if (request.mode === "edit" && Object.keys(changes).length === 0) {
      onClose();
      return;
    }
    setSaving(true);
    const applied = await apply([operation]);
    setSaving(false);
    // What was typed stays open until the Board holds it, so a refused change loses no text.
    if (applied === null) return;
    if (applied[0] !== true && request.mode === "edit") {
      toastManager.add({
        type: "error",
        title: gt`The Box was not changed`,
        description: gt`It was started or removed on another client.`,
      });
      return;
    }
    onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup className="sm:max-w-xl">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <DialogHeader>
            <DialogTitle>{request.mode === "add" ? gt`Add Box` : gt`Edit Box`}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${formId}-prompt`}>
                  <T>Prompt</T>
                </Label>
                <Textarea
                  autoFocus
                  id={`${formId}-prompt`}
                  rows={10}
                  value={draft.prompt}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, prompt: event.target.value }))
                  }
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${formId}-location`}>
                  <T>Location</T>
                </Label>
                <Select<ProjectId | null>
                  value={draft.location}
                  onValueChange={(location) => setDraft((current) => ({ ...current, location }))}
                >
                  <SelectTrigger id={`${formId}-location`} size="sm">
                    <SelectValue>
                      {project === null ? (
                        <span className="text-muted-foreground">
                          <T>Choose a project</T>
                        </span>
                      ) : (
                        <span dir={textDirection(project.title)}>{project.title}</span>
                      )}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {projects.map((candidate) => (
                      <SelectItem key={candidate.id} value={candidate.id}>
                        <span dir={textDirection(candidate.title)}>{candidate.title}</span>
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label>
                  <T>Model</T>
                </Label>
                <div className="flex flex-wrap items-center gap-1.5">
                  <ProviderModelPicker
                    // With no provider there is nothing to pick; the picker then shows its own empty state.
                    activeInstanceId={
                      selection?.instanceId ??
                      instanceEntries[0]?.instanceId ??
                      ("" as ProviderInstanceId)
                    }
                    environmentId={environmentId}
                    instanceEntries={instanceEntries}
                    isComposerOwned={false}
                    lockedProvider={null}
                    model={selection?.model ?? ""}
                    modelOptionsByInstance={modelOptionsByInstance}
                    settingLabel={gt`Model`}
                    triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
                    workspaceCwd={project?.workspaceRoot ?? null}
                    onInstanceModelChange={(instanceId, model) =>
                      setDraft((current) => ({
                        ...current,
                        model: createModelSelection(instanceId, model),
                      }))
                    }
                  />
                  {selection && activeEntry ? (
                    <TraitsPicker
                      allowPromptInjectedEffort={false}
                      includePlanAgent={selectsPlanAgent(selection.options)}
                      model={selection.model}
                      modelOptions={selection.options ?? []}
                      models={activeEntry.models}
                      provider={activeEntry.driverKind}
                      triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
                      onModelOptionsChange={(options) =>
                        setDraft((current) => ({
                          ...current,
                          model: createModelSelection(
                            selection.instanceId,
                            selection.model,
                            options,
                          ),
                        }))
                      }
                    />
                  ) : null}
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${formId}-skill`}>
                  <T>Skill</T>
                </Label>
                <Select<string | null>
                  value={skill}
                  onValueChange={(next) =>
                    setDraft((current) => ({ ...current, skill: next as BoxDraft["skill"] }))
                  }
                >
                  <SelectTrigger id={`${formId}-skill`} size="sm">
                    <SelectValue>
                      {skill === null ? (
                        <span className="text-muted-foreground">
                          <T>No skill</T>
                        </span>
                      ) : (
                        (skills.find((entry) => entry.name === skill)?.label ?? skill)
                      )}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value={null}>
                      <T>No skill</T>
                    </SelectItem>
                    {skills.map((entry) => (
                      <SelectItem key={entry.name} value={entry.name}>
                        {entry.label}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={saving}>
              {request.mode === "add" ? gt`Add Box` : gt`Save`}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
