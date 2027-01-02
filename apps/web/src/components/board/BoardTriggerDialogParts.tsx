import { useAtomValue } from "@effect/atom-react";
import { triggerProjects } from "@t3tools/client-runtime/board/triggers";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { BoardStepId, BoardTriggerType } from "@t3tools/contracts/board";
import { Link } from "@tanstack/react-router";
import { msg, T, useGT, useMessages } from "gt-react";
import { TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useProjects } from "../../state/entities";
import { useEnvironment } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { textDirection } from "../../textDirection";
import { Field } from "../settings/ScheduledTasksSettings";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { BoardId } from "./BoardId";
import { BoardTriggerTypeIcon } from "./BoardTriggerTypeIcon";

/** R39: what Enabled off means for a Trigger, said in every Trigger dialog. */
export const TRIGGER_PAUSED_NOTE = msg(
  "A paused Trigger stays on the Board and starts nothing by itself.",
);

/** R46: the title of a Trigger dialog: the icon of its type and words that name the type. */
export function TriggerDialogTitle(props: {
  readonly type: BoardTriggerType;
  readonly children: ReactNode;
}) {
  return (
    <span className="flex items-center gap-2">
      <BoardTriggerTypeIcon className="size-4 shrink-0 text-muted-foreground" type={props.type} />
      {props.children}
    </span>
  );
}

/** R48: the id of the Trigger a dialog edits. A press copies it. */
export function TriggerId(props: { readonly id: BoardStepId }) {
  return (
    <div className="flex">
      <BoardId id={props.id} what="trigger" />
    </div>
  );
}

/** A warning in a Trigger dialog, in T3 Code's `Alert`. */
export function TriggerWarning(props: { readonly title: ReactNode; readonly children: ReactNode }) {
  return (
    <Alert size="compact" variant="warning">
      <TriangleAlertIcon />
      <AlertTitle>{props.title}</AlertTitle>
      <AlertDescription>{props.children}</AlertDescription>
    </Alert>
  );
}

/**
 * Says that T3 Code's Workflows is off and where to turn it on. Nothing while it is on. Its link
 * leaves the Board, so put it below the dialog's first field, which takes the focus.
 */
export function WorkflowsOffWarning(props: { readonly environmentId: EnvironmentId }) {
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(props.environmentId));
  if (settings?.workflowsEnabled !== false) return null;
  return (
    <TriggerWarning title={<T>Workflows is off</T>}>
      <p>
        <T>T3 Code runs no workflow until it is on.</T>{" "}
        <Link className="underline underline-offset-2" to="/settings/labs">
          <T>Turn it on in Settings, Labs.</T>
        </Link>
      </p>
    </TriggerWarning>
  );
}

/**
 * The frame of a Trigger dialog the Board builds itself. Built as T3 Code frames its task form
 * (`ScheduledTaskEditorForm` in ../settings/ScheduledTasksSettings.tsx), which also saves nothing
 * while the environment is not connected.
 */
export function TriggerDialogFrame(props: {
  readonly environmentId: EnvironmentId;
  readonly type: BoardTriggerType;
  readonly title: string;
  readonly description: string;
  readonly saveLabel: string;
  readonly saving: boolean;
  readonly onSave: () => void;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  const { saving, onClose } = props;
  const environment = useEnvironment(props.environmentId);
  const connected =
    environment?.connection.phase === "connected" && environment.serverConfig !== null;
  return (
    <Dialog
      open
      disablePointerDismissal
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>
            <TriggerDialogTitle type={props.type}>{props.title}</TriggerDialogTitle>
          </DialogTitle>
          <DialogDescription>{props.description}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <fieldset className="min-w-0 space-y-5" disabled={saving}>
            {connected ? null : (
              <p className="text-sm text-destructive">
                <T>Reconnect this environment before saving.</T>
              </p>
            )}
            {props.children}
          </fieldset>
        </DialogPanel>
        <DialogFooter>
          <DialogClose render={<Button disabled={saving} size="sm" variant="outline" />}>
            <T>Cancel</T>
          </DialogClose>
          <Button disabled={saving || !connected} size="sm" onClick={props.onSave}>
            {props.saveLabel}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** The id of the note under a control, for the control's `aria-describedby`. */
export const triggerNoteId = (controlId: string) => `${controlId}-note`;

/**
 * The note under a control. The control names it with `triggerNoteId`. Built as the note under
 * Gate script in T3 Code's `ScheduledTaskEditorForm` (../settings/ScheduledTasksSettings.tsx).
 */
export function TriggerNote(props: { readonly controlId: string; readonly children: ReactNode }) {
  return (
    <p className="text-xs text-muted-foreground" id={triggerNoteId(props.controlId)}>
      {props.children}
    </p>
  );
}

/** The name of a Trigger, with its id under it once the Trigger is on the Board. */
export function TriggerNameField(props: {
  readonly controlId: string;
  readonly name: string;
  readonly triggerId: BoardStepId | null;
  readonly onChange: (name: string) => void;
}) {
  const gt = useGT();
  return (
    <Field htmlFor={props.controlId} label={gt`Name`}>
      <Input
        dir={textDirection(props.name)}
        id={props.controlId}
        value={props.name}
        onChange={(event) => props.onChange(event.target.value)}
      />
      {props.triggerId === null ? null : <TriggerId id={props.triggerId} />}
    </Field>
  );
}

/**
 * One choice out of a few. Built as Schedule in T3 Code's `ScheduledTaskEditorForm`
 * (../settings/ScheduledTasksSettings.tsx).
 */
export function TriggerChoice<Value extends string>(props: {
  readonly controlId: string;
  readonly label: string;
  readonly note: ReactNode;
  readonly options: ReadonlyArray<{ readonly value: Value; readonly title: string }>;
  readonly value: Value;
  readonly onPick: (value: Value) => void;
}) {
  const { controlId, options } = props;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label id={controlId}>{props.label}</Label>
        <ToggleGroup
          aria-describedby={triggerNoteId(controlId)}
          aria-labelledby={controlId}
          value={[props.value]}
          onValueChange={(values) => {
            const picked = options.find((option) => option.value === values[0]);
            if (picked !== undefined) props.onPick(picked.value);
          }}
        >
          {options.map((option) => (
            <Toggle key={option.value} value={option.value}>
              {option.title}
            </Toggle>
          ))}
        </ToggleGroup>
      </div>
      <TriggerNote controlId={controlId}>{props.note}</TriggerNote>
    </div>
  );
}

/**
 * The project of a Trigger. `saved` stays listed once archived. Built as Project in T3 Code's
 * `ScheduledTaskEditorForm` (../settings/ScheduledTasksSettings.tsx).
 */
export function TriggerProjectField(props: {
  readonly environmentId: EnvironmentId;
  readonly controlId: string;
  readonly location: ProjectId | null;
  readonly saved: ProjectId | null;
  readonly onPick: (project: ProjectId) => void;
}) {
  const { environmentId, controlId, location, saved } = props;
  const gt = useGT();
  const allProjects = useProjects();
  const projects = triggerProjects(allProjects, environmentId, [location, saved]);
  const selected = projects.find((project) => project.id === location);
  return (
    <Field htmlFor={controlId} label={gt`Project`}>
      <Select
        value={selected?.id ?? ""}
        onValueChange={(next) => {
          const picked = projects.find((project) => project.id === next);
          if (picked !== undefined) props.onPick(picked.id);
        }}
      >
        <SelectTrigger id={controlId} size="sm">
          <SelectValue
            dir={selected ? textDirection(selected.title) : undefined}
            placeholder={gt`Select a project`}
          >
            {selected?.title}
          </SelectValue>
        </SelectTrigger>
        <SelectPopup>
          {projects.map((project) => (
            <SelectItem key={project.id} label={project.title} value={project.id}>
              <span className="block truncate" dir={textDirection(project.title)}>
                {project.title}
              </span>
              {allProjects.some(
                (other) =>
                  other.title === project.title &&
                  (other.environmentId !== project.environmentId || other.id !== project.id),
              ) ? (
                <span className="block max-w-72 truncate text-xs text-muted-foreground" dir="ltr">
                  {project.workspaceRoot}
                </span>
              ) : null}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </Field>
  );
}

/**
 * R39: the switch that pauses a Trigger. Built as Enabled in T3 Code's `ScheduledTaskEditorForm`
 * (../settings/ScheduledTasksSettings.tsx).
 */
export function TriggerEnabledField(props: {
  readonly controlId: string;
  readonly paused: boolean;
  readonly onChange: (paused: boolean) => void;
}) {
  const { controlId } = props;
  const messages = useMessages();
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0 space-y-1">
        <Label htmlFor={controlId}>
          <T>Enabled</T>
        </Label>
        <p className="text-sm text-muted-foreground" id={triggerNoteId(controlId)}>
          {messages(TRIGGER_PAUSED_NOTE)}
        </p>
      </div>
      <Switch
        aria-describedby={triggerNoteId(controlId)}
        checked={!props.paused}
        id={controlId}
        onCheckedChange={(enabled) => props.onChange(!enabled)}
      />
    </div>
  );
}
