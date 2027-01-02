import { webhookStarter } from "@t3tools/client-runtime/board/triggers";
import type { WebhookFilterDraft } from "@t3tools/client-runtime/scheduled-task-webhook";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { BoardTrigger } from "@t3tools/contracts/board";
import { boardTriggerTaskId } from "@t3tools/shared/board";
import { T, useGT, useMessages } from "gt-react";

import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { WebhookEndpointField } from "../settings/ScheduledTasksSettings";
import { TriggerDialogTitle, TriggerWarning } from "./BoardTriggerDialogParts";
import { BoardTriggerTaskForm } from "./BoardTriggerTaskForm";
import type { OpenedTrigger } from "./useSaveTrigger";

function WebhookTriggerAddress(props: {
  readonly environmentId: EnvironmentId;
  readonly trigger: BoardTrigger;
}) {
  const { environmentId, trigger } = props;
  const gt = useGT();
  const messages = useMessages();
  const tasks = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
    messages,
  );
  const taskId = boardTriggerTaskId(trigger.id);
  const task = tasks.data?.tasks.find((each) => each.id === taskId);
  if (!task?.webhook) {
    // The form itself shows why T3 Code's tasks could not be read.
    if (tasks.error !== null) return null;
    return (
      <p className="text-sm text-muted-foreground" role="status">
        {tasks.data === null
          ? gt`Loading the address…`
          : trigger.location === null
            ? gt`The address appears once the Trigger has a project.`
            : gt`T3 Code has no address for this Trigger yet.`}
      </p>
    );
  }
  return (
    <div className="space-y-3">
      <WebhookEndpointField environmentId={environmentId} task={task} />
      <div className="space-y-1.5 text-xs text-muted-foreground">
        <p>
          <T>Keep this address private: whoever has it can start the steps.</T>
        </p>
        <p>
          {gt`For GitHub: in the repository, open Settings, Webhooks, Add webhook. Paste this address as the Payload URL, set the content type to ${{ type: "application/json" }}, and choose the events to send.`}
        </p>
      </div>
    </div>
  );
}

// The ticket: "The repository is public. Without a filter, a stranger's pull request can start an agent."
function WebhookStarterWarning(props: { readonly filters: ReadonlyArray<WebhookFilterDraft> }) {
  const gt = useGT();
  const onlySome = gt`To let only some people start them, add a filter, for example ${{ path: "body.sender.login" }} equals your GitHub username.`;
  switch (webhookStarter(props.filters)) {
    case "pullRequest":
      return (
        <TriggerWarning title={<T>A stranger's pull request can start these steps</T>}>
          <p>
            <T>Anyone can open one on a public repository.</T> {onlySome}
          </p>
        </TriggerWarning>
      );
    case "ci":
      return (
        <TriggerWarning title={<T>A stranger's pull request can start these steps</T>}>
          <p>
            <T>
              Anyone can open one on a public repository, and the run of CI it causes can start
              them.
            </T>{" "}
            {onlySome}
          </p>
        </TriggerWarning>
      );
    case "issueOrComment":
      return (
        <TriggerWarning title={<T>A stranger can start these steps</T>}>
          <p>
            <T>Anyone can open an issue, comment or review on a public repository.</T> {onlySome}
          </p>
        </TriggerWarning>
      );
    case "event":
      return (
        <TriggerWarning title={<T>Whoever makes this event happen starts these steps</T>}>
          {onlySome}
        </TriggerWarning>
      );
    case "request":
      return (
        <TriggerWarning title={<T>Whoever has the address can start these steps</T>}>
          <T>To start them only for some requests, add a filter.</T>
        </TriggerWarning>
      );
    case null:
      return null;
  }
}

const filtersWarning = (filters: ReadonlyArray<WebhookFilterDraft>) => (
  <WebhookStarterWarning filters={filters} />
);

/** R46: sets up a `webhook` Trigger, which a request to T3 Code's own webhook address starts. */
export function BoardWebhookTriggerDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly opened: OpenedTrigger<"webhook">;
  readonly onClose: () => void;
}) {
  const { environmentId, opened } = props;
  const gt = useGT();
  return (
    <BoardTriggerTaskForm
      {...props}
      words={{
        title: (
          <TriggerDialogTitle type="webhook">
            {opened.mode === "add" ? gt`New webhook Trigger` : gt`Edit webhook Trigger`}
          </TriggerDialogTitle>
        ),
        description: gt`Starts the steps after it when a request arrives at its address, from GitHub or any other service. T3 Code's own webhook watches for it.`,
        address: (
          <div className="space-y-3">
            {opened.mode === "add" ? (
              <p className="text-sm text-muted-foreground">
                <T>After you add it, open it again to copy its address.</T>
              </p>
            ) : (
              <WebhookTriggerAddress environmentId={environmentId} trigger={opened.trigger} />
            )}
            <p className="text-xs text-muted-foreground">
              {gt`Each request that passes the filters starts the steps after this Trigger. A Box names what was sent as ${{ body: "${trigger.body.action}" }} or ${{ header: "${trigger.headers.x-github-event}" }}. The Duplicate request key and the Coalesce key below are written another way, as ${{ key: "{{body.id}}" }}.`}
            </p>
          </div>
        ),
        filtersWarning,
        deniedNote: (denial) => gt`${{ denial }} Turn Enabled off to save this Trigger.`,
      }}
    />
  );
}
