import { useGT, useMessages } from "gt-react";
import { CopyIcon } from "lucide-react";
import { useId, useRef } from "react";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import {
  ANCHORED_COPY_TOAST_TIMEOUT_MS,
  showAnchoredCopyErrorToast,
} from "../ui/anchoredCopyToast";
import { Button } from "../ui/button";
import { Label } from "../ui/label";

/**
 * R47: a text a person copies to start a `custom` Trigger, framed as T3 Code's `DeliveryBlock`
 * (../settings/ScheduledTasksSettings.tsx). Give it a `key` for its text: "Copied" is said of the
 * text it was mounted with. `describedBy` is the id of a note about the text.
 */
export function BoardTriggerCopyBlock(props: {
  readonly label: string;
  readonly text: string;
  readonly describedBy?: string;
}) {
  const { label, text } = props;
  const gt = useGT();
  const messages = useMessages();
  const labelId = useId();
  const ref = useRef<HTMLButtonElement>(null);
  const { copyToClipboard, isCopied } = useCopyToClipboard<void>({
    onError: (error) => showAnchoredCopyErrorToast(ref, error, messages),
    timeout: ANCHORED_COPY_TOAST_TIMEOUT_MS,
  });
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <Label id={labelId}>{label}</Label>
        <Button
          ref={ref}
          aria-label={isCopied ? gt`Copied` : gt`Copy ${{ what: label }}`}
          size="sm"
          variant="outline"
          onClick={() => copyToClipboard(text, undefined)}
        >
          <CopyIcon />
          {isCopied ? gt`Copied` : gt`Copy`}
        </Button>
      </div>
      <pre
        aria-describedby={props.describedBy}
        aria-labelledby={labelId}
        className="max-h-64 overflow-auto rounded-md bg-muted p-2 text-xs break-words whitespace-pre-wrap outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        dir="ltr"
        role="group"
        tabIndex={0}
      >
        {text}
      </pre>
      <span className="sr-only" role="status">
        {isCopied ? gt`Copied` : null}
      </span>
    </div>
  );
}
