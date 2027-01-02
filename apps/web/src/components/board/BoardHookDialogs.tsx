import {
  type BoardHookKind,
  hookCodeOf,
  hookCodeText,
  hookCodeWatchesProject,
  hookTriggerOfSchedule,
  hookWorkflowName,
} from "@t3tools/client-runtime/board/hooks";
import type { BoardPoint } from "@t3tools/client-runtime/board/canvas";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  type BoardEditOperation,
  type BoardHook,
  type BoardHookCode,
  BoardStepId,
  type BoardSubCanvasId,
} from "@t3tools/contracts/board";
import { boardHookTaskId } from "@t3tools/shared/board";
import { msg, T, useGT, useMessages } from "gt-react";
import { CheckIcon, CopyIcon } from "lucide-react";
import { useId, useState } from "react";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { randomUUID } from "../../lib/utils";
import { boardEnvironment } from "../../state/board";
import { useProjects } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { textDirection } from "../../textDirection";
import {
  DeliveryBlock,
  ScheduledTaskEditorDialog,
  type ScheduledTaskHookForm,
} from "../settings/ScheduledTasksSettings";
import { SettingsScopeProvider } from "../settings/SettingsScopeContext";
import { Button } from "../ui/button";
import {
  Dialog,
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
import { toastManager } from "../ui/toast";
import { hookDraft, newHookDraft } from "./boardHook.logic";
import { useApplyBoard } from "./useBoard";

/** Where a new step goes: its place, its Sub-canvas, and the operations sent ahead of it. */
interface NewHookPlace {
  readonly at: BoardPoint;
  readonly subCanvasId: BoardSubCanvasId | null;
  readonly before: ReadonlyArray<BoardEditOperation>;
}

/**
 * What a Hook dialog was opened for: a new Hook of a kind T3 Code's task form sets up, or a Hook
 * to edit. `project` is the project a new Hook's form opens on, `openedAt` the time it was asked
 * for, and `place` gives where the Hook goes once it is saved: the Board can change meanwhile.
 */
export type BoardHookDialogRequest =
  | {
      readonly mode: "add";
      readonly kind: Extract<BoardHookKind, { readonly form: unknown }>;
      readonly project: ProjectId | null;
      readonly openedAt: number;
      readonly place: () => NewHookPlace;
    }
  | { readonly mode: "edit"; readonly hook: BoardHook };

// The form is shown every project of the Board's machine, which is T3 Code's scope for "all".
const EVERY_PROJECT = {};
const keepScope = () => {};

/**
 * R39, R40: sets up a Hook in T3 Code's own task form (../settings/ScheduledTasksSettings.tsx), in
 * its form for a Hook: the name, the project, the schedule, the gate script and whether it is on.
 * The Board keeps the Hook, and T3 Code then watches for it with a scheduled task of its own,
 * which the form reads for the webhook's address.
 */
function BoardHookFormDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly request: BoardHookDialogRequest;
  readonly onClose: () => void;
}) {
  const { environmentId, request, onClose } = props;
  const gt = useGT();
  const messages = useMessages();
  const apply = useApplyBoard(environmentId);
  const tasks = useEnvironmentQuery(
    request.mode === "edit"
      ? serverEnvironment.scheduledTasksLive({ environmentId, input: {} })
      : null,
    messages,
  );
  // The form takes the task it opens with once, so it opens when T3 Code's tasks are known.
  if (request.mode === "edit" && tasks.data === null && tasks.error === null) return null;
  const task =
    request.mode === "edit"
      ? (tasks.data?.tasks.find((each) => each.id === boardHookTaskId(request.hook.id)) ?? null)
      : null;

  const save: ScheduledTaskHookForm["onSave"] = async (saved) => {
    const held = {
      name: saved.name,
      trigger: hookTriggerOfSchedule(saved.schedule),
      location: saved.projectId,
      paused: !saved.enabled,
    };
    const place = request.mode === "add" ? request.place() : null;
    const applied = await apply(
      place !== null
        ? [
            ...place.before,
            {
              type: "step.add",
              step: {
                kind: "hook",
                id: BoardStepId.make(randomUUID()),
                ...place.at,
                subCanvasId: place.subCanvasId,
                ...held,
                ...(saved.gateScript === null ? {} : { gateScript: saved.gateScript }),
              },
            },
          ]
        : request.mode === "edit"
          ? [{ type: "step.update", id: request.hook.id, ...held, gateScript: saved.gateScript }]
          : [],
    );
    // What was set up stays open until the Board holds it, so a refused change loses nothing.
    return applied !== null;
  };

  return (
    <SettingsScopeProvider search={EVERY_PROJECT} onChange={keepScope}>
      <ScheduledTaskEditorDialog
        finalFocus={undefined}
        initialEnvironmentId={environmentId}
        task={task}
        template={
          request.mode === "add"
            ? {
                ...newHookDraft(request.kind, messages(request.kind.title), request.openedAt),
                ...(request.project === null ? {} : { projectId: request.project }),
              }
            : { ...hookDraft(request.hook), projectId: request.hook.location ?? "" }
        }
        hook={{
          title: request.mode === "add" ? gt`New Hook` : gt`Edit Hook`,
          description: gt`Starts the steps after it by itself: at a time, on an interval, once at a set date, or when a webhook is called.`,
          saveLabel: request.mode === "add" ? gt`Add` : gt`Save`,
          webhookNote: (
            <div className="space-y-1.5 text-xs text-muted-foreground">
              <p>
                {gt`Each request that passes the filters starts the steps after this Hook. A Box names what was sent as ${{ body: "${hook.body.action}" }} or ${{ header: "${hook.headers.x-github-event}" }}.`}
              </p>
              <p>
                {gt`For GitHub: in the repository, open Settings, Webhooks, Add webhook. Paste this address as the Payload URL, set the content type to ${{ type: "application/json" }}, and choose the events to send.`}
              </p>
              <p className="text-warning-foreground">
                {gt`Anyone who can make the event happen starts these steps. On a public repository, a stranger's pull request does. To let only some people start them, add a filter, for example ${{ path: "body.sender.login" }} equals your GitHub name.`}
              </p>
            </div>
          ),
          onSave: save,
        }}
        onClose={onClose}
      />
    </SettingsScopeProvider>
  );
}

const CODE_TITLES: Record<BoardHookCode, string> = {
  bash: msg("Bash"),
  cron: msg("Cron"),
  pullRequests: msg("New PR"),
  issues: msg("New issue"),
  workflow: msg("Workflow file"),
};

/**
 * R37: shows what to write for a Hook people write themselves, ready to copy, as it is written
 * for this server: a bash command, a crontab line or a T3 Code workflow file. The Hook's name,
 * whether it is on, and the project a workflow file watches are changed here too.
 */
function BoardHookCodeDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly hook: BoardHook;
  readonly code: BoardHookCode;
  readonly onClose: () => void;
}) {
  const { environmentId, hook, code, onClose } = props;
  const gt = useGT();
  const messages = useMessages();
  const formId = useId();
  const apply = useApplyBoard(environmentId);
  const [name, setName] = useState(hook.name);
  const [location, setLocation] = useState(hook.location);
  const [paused, setPaused] = useState(hook.paused);
  const [saving, setSaving] = useState(false);
  const commandLine = useEnvironmentQuery(
    boardEnvironment.commandLine({ environmentId, input: {} }),
    messages,
  );
  const projects = useProjects().filter((project) => project.environmentId === environmentId);
  const project = projects.find((candidate) => candidate.id === location);
  const watchesProject = hookCodeWatchesProject(code);
  const isFile = code !== "bash" && code !== "cron";
  const text =
    commandLine.data === null || (watchesProject && location === null)
      ? null
      : hookCodeText(code, { id: hook.id, location }, commandLine.data);
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: {
      target: "hook code",
      unavailableMessage: msg("Clipboard API is unavailable while copying what to write."),
      failureMessage: msg("Failed to copy what to write to the clipboard."),
    },
  });

  const done = async () => {
    const written = name.trim();
    const changed = {
      ...(written === "" || written === hook.name ? {} : { name: written }),
      ...(location === hook.location ? {} : { location }),
      ...(paused === hook.paused ? {} : { paused }),
    };
    if (Object.keys(changed).length === 0) return onClose();
    setSaving(true);
    const applied = await apply([{ type: "step.update", id: hook.id, ...changed }]);
    setSaving(false);
    // What was changed stays open until the Board holds it.
    if (applied === null) return;
    if (applied.at(-1) !== true) {
      toastManager.add({
        type: "error",
        title: gt`The Hook was not changed`,
        description: gt`It was removed on another client.`,
      });
      return;
    }
    onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogPopup className="max-w-xl">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void done();
          }}
        >
          <DialogHeader>
            <DialogTitle>{messages(CODE_TITLES[code])}</DialogTitle>
            <DialogDescription>
              {code === "bash"
                ? gt`Put it in any script, git hook or CI step on this machine. Each time it runs, the steps after this Hook start.`
                : code === "cron"
                  ? gt`A line for your crontab. This one runs on Mondays at 09:00.`
                  : commandLine.data === null
                    ? gt`A workflow file of T3 Code.`
                    : gt`Save it as ${{ file: `${commandLine.data.workflowsDir}/${hookWorkflowName(hook.id)}.ts` }}. It needs Workflows on, in Settings, Labs.`}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <fieldset disabled={saving} className="min-w-0 space-y-5">
              <div className="space-y-1.5">
                <Label htmlFor={`${formId}-name`}>
                  <T>Name</T>
                </Label>
                <Input
                  id={`${formId}-name`}
                  dir={textDirection(name)}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </div>
              {watchesProject ? (
                <div className="space-y-1.5">
                  <Label htmlFor={`${formId}-project`}>
                    <T>Project</T>
                  </Label>
                  <Select
                    value={location ?? ""}
                    onValueChange={(next) => {
                      const picked = projects.find((candidate) => candidate.id === next);
                      if (picked !== undefined) setLocation(picked.id);
                    }}
                  >
                    <SelectTrigger size="sm" id={`${formId}-project`}>
                      <SelectValue
                        placeholder={gt`Select a project`}
                        dir={project ? textDirection(project.title) : undefined}
                      >
                        {project?.title}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {projects.map((candidate) => (
                        <SelectItem key={candidate.id} value={candidate.id} label={candidate.title}>
                          <span className="block truncate" dir={textDirection(candidate.title)}>
                            {candidate.title}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    {code === "issues"
                      ? gt`A new issue of this project's repository starts the steps. A Box names it as ${{ url: "${hook.body.url}" }}.`
                      : gt`A new pull request of this project's repository starts the steps. A Box names it as ${{ url: "${hook.body.url}" }}.`}
                  </p>
                </div>
              ) : null}
              {commandLine.error !== null ? (
                <p className="text-sm text-destructive" role="status">
                  {commandLine.error}
                </p>
              ) : text === null ? (
                <p className="text-sm text-muted-foreground" role="status">
                  {commandLine.data === null ? gt`Loading…` : gt`Pick the project to watch.`}
                </p>
              ) : (
                <DeliveryBlock title={isFile ? gt`Workflow file` : gt`Command`}>
                  {text}
                </DeliveryBlock>
              )}
              {code === "bash" || code === "cron" ? (
                <p className="text-xs text-muted-foreground">
                  {gt`To send values with it, add ${{ body: `"body":{"pr":12}` }} after the run id. A Box names one as ${{ value: "${hook.body.pr}" }}.`}
                </p>
              ) : null}
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0 space-y-1">
                  <Label htmlFor={`${formId}-enabled`}>
                    <T>Enabled</T>
                  </Label>
                  <p id={`${formId}-enabled-description`} className="text-sm text-muted-foreground">
                    <T>A paused Hook stays on the Board and starts nothing by itself.</T>
                  </p>
                </div>
                <Switch
                  id={`${formId}-enabled`}
                  aria-describedby={`${formId}-enabled-description`}
                  checked={!paused}
                  onCheckedChange={(enabled) => setPaused(!enabled)}
                />
              </div>
            </fieldset>
          </DialogPanel>
          <DialogFooter>
            <Button
              size="sm"
              type="button"
              variant="outline"
              disabled={text === null}
              onClick={() => {
                if (text !== null) copyToClipboard(text, undefined);
              }}
            >
              {isCopied ? <CheckIcon /> : <CopyIcon />}
              {isCopied ? gt`Copied` : gt`Copy`}
            </Button>
            <Button size="sm" type="submit" disabled={saving}>
              <T>Done</T>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

/**
 * R39: the dialog that adds or edits a Hook. What T3 Code has a form for opens in that form; what
 * a person writes shows what to write, as the design does.
 */
export function BoardHookDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly request: BoardHookDialogRequest;
  readonly onClose: () => void;
}) {
  const { request } = props;
  const code = request.mode === "edit" ? hookCodeOf(request.hook) : null;
  return request.mode === "edit" && code !== null ? (
    <BoardHookCodeDialog
      code={code}
      environmentId={props.environmentId}
      hook={request.hook}
      onClose={props.onClose}
    />
  ) : (
    <BoardHookFormDialog {...props} />
  );
}
