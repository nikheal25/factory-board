import { Board, BoardApplyInput, BoardApplyResult } from "@t3tools/contracts/board";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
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

const BoardReadTool = Tool.make("t3_board_read", {
  ...shared,
  description:
    "Read the Factory Board of this environment: the one canvas where each Box is a chat (a T3 thread), Lines carry a Box's OUTPUT (the final response of a finished turn) to the next step, and a Sub-canvas is a named group of steps that run together. Returns every Sub-canvas with the project picked for it (`location`; one stored before a project was picked has none and is in the projects of its Boxes), every Box, Check, Human approval, Start and Line, each Box's chat (`threadId`) and latest OUTPUT, `deliveries`: the OUTPUTs still on their way to a step, with why one failed, and `runs`: the history of every Sub-canvas, in the order the runs started, one entry for each run with the run's thread group, its Sub-canvas and every chat it started (`boxId`, `threadId`), also chats the Boxes have since let go of. An entry whose group id is `factory-board` holds chats no run started.",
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
    "Change the Factory Board with operations, applied in order. Call `t3_board_read` first.",
    "You make every id: any text not yet used on the Board. `applied[i]` is false when operation i changed nothing: its target is missing, its id is taken, or a rule below refused it.",
    "A Box (`box.add`) is one chat. To start, it needs `prompt`, `location` (a project id, from `t3_project_list`) and `model` (`{ instanceId, model }`); `threadId` is null for a new Box, or the id of a chat that already exists to put that chat on the Board. `runtimeMode` is optional: the access its chat starts with (`approval-required`, `auto-accept-edits`, `auto` or `full-access`), else the location's default. A skill is named in the prompt as `$name`, as in any T3 Code message. Once a Box has its chat, `box.update` changes only its place.",
    "A Sub-canvas has a project, `location`, on `subCanvas.add` (optional) and `subCanvas.update`: the one the owner picks in the dropdown in its header. Setting it with `subCanvas.update` puts every Box of the Sub-canvas in that project, also a Box that has its chat, which starts its next chat there; a Box whose start is being asked at that moment keeps its own. A Box added to a Sub-canvas with `location: null` takes the Sub-canvas's project, else the one project its Boxes are in.",
    "The other steps are added with `step.add`: `check` (a yes/no `question` decided by one LLM call on `model`, or on the server's text generation model when null), `humanApproval` (`text` is what the owner is asked; pass `approved: false`; it asks only while Settings, Labs, Workflows is on) and `start`.",
    "A step is part of a Sub-canvas through `subCanvasId` (null for a loose step). Put it inside the Sub-canvas's area: a Box is drawn 300 by 176, a Check 112 by 112, a Human approval 216 by 100, a Start 200 by 62, and a Sub-canvas's top 48 hold its name.",
    "`line.add` joins two steps. A Line that leaves a Check needs `branch`: `yes` or `no`, one Line of each. No other Line has a `branch`, and no Line points to a Start. A Line from a Box that already has an OUTPUT and is not working sends that OUTPUT at once.",
    "When a Box's turn finishes, its OUTPUT goes along every Line that leaves it: into a Box with no chat, that chat starts with its prompt and the OUTPUT; into a Box with a chat, it is a message in that chat. A Check sends it on along the Line for its answer. A Human approval sends it on when the owner approves, and stops it when he answers No.",
    "`step.run` runs one step and `subCanvas.run` runs each step of a Sub-canvas that no Line points to. A run starts new chats: every step it reaches along Lines starts afresh, so a Box lets go of the chat and OUTPUT it had, and the old chat stays in T3 Code and, for a Box of a Sub-canvas, in `runs`, where the owner still sees it working. Give each run a new `runId`. Every run of a Sub-canvas is kept as a T3 Code thread group named by the Sub-canvas and when the run started; every chat the run starts is in it, and the Box shows it as `run`. The server sets `run` and `at`. The groups show only while Settings, Labs, Thread groups is on.",
    "`subCanvas.remove` removes the Sub-canvas and every step that is part of it, with their Lines. The chats stay in T3 Code.",
  ].join(" "),
  parameters: BoardApplyInput,
  success: BoardApplyResult,
})
  .annotate(Tool.Title, "Change the Board")
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromThreads);

/** The tools an agent reads and changes the Board with. */
export const BoardToolkit = Toolkit.make(BoardReadTool, BoardApplyTool);
