# 03 Lines, Check, Human approval and reuse

Type: task
Status: open
Blocked by: 02

## Outcome the owner can use when this is merged

He joins Boxes with Lines and the work flows by itself: each Box's OUTPUT goes to the next Box, or back into an earlier Box's same chat. A Check decides yes or no with a real LLM call. A Human approval waits for him. He runs a sub-canvas, uses it at another location, and exports and imports it. His pull-request example and his GitHub-vulnerabilities drawing both run end to end.

## Requirements

R8 to R12, R14, R20. Read "How R9 and R10 are applied" in `spec.md`. It is the whole behaviour of a Line.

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

**Native first (R1)**

- Confirm each T3 Code feature from `spec.md` section 6 in this fork before using it, and name its file and symbol in the pull request.

## Done when

- [ ] Two Boxes joined by a Line: the second starts by itself when the first finishes, with the first's OUTPUT as its input.
- [ ] A Line back to a Box that already ran puts the message in that same chat, and the chat answers there.
- [ ] A Line drawn from an already finished Box, while the sub-canvas is running, takes effect without a restart.
- [ ] The drawing's flow runs with a real model: a Box, a Check "Vuln present?", and a Box that runs only on yes. No answer is preset, defaulted or simulated anywhere in the code path.
- [ ] The owner's pull-request example runs end to end: code changes, validation, Human approval, make the pull request. The question is asked with T3 Code's native tool and shown where T3 Code shows such questions.
- [ ] The words "needs you" and a bare "approval" do not name the human step anywhere in the UI or the code.
- [ ] Running a sub-canvas starts it; two sub-canvases run at the same time.
- [ ] After a server restart mid-run, no OUTPUT is lost, none is delivered twice, and a waiting Human approval is still waiting.
- [ ] A sub-canvas with Boxes, a Check, a Human approval and a Line back is used at a new location, run there, and finishes.
- [ ] Export then import on a second T3 Code server recreates the sub-canvas exactly and it runs there. The file holds no chat content, no token numbers and no credentials. A damaged file is refused.
- [ ] Each bullet of "How R9 and R10 are applied" has a unit test named after it. Unit tests cover the Check (yes, no, failed call), export, import and a damaged file.

## Not allowed

- Any limit, cap, counter, wait-for-all rule, confirmation, pause or extra control on top of R9 and R10 (R22). If a case seems to need one, set `Status: blocked-on-owner`.
- A Check decided by anything other than an LLM call; reject, timeout, reminder or retry behaviour; a library or gallery of sub-canvases; variables in prompts; subscriber, cron or events. None of these is specified.

## Standards

`AGENTS.md`, section "Factory Board fork: read this first". All of it applies. Branch: `board/03-lines-check-human-approval-and-reuse` from `main`. One pull request into `main` of the fork. The agent does not merge.

## Resolving

Follow the Tracker note in `map.md`: set `Status: claimed` before any work; when done append `## Answer`, set `Status: resolved`, and add one line under "Decisions so far" in `map.md`. If the owner's words and T3 Code's native behaviour do not determine something, set `Status: blocked-on-owner`, write one plain question with one example, and stop.
