import type { BoardTriggerType } from "@t3tools/contracts/board";
import {
  CalendarClockIcon,
  type LucideIcon,
  TerminalIcon,
  WebhookIcon,
  WorkflowIcon,
} from "lucide-react";

// As T3 Code draws scheduled tasks (../settings/ScheduledTasksSettings.tsx) and workflows
// (../chat/WorkflowOpeningBlock.tsx).
const ICONS: Record<BoardTriggerType, LucideIcon> = {
  webhook: WebhookIcon,
  schedule: CalendarClockIcon,
  workflow: WorkflowIcon,
  custom: TerminalIcon,
};

/**
 * R46: the icon that tells one type of Trigger from another wherever one is shown. It says
 * nothing to a screen reader: put the type's name beside it.
 */
export function BoardTriggerTypeIcon(props: {
  readonly type: BoardTriggerType;
  readonly className?: string;
}) {
  const Icon = ICONS[props.type];
  return <Icon aria-hidden className={props.className} />;
}
