import type { NewStepPlace } from "@t3tools/client-runtime/board/canvas";
import {
  addTriggerOperations,
  type BoardTriggerFields,
  type BoardTriggerPresetOf,
  type BoardTriggerProblem,
  changedTriggerFields,
  undoesTriggerOn,
} from "@t3tools/client-runtime/board/triggers";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  BoardStepId,
  type BoardTrigger,
  type BoardTriggerOn,
  type BoardTriggerType,
} from "@t3tools/contracts/board";
import { useGT } from "gt-react";
import { useState } from "react";

import { randomUUID } from "../../lib/utils";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { readServerBoard, useApplyBoard } from "./useBoard";

/** What a dialog for a new Trigger is opened with, besides its preset. */
export interface NewTrigger {
  readonly project: ProjectId | null;
  readonly openedAt: number;
  /** Read when the Trigger is saved: the Board can change while it is set up. */
  readonly place: () => NewStepPlace;
}

/** What the dialog of one type of Trigger was opened for: a new one, or one on the Board. */
export type OpenedTrigger<Type extends BoardTriggerType> =
  | ({ readonly mode: "add"; readonly preset: BoardTriggerPresetOf<Type> } & NewTrigger)
  | {
      readonly mode: "edit";
      readonly trigger: BoardTrigger;
      readonly on: Extract<BoardTriggerOn, { readonly type: Type }>;
    };

/**
 * Returns the function that saves what a Trigger dialog holds: `before` as it opened, null for a
 * new Trigger, and `after` as it is now, null when that is no Trigger. The promise resolves to
 * whether the dialog can close. When it cannot, the owner has been told why.
 */
export function useSaveTrigger(
  environmentId: EnvironmentId,
  opened:
    | Pick<Extract<OpenedTrigger<BoardTriggerType>, { readonly mode: "add" }>, "mode" | "place">
    | { readonly mode: "edit"; readonly trigger: BoardTrigger },
) {
  const gt = useGT();
  const apply = useApplyBoard(environmentId);
  // One for the life of the dialog: after an answer that was lost, Add again is the same Trigger.
  const [newId] = useState(() => BoardStepId.make(randomUUID()));
  const id = opened.mode === "add" ? newId : opened.trigger.id;
  const tell = (title: string, description: string) =>
    toastManager.add(stackedThreadToast({ type: "error", title, description }));
  const onServer = () => readServerBoard(environmentId)?.steps.find((step) => step.id === id);
  return async (held: {
    readonly before: BoardTriggerFields | null;
    readonly after: BoardTriggerFields | null;
    readonly problems: ReadonlyArray<BoardTriggerProblem>;
  }): Promise<boolean> => {
    const { before, after, problems } = held;
    const changes = before === null || after === null ? after : changedTriggerFields(before, after);
    if (changes !== null && Object.keys(changes).length === 0) return true;
    if (after === null || changes === null || problems.length > 0) {
      for (const problem of problems) tell(problem.title, problem.description);
      return false;
    }
    const current = onServer();
    if (opened.mode === "add" && current === undefined) {
      const applied = await apply(addTriggerOperations(opened.place(), { id, ...after }));
      if (applied === null || applied.at(-1) === true) return applied !== null;
      tell(
        gt`The Trigger was not added`,
        gt`Its sub-canvas was removed on another client. Try again.`,
      );
      return false;
    }
    if (
      opened.mode === "edit" &&
      current?.kind === "trigger" &&
      undoesTriggerOn(opened.trigger.on, changes, current.on)
    ) {
      tell(
        gt`The Trigger was not changed`,
        gt`What it waits for was changed elsewhere while this was open. Close this and open it again.`,
      );
      return false;
    }
    if ((await apply([{ type: "step.update", id, ...changes }])) === null) return false;
    if (readServerBoard(environmentId) === null || onServer() !== undefined) return true;
    tell(gt`The Trigger was not changed`, gt`It was removed on another client.`);
    return false;
  };
}
