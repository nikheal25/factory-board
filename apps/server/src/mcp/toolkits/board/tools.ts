import { Board, BoardApplyInput, BoardApplyResult, BoardStepId } from "@t3tools/contracts/board";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { MIN_SCHEDULED_TASK_INTERVAL_MS } from "@t3tools/contracts/scheduledTask";
import { boardTriggerTaskId, boardTriggerWorkflowFile } from "@t3tools/shared/board";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as BoardService from "../../../board/BoardService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

// Owner's words, section 12: the Board is edited and used by other agents. These are the same
// operations the web client sends (packages/contracts/src/board.ts), so an agent can do to the
// Board whatever the owner can.

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    BoardService.BoardService,
  ],
};

// An id written out, because a placeholder such as `<trigger id>` would change the file's name.
const exampleTrigger = BoardStepId.make("new-pr");

const BoardReadTool = Tool.make("t3_board_read", {
  ...shared,
  description:
    "Read the Factory Board of this environment: the one canvas where each Box is a chat (a T3 thread), Lines carry a Box's OUTPUT (the final response of a finished turn) to the next step, and a Sub-canvas is a named group of steps that run together. Returns every Sub-canvas with the project picked for it (`location`; one with none is in the projects of its Boxes), every Box, Check, Human approval, Start, Trigger and Line, each Box's chat (`threadId`) and latest OUTPUT, `deliveries`: the OUTPUTs still on their way to a step, with why one failed, and `runs`: the history of every Sub-canvas, in the order the runs started, one entry for each run with the run's thread group, its Sub-canvas and every chat it started (`boxId`, `threadId`), also chats the Boxes have since let go of. An entry whose group id is `factory-board` holds chats no run started.",
  success: Schema.Struct({ board: Board }),
})
  .annotate(Tool.Title, "Read the Board")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  // Outside clients and the CLI drive the Board. An agent in a thread reaches it through the
  // CLI (`t3 board`), so the tool costs no thread any context.
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromThreads);

const BoardApplyTool = Tool.make("t3_board_apply", {
  ...shared,
  description: [
    "Change the Factory Board with operations, applied in order. Call `t3_board_read` first. Needs full access, or the most an administrator allows: what the Board starts runs for the owner in the modes its steps name.",
    "You make every id: any text not yet used on the Board. `applied[i]` is false when operation i changed nothing: its target is missing, its id is taken, the Board already is as it asks, it runs a Start or a Trigger with no Lines, or a rule below refused it. One operation that is not well formed refuses the whole list. Do not send `box.claimStart`, `box.releaseStart`, `box.setThread`, or the keys `carry`, `at`, `run` and `delivery`: they are the client's and the server's.",
    "A Box (`box.add`) is one chat. To start, it needs `prompt`, `location` (a project id, from `t3_project_list`) and `model` (`{ instanceId, model }`); `threadId` is null for a new Box, or the id of a chat that already exists to put that chat on the Board. `runtimeMode` is optional: the access its chat starts with (`approval-required`, `auto-accept-edits`, `auto` or `full-access`), else the project's default. A skill is named in the prompt as `$name`, as in any T3 Code message. Once a Box has its chat, `box.update` changes only its place and its Sub-canvas: to change its prompt, model or access, remove it and add it again with the same id and its Lines.",
    "A Sub-canvas has a project, `location`, on `subCanvas.add` (optional) and `subCanvas.update`: the one the owner picks in its header. Setting it with `subCanvas.update` puts every Box of the Sub-canvas in that project, also a Box that has its chat, which starts its next chat there; a Box whose start is being asked at that moment keeps its own, and a Trigger gets it only when it has none. A Box or a Trigger added to a Sub-canvas with `location: null` takes the Sub-canvas's project, else the one project its Boxes are in.",
    "The other steps are added with `step.add`: `check` (a yes/no `question` decided by one LLM call on `model`, or on the server's text generation model when null), `humanApproval` (`text` is what the owner is asked; pass `approved: false`; it asks only while Settings, Labs, Workflows is on), `start` and `trigger`.",
    'A Trigger (`kind: "trigger"`, with `name`, `on`, `location` and `paused`) starts the steps its Lines lead to by itself. `on` is what it waits for, and `on.type` is its type, one of four that are set up differently.',
    '`{ type: "webhook", filters?, maxDeliveryAgeMinutes?, dedupe? }` is a request to an address T3 Code gives it. The address holds a token, so T3 Code shows it only to the owner, who copies it from the Trigger on the Board.',
    `\`{ type: "schedule", schedule, gateScript? }\` is a time, where \`schedule\` is \`{ type: "interval", everyMs }\` (at least ${MIN_SCHEDULED_TASK_INTERVAL_MS}), \`{ type: "fixed_time", timeOfDay, weekdays? }\` (the server's clock, 0 is Sunday) or \`{ type: "once", runAt }\` (with \`Z\` or an offset), and \`gateScript\` is a shell command run in the project before each scheduled run; the run starts only if it exits 0. It is not run before Run now, \`step.run\` or \`trigger.fire\`, and T3 Code stops it after 60 seconds, which starts nothing.`,
    '`{ type: "workflow", event, labels?, query? }` is a new pull request (`event: "pullRequests"`) or issue (`event: "issues"`, which alone takes `labels`) of the project, found by T3 Code\'s workflows while Settings, Labs, Workflows is on. `query` is plain words.',
    '`{ type: "custom" }` watches nothing: a command, crontab line, git hook or workflow file someone wrote sends `trigger.fire`.',
    `T3 Code watches for the first three only while the Trigger has a \`location\` (a project id): with a scheduled task for a webhook or a schedule, and with a workflow file for a workflow. For a Trigger with the id \`${exampleTrigger}\` they are \`${boardTriggerTaskId(exampleTrigger)}\` and \`${boardTriggerWorkflowFile(exampleTrigger)}\`. Change the Trigger, never that task or file: the Board keeps them as the Trigger says. \`step.update\` changes \`name\`, \`on\` (replaced whole), \`location\` and \`paused\`; a paused Trigger starts nothing by itself. Anyone who has a webhook's address, or can open a pull request or an issue in the repository, starts the steps; only a webhook's \`filters\` can limit who.`,
    "`trigger.fire` `{ id, runId, body? }` says what a Trigger waits for has happened: it sends along the Trigger's Lines, and does nothing while the Trigger is paused. `body` is the event, any JSON. `step.run` on a Trigger starts its steps by hand, with no event, also while it is paused.",
    "A Box's prompt names the event that started its run as `${trigger.body}` and a value in it as `${trigger.body.<path>}`, for a webhook also `${trigger.headers.<name>}` and `${trigger.query.<name>}`, and the OUTPUT that reached it as `${output}`. A `${trigger.…}` the event does not have leaves nothing. No other text on the Board has variables.",
    "A step is part of a Sub-canvas through `subCanvasId` (null for a loose step). Put it inside the Sub-canvas's area, below its top 56, which hold its name, and 12 from its other sides: a Box is drawn 300 by 176, a Check 112 by 112, a Human approval 216 by 100, a Start 200 by 62, a Trigger 280 by 62. Moving a Sub-canvas does not move its steps.",
    "`line.add` joins two steps. A Line that leaves a Check needs `branch`: `yes` or `no`, one Line of each. No other Line has a `branch`, and no Line points to a Start or a Trigger. A Line from a Trigger can lead to a step of any Sub-canvas, or of none. A Line from a Box that already has an OUTPUT and is not working sends that OUTPUT at once.",
    "When a Box's turn finishes, its OUTPUT goes along every Line that leaves it: into a Box with no chat, that chat starts with its prompt and the OUTPUT; into a Box with a chat, it is a message in that chat. A Check sends it on along the Line for its answer. A Human approval sends it on when the owner approves, and stops it when the owner answers No.",
    "`step.run` runs one step. `subCanvas.run` starts at each step of a Sub-canvas that no Line points to. It never starts at a Trigger, and a Line from a Trigger does not count, so it starts what a Trigger would. One start of a Trigger is one run for each Sub-canvas its Lines lead into, and one more for the steps of no Sub-canvas.",
    "A run starts new chats: every step it reaches along Lines starts afresh, so a Box lets go of the chat and OUTPUT it had, and what was on its way to the step is dropped. So a newer run takes the place of an older one that has not finished: the old chats go on in T3 Code and, for a Box of a Sub-canvas, in `runs`, but their OUTPUT goes no further. Of two runs close together only the later is sure to reach the last step.",
    "Give each run a new `runId`. One sent again starts nothing while the run has its entry in `runs` or its deliveries are on the Board, so an event that is delivered twice is one run. A Trigger's run of steps of no Sub-canvas has an entry only once a Box it reached in a Sub-canvas has a chat of it: without one it starts nothing while a Box is still of that run, and once the Boxes are of another run it starts again, in the chats of the first time and not in new ones. For a Trigger a `runId` counts for that Trigger and each Sub-canvas apart; for any other run of a Sub-canvas it counts for the whole Board.",
    "Every run of a Sub-canvas is kept as a T3 Code thread group named by the Sub-canvas and when the run started; every chat the run starts is in it, and the Box shows it as `run`. The groups show only while Settings, Labs, Thread groups is on.",
    "`subCanvas.remove` removes the Sub-canvas and every step that is part of it, with their Lines. The chats stay in T3 Code.",
  ].join("\n\n"),
  parameters: BoardApplyInput,
  success: BoardApplyResult,
})
  .annotate(Tool.Title, "Change the Board")
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromThreads);

/** The tools an agent reads and changes the Board with. */
export const BoardToolkit = Toolkit.make(BoardReadTool, BoardApplyTool);
