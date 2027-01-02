import {
  BOARD_TRIGGER_WORKFLOW_EVENTS,
  incompleteTrigger,
  nameForEvent,
  newWorkflowTriggerForm,
  triggerOfWorkflowForm,
  type WorkflowTriggerForm,
  workflowTriggerForm,
} from "@t3tools/client-runtime/board/triggers";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT, useMessages } from "gt-react";
import { useId, useState } from "react";

import { useProjects } from "../../state/entities";
import { textDirection } from "../../textDirection";
import { Field } from "../settings/ScheduledTasksSettings";
import { Input } from "../ui/input";
import {
  TriggerChoice,
  TriggerDialogFrame,
  TriggerEnabledField,
  TriggerNameField,
  TriggerNote,
  triggerNoteId,
  TriggerProjectField,
  TriggerWarning,
  WorkflowsOffWarning,
} from "./BoardTriggerDialogParts";
import { type OpenedTrigger, useSaveTrigger } from "./useSaveTrigger";

/**
 * R46: sets up a `workflow` Trigger: a new pull request or issue that T3 Code's own workflows
 * find. The Board's server keeps the workflow file for it, so there is nothing to copy.
 */
export function BoardWorkflowTriggerDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly opened: OpenedTrigger<"workflow">;
  readonly onClose: () => void;
}) {
  const { environmentId, opened, onClose } = props;
  const gt = useGT();
  const messages = useMessages();
  const formId = useId();
  const saveTrigger = useSaveTrigger(environmentId, opened);
  const projects = useProjects().filter((project) => project.environmentId === environmentId);
  const [base] = useState(() =>
    opened.mode === "add"
      ? newWorkflowTriggerForm(opened.preset, messages(opened.preset.title), opened.project)
      : workflowTriggerForm({ ...opened.trigger, on: opened.on }),
  );
  const [form, setForm] = useState(base);
  const [saving, setSaving] = useState(false);
  const change = (changed: Partial<WorkflowTriggerForm>) =>
    setForm((current) => ({ ...current, ...changed }));
  const labelsId = `${formId}-labels`;
  const queryId = `${formId}-query`;

  const save = async () => {
    setSaving(true);
    const closes = await saveTrigger({
      before: opened.mode === "add" ? null : triggerOfWorkflowForm(base),
      after: triggerOfWorkflowForm(form),
      problems: incompleteTrigger({ type: "workflow", ...form }, projects, messages),
    });
    setSaving(false);
    if (closes) onClose();
  };

  return (
    <TriggerDialogFrame
      description={gt`Starts the steps after it for each new pull request or issue of a project. T3 Code's own workflows find them, so no webhook is needed.`}
      environmentId={environmentId}
      saveLabel={opened.mode === "add" ? gt`Add` : gt`Save`}
      saving={saving}
      title={opened.mode === "add" ? gt`New workflow Trigger` : gt`Edit workflow Trigger`}
      type="workflow"
      onClose={onClose}
      onSave={() => void save()}
    >
      <TriggerNameField
        controlId={`${formId}-name`}
        name={form.name}
        triggerId={opened.mode === "add" ? null : opened.trigger.id}
        onChange={(name) => change({ name })}
      />
      <TriggerProjectField
        controlId={`${formId}-project`}
        environmentId={environmentId}
        location={form.location}
        saved={base.location}
        onPick={(location) => change({ location })}
      />
      <TriggerChoice
        controlId={`${formId}-event`}
        label={gt`Starts on`}
        note={
          form.event === "issues"
            ? gt`A new issue of this project's tracker starts the steps. A Box names it as ${{ url: "${trigger.body.url}" }} and ${{ title: "${trigger.body.title}" }}.`
            : gt`A new pull request of this project's repository starts the steps. A Box names it as ${{ url: "${trigger.body.url}" }} and ${{ title: "${trigger.body.title}" }}.`
        }
        options={BOARD_TRIGGER_WORKFLOW_EVENTS.map((each) => ({
          value: each.event,
          title: messages(each.title),
        }))}
        value={form.event}
        onPick={(event) => change({ event, name: nameForEvent(form.name, event, messages) })}
      />
      <WorkflowsOffWarning environmentId={environmentId} />
      {form.event === "issues" ? (
        <TriggerWarning
          title={<T>Anyone who can open an issue in this tracker can start these steps</T>}
        >
          <T>
            On a public tracker, a stranger can. The query does not limit who: the filters of a
            webhook Trigger can.
          </T>
        </TriggerWarning>
      ) : (
        <TriggerWarning
          title={<T>Anyone who can open a pull request in this repository can start these steps</T>}
        >
          <T>
            On a public repository, a stranger can. The query does not limit who: the filters of a
            webhook Trigger can.
          </T>
        </TriggerWarning>
      )}
      {form.event === "issues" ? (
        <div className="space-y-2">
          <Field hint={gt`optional`} htmlFor={labelsId} label={gt`Labels`}>
            <Input
              aria-describedby={triggerNoteId(labelsId)}
              dir={textDirection(form.labels)}
              id={labelsId}
              placeholder={gt`bug, help wanted`}
              value={form.labels}
              onChange={(event) => change({ labels: event.target.value })}
            />
          </Field>
          <TriggerNote controlId={labelsId}>
            <T>
              Only issues that carry all of these, separated by commas; a label can't contain a
              comma. Empty for any.
            </T>
          </TriggerNote>
        </div>
      ) : null}
      <div className="space-y-2">
        <Field hint={gt`optional`} htmlFor={queryId} label={gt`Query`}>
          <Input
            aria-describedby={triggerNoteId(queryId)}
            dir={textDirection(form.query)}
            id={queryId}
            value={form.query}
            onChange={(event) => change({ query: event.target.value })}
          />
        </Field>
        <TriggerNote controlId={queryId}>
          <T>Plain words to search for, such as words of the title. Empty for all.</T>
        </TriggerNote>
      </div>
      <TriggerEnabledField
        controlId={`${formId}-enabled`}
        paused={form.paused}
        onChange={(paused) => change({ paused })}
      />
    </TriggerDialogFrame>
  );
}
