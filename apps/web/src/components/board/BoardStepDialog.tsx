import type { BoardPoint } from "@t3tools/client-runtime/board/canvas";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  type BoardCheck,
  type BoardEditOperation,
  type BoardHumanApproval,
  BoardStepId,
  type BoardSubCanvasId,
} from "@t3tools/contracts/board";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { T, useGT } from "gt-react";
import { useId, useState } from "react";

import { randomUUID } from "../../lib/utils";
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
import { Label } from "../ui/label";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { BoardModelField, useBoardModel } from "./BoardModelField";
import { useApplyBoard } from "./useBoard";

/**
 * What the step dialog was opened for: a new Check or Human approval at a point of the Board,
 * part of a Sub-canvas or of none, or one to edit. `before` are operations sent with the new
 * step, ahead of it.
 */
export type BoardStepDialogRequest =
  | {
      readonly mode: "add";
      readonly kind: "check" | "humanApproval";
      readonly at: BoardPoint;
      readonly subCanvasId: BoardSubCanvasId | null;
      readonly before: ReadonlyArray<BoardEditOperation>;
    }
  | { readonly mode: "edit"; readonly step: BoardCheck | BoardHumanApproval };

const sameModel = (a: ModelSelection | null, b: ModelSelection | null) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * The dialog that adds or edits a Check or a Human approval. R11: a Check has a question and the
 * model of the one LLM call that answers it, chosen with T3 Code's own model picker. R12: a
 * Human approval has the words the owner is asked.
 */
export function BoardStepDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly request: BoardStepDialogRequest;
  readonly onClose: () => void;
}) {
  const { environmentId, request, onClose } = props;
  const gt = useGT();
  const formId = useId();
  const apply = useApplyBoard(environmentId);
  const kind = request.mode === "add" ? request.kind : request.step.kind;
  const opened = request.mode === "edit" ? request.step : null;
  // The words a new step starts with are the design's.
  const openedText =
    opened === null
      ? kind === "check"
        ? gt`Yes or no?`
        : gt`Check this before it continues`
      : opened.kind === "check"
        ? opened.question
        : opened.text;
  const openedModel = opened?.kind === "check" ? opened.model : null;
  const [text, setText] = useState(openedText);
  const [model, setModel] = useState<ModelSelection | null>(openedModel);
  const [saving, setSaving] = useState(false);
  const selection = useBoardModel(environmentId, null, model);

  // As the design saves it: a step that is left with no words gets the design's own.
  const written = text.trim() !== "" ? text : kind === "check" ? gt`Yes or no?` : gt`Approve`;

  const save = async () => {
    const place =
      request.mode === "add"
        ? {
            id: BoardStepId.make(randomUUID()),
            ...request.at,
            subCanvasId: request.subCanvasId,
          }
        : null;
    const operations: ReadonlyArray<BoardEditOperation> =
      place !== null && request.mode === "add"
        ? [
            ...request.before,
            {
              type: "step.add",
              step:
                kind === "check"
                  ? { kind, ...place, question: written, model: selection }
                  : { kind, ...place, text: written, approved: false },
            },
          ]
        : opened === null
          ? []
          : [
              {
                type: "step.update",
                id: opened.id,
                // Only what was changed is sent, so a change another client made meanwhile is kept.
                ...(written === openedText
                  ? {}
                  : kind === "check"
                    ? { question: written }
                    : { text: written }),
                ...(kind !== "check" || sameModel(selection, openedModel)
                  ? {}
                  : { model: selection }),
              },
            ];
    setSaving(true);
    const applied = await apply(operations);
    setSaving(false);
    // What was typed stays open until the Board holds it, so a refused change loses no text.
    if (applied === null) return;
    if (applied.at(-1) !== true && request.mode === "edit") {
      toastManager.add({
        type: "error",
        title: gt`The step was not changed`,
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
        if (!open) onClose();
      }}
    >
      <DialogPopup className="sm:max-w-lg">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <DialogHeader>
            <DialogTitle>{kind === "check" ? gt`Check` : gt`Human approval`}</DialogTitle>
            <DialogDescription>
              {kind === "check" ? (
                <T>
                  One LLM call gets the question and the OUTPUT that reached the Check, and answers
                  yes or no.
                </T>
              ) : (
                <T>
                  The OUTPUT that reaches this step waits until you approve it. T3 Code asks you in
                  Workflows.
                </T>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${formId}-text`}>
                  {kind === "check" ? gt`Question` : gt`What you are asked`}
                </Label>
                <Textarea
                  autoFocus
                  id={`${formId}-text`}
                  rows={3}
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                />
              </div>
              {kind === "check" ? (
                <div className="flex flex-col gap-1.5">
                  <Label>
                    <T>Model for the call</T>
                  </Label>
                  <BoardModelField
                    environmentId={environmentId}
                    project={null}
                    selection={selection}
                    onChange={setModel}
                  />
                </div>
              ) : null}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={saving}>
              {request.mode === "add" ? gt`Add` : gt`Save`}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
