import type { BoardTriggerPresetOf } from "@t3tools/client-runtime/board/triggers";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { BoardTrigger } from "@t3tools/contracts/board";

import { BoardCustomTriggerDialog } from "./BoardCustomTriggerDialog";
import { BoardScheduleTriggerDialog } from "./BoardScheduleTriggerDialog";
import { BoardWebhookTriggerDialog } from "./BoardWebhookTriggerDialog";
import { BoardWorkflowTriggerDialog } from "./BoardWorkflowTriggerDialog";
import type { NewTrigger } from "./useSaveTrigger";

/**
 * What a Trigger dialog was opened for: a new Trigger from a preset, or one of any type to edit.
 * A `custom` Trigger is on the Board before its dialog opens, so it is only ever edited here.
 */
export type BoardTriggerDialogRequest =
  | ({
      readonly mode: "add";
      readonly preset:
        | BoardTriggerPresetOf<"webhook">
        | BoardTriggerPresetOf<"schedule">
        | BoardTriggerPresetOf<"workflow">;
    } & NewTrigger)
  | { readonly mode: "edit"; readonly trigger: BoardTrigger };

/**
 * R39, R46: the dialog that adds or edits a Trigger, one of its own for each type. Give it a `key`
 * for the Trigger it edits: what it holds is read from the request once.
 */
export function BoardTriggerDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly request: BoardTriggerDialogRequest;
  readonly onClose: () => void;
}) {
  const { environmentId, request, onClose } = props;
  const shared = { environmentId, onClose };
  if (request.mode === "add") {
    const { preset } = request;
    switch (preset.type) {
      case "webhook":
        return <BoardWebhookTriggerDialog {...shared} opened={{ ...request, preset }} />;
      case "schedule":
        return <BoardScheduleTriggerDialog {...shared} opened={{ ...request, preset }} />;
      case "workflow":
        return <BoardWorkflowTriggerDialog {...shared} opened={{ ...request, preset }} />;
    }
  }
  const { trigger } = request;
  const { on } = trigger;
  switch (on.type) {
    case "webhook":
      return <BoardWebhookTriggerDialog {...shared} opened={{ mode: "edit", trigger, on }} />;
    case "schedule":
      return <BoardScheduleTriggerDialog {...shared} opened={{ mode: "edit", trigger, on }} />;
    case "workflow":
      return <BoardWorkflowTriggerDialog {...shared} opened={{ mode: "edit", trigger, on }} />;
    case "custom":
      return <BoardCustomTriggerDialog {...shared} trigger={trigger} />;
  }
}
