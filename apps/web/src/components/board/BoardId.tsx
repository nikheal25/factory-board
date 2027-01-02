import type { BoardStep } from "@t3tools/contracts/board";
import { msg, useGT, useMessages } from "gt-react";
import { CheckIcon, CopyIcon } from "lucide-react";
import { useRef } from "react";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import {
  ANCHORED_COPY_TOAST_TIMEOUT_MS,
  showAnchoredCopyErrorToast,
} from "../ui/anchoredCopyToast";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { BOARD_CONTROL_PROPS } from "./useBoardPointerDrag";

/** R48: what has an id on screen: a Sub-canvas, a Box, or a step of any other kind. */
export type BoardIdOwner = "subCanvas" | "box" | BoardStep["kind"];

const COPY_ID_LABELS: Record<BoardIdOwner, string> = {
  subCanvas: msg("Copy Sub-canvas ID"),
  box: msg("Copy Box ID"),
  check: msg("Copy Check ID"),
  humanApproval: msg("Copy Human approval ID"),
  start: msg("Copy Start ID"),
  trigger: msg("Copy Trigger ID"),
};

/**
 * R48: the id of something on the Board, which the owner gives an agent. A press copies it, as
 * T3 Code copies a file's path (../DiffFilePathCopyButton.tsx). It shrinks with its parent, and
 * the id is what is cut.
 */
export function BoardId(props: { readonly id: string; readonly what: BoardIdOwner }) {
  const { id, what } = props;
  const gt = useGT();
  const m = useMessages();
  const ref = useRef<HTMLButtonElement>(null);
  const { copyToClipboard, isCopied } = useCopyToClipboard<void>({
    onError: (error) => showAnchoredCopyErrorToast(ref, error, m),
    timeout: ANCHORED_COPY_TOAST_TIMEOUT_MS,
  });
  const label = m(COPY_ID_LABELS[what]);
  return (
    <div className="grid min-w-0 grid-cols-1" {...BOARD_CONTROL_PROPS}>
      <SharedTooltipTrigger
        label={isCopied ? gt`Copied` : gt`${{ label }}: ${{ id }}`}
        render={
          <Button
            ref={ref}
            aria-label={isCopied ? gt`Copied` : label}
            size="xs"
            variant="ghost-muted"
            onClick={() => copyToClipboard(id, undefined)}
          >
            <span>{gt({ context: "label before the id of a thing on the Board" })`ID`}</span>
            <span className="max-w-20 min-w-0 truncate font-mono text-foreground" dir="ltr">
              {id}
            </span>
            {isCopied ? (
              <CheckIcon className="size-3 text-success" />
            ) : (
              <CopyIcon className="size-3" />
            )}
          </Button>
        }
      />
    </div>
  );
}
