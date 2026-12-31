# 03 Lines, Check, Human approval and reuse

Type: task
Status: resolved
Blocked by: 02

## Outcome the owner can use when this is merged

He joins Boxes with Lines and the work flows by itself: each Box's OUTPUT goes to the next Box, or back into an earlier Box's same chat. A Check decides yes or no with a real LLM call. A Human approval waits for him. He runs a sub-canvas, uses it at another location, and exports and imports it. His pull-request example and his GitHub-vulnerabilities drawing both run end to end.

## Requirements

R8 to R12, R14, R20, R23 to R25. Read "How R9 and R10 are applied" in `spec.md`. It is the whole behaviour of a Line.

## What is built

**Lines and OUTPUT**

- A Line can be drawn from one step to another, and removed.
- When a Box's turn finishes, its final response is its OUTPUT (R9). The Box shows it.
- The OUTPUT goes along every Line that leaves the Box (R10):
  - into a Box that has not run: that Box's chat starts with its prompt and the OUTPUT as input;
  - into a Box that has already run: the OUTPUT is sent as a message into that same chat.
- In the chat, a message that came along a Line is visibly marked as coming from the Board and names the Box it came from.
- Boxes and Lines added while others are running are live at once (R8).
- A sub-canvas can be run manually (R20): running it starts the Boxes that no Line points to.
- Sending a message, learning that a turn finished and reading the final response use T3 Code's own features. Nothing polls. The Board's state survives a server restart.

**Check (R11)**

- A Check can be added and joined with Lines. It has a question, one Line for yes and one for no.
- When an OUTPUT arrives, the Check makes one LLM call with its question and that OUTPUT, and gets yes or no. The model is chosen the way T3 Code chooses models.
- The OUTPUT then goes down the Line for that answer, under the same rules as any Line.
- The Check shows its last answer and the reason the call gave. A call that fails or does not answer yes or no is shown as failed. It is never turned into a yes or a no.

**Human approval (R12)**

- A step named exactly "Human approval" can be added and joined with Lines. It has the text of what the owner is asked.
- When an OUTPUT arrives, it asks the owner through T3 Code's native tool, so the question appears wherever T3 Code already shows questions that wait on him.
- When he approves, the OUTPUT goes along the step's Lines. The step shows whether it has been reached, is waiting, or is approved.

**Reuse (R14)**

- Use at another location: from a sub-canvas, the owner gives a location and gets a copy on the Board with every Box, Check, Human approval and Line, and that location set on its Boxes. Nothing in the copy has run.
- Export: a sub-canvas can be exported to a file he can keep and share. It holds what is needed to recreate the sub-canvas and no chats.
- Import: an exported file can be imported onto a Board, on this machine or another. Importing asks for the location to run it at. A file that cannot be read is refused with a message saying what is wrong, and the Board is left unchanged.

**Added by the owner after the first Board (R23 to R25, `owner-words.md` sections 11 and 12)**

- A sub-canvas is a concept of its own (R23). A Box or other step dropped into it is part of it, and that is stored. Dragging it out takes it out. Running, using at another location and exporting a sub-canvas act on its parts.
- The Board follows the design (R24): its types of node (Box, Start, Check, Human approval), the look of a Box, and drawing a Line by dragging from one step to the next.
- Other agents edit and use the Board (R25). The owner called this "one super critical thing": "Our canvas will be edited and used by other agents as well, including you. So make sure it is editable from outer agents." An agent that is asked to create a canvas can create it, and a skill tells agents how.
- The owner asked for this to be built on the same branch and the same pull request as ticket 02.

**Native first (R1)**

- Confirm each T3 Code feature from `spec.md` section 6 in this fork before using it, and name its file and symbol in the pull request.

## Done when

- [x] Two Boxes joined by a Line: the second starts by itself when the first finishes, with the first's OUTPUT as its input.
- [x] A Line back to a Box that already ran puts the message in that same chat, and the chat answers there.
- [x] A Line drawn from an already finished Box, while the sub-canvas is running, takes effect without a restart.
- [x] The drawing's flow runs with a real model: a Box, a Check "Vuln present?", and a Box that runs only on yes. No answer is preset, defaulted or simulated anywhere in the code path.
- [x] The owner's pull-request example runs end to end: code changes, validation, Human approval, make the pull request. The question is asked with T3 Code's native tool and shown where T3 Code shows such questions.
- [x] The words "needs you" and a bare "approval" do not name the human step anywhere in the UI or the code.
- [x] Running a sub-canvas starts it; two sub-canvases run at the same time.
- [x] After a server restart mid-run, no OUTPUT is lost, none is delivered twice, and a waiting Human approval is still waiting.
- [x] A sub-canvas with Boxes, a Check, a Human approval and a Line back is used at a new location, run there, and finishes.
- [x] Export then import on a second T3 Code server recreates the sub-canvas exactly and it runs there. The file holds no chat content, no token numbers and no credentials. A damaged file is refused.
- [x] Each bullet of "How R9 and R10 are applied" has a unit test named after it. Unit tests cover the Check (yes, no, failed call), export, import and a damaged file.

- [x] A step dragged into a sub-canvas is part of it and one dragged out is not, and that survives a reload (R23).
- [x] Box, Start, Check and Human approval can each be added, and a Line is drawn by dragging from one step to another (R24).
- [x] An outside agent that has only the skill creates a sub-canvas with a Start, Boxes, a Check, a Human approval and Lines, and runs it (R25).

## Not allowed

- Any limit, cap, counter, wait-for-all rule, confirmation, pause or extra control on top of R9 and R10 (R22). If a case seems to need one, set `Status: blocked-on-owner`.
- A Check decided by anything other than an LLM call; reject, timeout, reminder or retry behaviour; a library or gallery of sub-canvases; variables in prompts; subscriber, cron or events. None of these is specified.

## Standards

`AGENTS.md`, section "Factory Board fork: read this first". All of it applies. Branch: `board/03-lines-check-human-approval-and-reuse` from `main`. One pull request into `main` of the fork. The agent does not merge.

## Resolving

Follow the Tracker note in `map.md`: set `Status: claimed` before any work; when done append `## Answer`, set `Status: resolved`, and add one line under "Decisions so far" in `map.md`. If the owner's words and T3 Code's native behaviour do not determine something, set `Status: blocked-on-owner`, write one plain question with one example, and stop.

## Answer

Built on `board/02-the-board-boxes-and-chats`, in the same pull request as ticket 02, as the owner asked (`owner-words.md` section 11). The pull request walks the "Done when" list and names every T3 Code feature used, with its file and symbol.

**Facts later tickets need**

- Membership is stored (R23). Every Box and every other step has `subCanvasId`. Dropping a step into a Sub-canvas sets it and dragging it out clears it. Removing a Sub-canvas leaves its steps on the Board with no Sub-canvas.
- A step that is not a Box is in `steps`, by `kind`: `check`, `humanApproval` or `start`. A Line is `{ id, from, to, branch? }`. The reducer refuses a Line to itself, a second Line between the same two steps, a Line into a Start, a Check Line without `branch`, a second yes or a second no, and a `branch` on any other Line.
- An OUTPUT on its way is a `BoardDelivery` stored on the Board. Its id is made from what caused it and the Line. The ids T3 Code is asked with are made from the delivery's id, so a delivery handled again after a restart asks for the same chat or the same message, and T3 Code answers with what it already did.
- `BoardEditOperation` is what clients and agents may send. `BoardFlowOperation` is the server's alone: only T3 Code produces an OUTPUT, a Check's answer or a Human approval.
- The flow is `apps/server/src/board/BoardFlow.ts`. Everything it asks of T3 Code goes through `BoardT3Code.ts` (launch, send, the Check's call, the Human approval question) and `BoardChatReader.ts` (reading a turn). It learns that a turn finished from T3 Code's lifecycle event stream. Nothing polls.
- A Box's OUTPUT is the final response of a completed turn, read as T3 Code's workflows read it (`subagentResultForRun`). A turn that failed or was stopped has none.
- A Check is one call of T3 Code's text generation (`generateTranscriptionPostProcessing`, the one operation that returns free text). The first line of the reply must be only yes or no. Anything else is `failed` and goes nowhere.
- A Human approval is one run of a T3 Code workflow that calls `ask`. Its definition file `factory-board-human-approval.ts` is saved the first time. It needs Settings, Labs, "Workflows" on. The question is in T3 Code's Workflows page, and the Approve button on the Board answers the same question.
- Run (R20) starts the steps of the Sub-canvas that no Line points to. A Sub-canvas where every step has a Line into it starts nothing: a Start is the step with no Line into it.
- Reuse (R14): `exportSubCanvas`, `readSubCanvasFile` and `importSubCanvasOperations` in `packages/shared/src/board.ts`. The file holds places, prompts, skills, models, questions, texts and Lines. It holds no location, no chat and no run state. A file is tried on an empty Board before it is taken, so it is refused whole or imported whole.
- Agents (R25): MCP tools `t3_board_read` and `t3_board_apply`, the commands `t3 board show`, `t3 board locations` and `t3 board apply`, and the skill `.agents/skills/factory-board/SKILL.md`.

**Found, not decided**

- A delivery that T3 Code refuses is kept on the step with T3 Code's reason and is not sent again, because the ticket forbids retry behaviour. It goes away when the step next takes an OUTPUT. This is also what happens to a Human approval while Workflows is off.
- A completed turn with no assistant text has the OUTPUT T3 Code gives such a turn: "Child task completed without an assistant result."
- On providers other than Claude and Codex, T3 Code adds its own instruction for a JSON "transcription" to the Check's prompt. The Check's prompt says the transcription is the answer. It was run with Claude only.
- The design shows these and the tickets forbid or do not specify them, so they are not built: the "×N" counters on Boxes and Lines, a Check decided by a command, the "daily" and "bot" kinds of Start, a Box name, and a location field on the Sub-canvas.
- If the Board file cannot be read when the server starts, the flow stops until the next start and says so in the log.

**Not done**

- Mobile: not requested by the owner (`spec.md` section 4).
- No upstream test was skipped, weakened or deleted.

## State on 1 January 2027: done and not done

The owner asked for this: "Update the tickets on what is done and what is not." Tickets 02 and 03 are in one pull request, number 2. It is open and not merged. CI is green on its last commit.

**Done**

- All fourteen "Done when" items. Each was walked in a real web client with no mocks. Boxes used Replay (dev) and every Check was a real call to Claude Haiku.
- A separate Opus agent reviewed the change, and another Opus agent built and ran a Sub-canvas with only the skill.
- CI failed once on this ticket and is fixed: T3 Code keeps a list of every `t3` command in `apps/server/src/feedback/FeedbackReport.ts` (`T3_CLI_COMMANDS`), and one of its tests requires each command to be in it. The `t3 board` commands are now in that list.

**Not done**

- The fix for a delivery that was sent a second time after a restart is proven by a unit test. It was not run again from a clean start on a real server.
- No provider other than Claude and Replay (dev) was used. The Check was not run on any other provider.
- The desktop app was never started.
- `evals/mcp-tool-use` was not run for the two new tools. It needs keys from the repository's `.env`, which an agent does not read.
- What ticket 03 sends over the websocket was not measured in the browser's network panel, as ticket 02 was.
- The pull request's text does not yet list `apps/server/src/feedback/FeedbackReport.ts` among the upstream files touched.
- The test Sub-canvases are still on the Board of the development state (`.t3`): "Line test", "Vuln flow", "Pull request flow", "Reuse me" and "Release train".

**Found and left as it is**

- When the server starts, a Box with no OUTPUT noted yet takes only its chat's latest turn, not every turn before it.
- The flow stops when `board.json` cannot be read at a start of the server. It says so in the log and runs again at the next start.
- A Check's reason text can lie over a Line that passes under the Check.
- `apps/server/src/process/WatchWorker.test.ts`, an upstream test this work did not touch, failed once when run on this machine. It passes in CI. The cause was not found.

**Waits for the owner's words**

- A delivery that T3 Code refuses is kept on the step and is not sent again, because this ticket forbids retry behaviour.
- A Human approval reached while Settings, Labs, "Workflows" is off is refused in that same way and is not asked again.

All of this is carried into [ticket 04](./04-testing-and-improvements.md).
