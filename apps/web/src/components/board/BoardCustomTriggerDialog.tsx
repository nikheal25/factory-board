import {
  BOARD_TRIGGER_COMMIT,
  BOARD_TRIGGER_CUSTOM_WAYS,
  type BoardTriggerCustomWay,
  customTriggerText,
  incompleteTrigger,
} from "@t3tools/client-runtime/board/triggers";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { BoardTrigger } from "@t3tools/contracts/board";
import { boardTriggerOwnWorkflowFile } from "@t3tools/shared/board";
import { msg, type Msg, T, useGT, useMessages } from "gt-react";
import { TriangleAlertIcon } from "lucide-react";
import { useId, useState } from "react";

import { boardEnvironment } from "../../state/board";
import { useEnvironmentQuery } from "../../state/query";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { BoardTriggerCopyBlock } from "./BoardTriggerCopyBlock";
import {
  TriggerChoice,
  TriggerDialogFrame,
  TriggerEnabledField,
  TriggerNameField,
  TriggerNote,
  triggerNoteId,
  WorkflowsOffWarning,
} from "./BoardTriggerDialogParts";
import { useSaveTrigger } from "./useSaveTrigger";

const SENT_BODY = ',"body":{"pr":12}';
const COMMAND_END = "}]";
const SENT_VALUE = "${trigger.body.pr}";
const COMMIT_VALUE = `\${trigger.body.${BOARD_TRIGGER_COMMIT}}`;

const WAYS: Record<
  BoardTriggerCustomWay,
  { readonly title: string; readonly note: string | Msg; readonly valuesNote: string | Msg }
> = {
  command: {
    title: msg("Command"),
    note: msg("Put it in any script or CI step on the computer this T3 Code server runs on."),
    valuesNote: msg`To send values with it, put ${{ body: SENT_BODY }} just before the final ${{ end: COMMAND_END }}. A Box names one as ${{ value: SENT_VALUE }}.`,
  },
  cron: {
    title: msg("Cron"),
    note: msg(
      "A line for the crontab of the computer this T3 Code server runs on. This one runs on Mondays at 09:00: change the five fields in front to your own times.",
    ),
    valuesNote: msg`To send values with it, put ${{ body: SENT_BODY }} just before the final ${{ end: COMMAND_END }}. Write ${{ percent: "%" }} in a value as ${{ escaped: "\\%" }}, because cron ends the command at a plain one. A Box names a value as ${{ value: SENT_VALUE }}.`,
  },
  gitHook: {
    title: msg("Git hook"),
    note: msg`Save it in a repository on the computer this T3 Code server runs on, as ${{ file: ".git/hooks/post-commit" }} or as the file your hooks folder runs after a commit, and make it executable. Each commit then starts the steps.`,
    valuesNote: msg`A Box names the commit as ${{ value: COMMIT_VALUE }}.`,
  },
  workflow: {
    title: msg("Workflow file"),
    note: msg`Save it at the path below, on the computer this T3 Code server runs on. It runs every hour as written: put any trigger of T3 Code's workflows in its place. The names taken from ${{ source: "T3" }} and the ${{ payload: "payload" }} change with the trigger.`,
    valuesNote: msg`What the workflow's own trigger gives is sent with it. A Box names a value of it as ${{ value: "${trigger.body.<name>}" }}.`,
  },
};

/**
 * R47: a `custom` Trigger, which a person starts with what they write. Each way to start it is
 * shown ready to copy, as written for this server. What is copied names the Trigger's id, so the
 * Trigger is on the Board before this opens.
 */
export function BoardCustomTriggerDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly trigger: BoardTrigger;
  readonly onClose: () => void;
}) {
  const { environmentId, trigger, onClose } = props;
  const gt = useGT();
  const messages = useMessages();
  const formId = useId();
  const saveTrigger = useSaveTrigger(environmentId, { mode: "edit", trigger });
  const [base] = useState(trigger);
  const [way, setWay] = useState<BoardTriggerCustomWay>("command");
  const [name, setName] = useState(base.name);
  const [paused, setPaused] = useState(base.paused);
  const [saving, setSaving] = useState(false);
  const commandLine = useEnvironmentQuery(
    boardEnvironment.commandLine({ environmentId, input: {} }),
    messages,
  );
  const textId = `${formId}-text`;

  const save = async () => {
    setSaving(true);
    const closes = await saveTrigger({
      before: base,
      after: { ...base, name: name.trim(), paused },
      problems: incompleteTrigger({ type: "custom", name, location: null }, [], messages),
    });
    setSaving(false);
    if (closes) onClose();
  };

  return (
    <TriggerDialogFrame
      description={gt`Starts the steps after it each time your own command runs. It is already on the Board.`}
      environmentId={environmentId}
      saveLabel={gt`Save`}
      saving={saving}
      title={gt`Edit custom Trigger`}
      type="custom"
      onClose={onClose}
      onSave={() => void save()}
    >
      <TriggerNameField
        controlId={`${formId}-name`}
        name={name}
        triggerId={trigger.id}
        onChange={setName}
      />
      <TriggerChoice
        controlId={`${formId}-way`}
        label={gt`Started by`}
        note={messages(WAYS[way].note)}
        options={BOARD_TRIGGER_CUSTOM_WAYS.map((each) => ({
          value: each,
          title: messages(WAYS[each].title),
        }))}
        value={way}
        onPick={setWay}
      />
      {way === "workflow" ? <WorkflowsOffWarning environmentId={environmentId} /> : null}
      {commandLine.error !== null ? (
        <Alert size="compact" variant="error">
          <TriangleAlertIcon />
          <AlertTitle>
            <T>What to copy could not be loaded</T>
          </AlertTitle>
          <AlertDescription>{commandLine.error}</AlertDescription>
        </Alert>
      ) : commandLine.data === null ? (
        <p className="text-sm text-muted-foreground" role="status">
          <T>Loading…</T>
        </p>
      ) : (
        <>
          {way === "workflow" ? (
            <BoardTriggerCopyBlock
              label={gt`Path`}
              text={`${commandLine.data.workflowsDir}/${boardTriggerOwnWorkflowFile(trigger.id)}`}
            />
          ) : null}
          <BoardTriggerCopyBlock
            key={way}
            describedBy={triggerNoteId(textId)}
            label={messages(WAYS[way].title)}
            text={customTriggerText(way, trigger.id, commandLine.data)}
          />
        </>
      )}
      <TriggerNote controlId={textId}>{messages(WAYS[way].valuesNote)}</TriggerNote>
      <TriggerEnabledField controlId={`${formId}-enabled`} paused={paused} onChange={setPaused} />
    </TriggerDialogFrame>
  );
}
