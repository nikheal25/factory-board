import { nameForMode } from "@t3tools/client-runtime/board/triggers";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react";

import { TriggerDialogTitle } from "./BoardTriggerDialogParts";
import { BoardTriggerTaskForm } from "./BoardTriggerTaskForm";
import type { OpenedTrigger } from "./useSaveTrigger";

/** R46: sets up a `schedule` Trigger: at a time, once, or at an interval. */
export function BoardScheduleTriggerDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly opened: OpenedTrigger<"schedule">;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  return (
    <BoardTriggerTaskForm
      {...props}
      words={{
        title: (
          <TriggerDialogTitle type="schedule">
            {props.opened.mode === "add" ? gt`New schedule Trigger` : gt`Edit schedule Trigger`}
          </TriggerDialogTitle>
        ),
        description: gt`Starts the steps after it at a time, once at a set date, or on an interval. T3 Code's own schedule watches for it.`,
        gateScriptNote: gt`Runs in the project before each timed start. The steps start only when it exits 0.`,
        nameForMode: (name, mode) => nameForMode(name, mode, messages),
      }}
    />
  );
}
