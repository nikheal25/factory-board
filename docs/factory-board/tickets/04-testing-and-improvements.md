# 04 Testing and improvements

Type: task
Status: claimed
Blocked by: 03

## The owner's words

"Next ticket will be testing and improvements. That is it." (`owner-words.md` section 13)

On testing (`owner-words.md` section 11): "Do actual testing." "0 mock data, 0 mocks allowed. If you must do a mock, then make sure that component says mock in the UI."

## Outcome the owner can use when this is merged

Everything tickets 02 and 03 built has been used in the real app, with no mocks, and what did not work, or did not match his words and the design, is fixed. Nothing new is on the Board.

## Requirements

R1 to R25 as they stand in `spec.md`, and R26 to R31, which the owner named while this ticket was worked on (`owner-words.md` sections 16 and 17).

## What is done

**Testing**

- The pull request of tickets 02 and 03 is merged into `main` before this ticket starts. The work is tested on `main`.
- Every "Done when" item of tickets 02 and 03 is walked again, in the web client and in the desktop app, with no mocks.
- Everything in "Not checked yet" below is checked.

**Improvements**

- An improvement is a change that makes something the owner already asked for work, or match his words and the design (R24). A new feature is not an improvement.
- Every defect the testing finds is fixed and proven the way `docs/internals/15_testing.md` requires.
- Everything in "Found and left as it is" below is fixed, where the owner's words and T3 Code's native behaviour say what the fix is.
- An improvement the owner names goes into `owner-words.md` and into this ticket before it is built.
- Named by the owner (`owner-words.md` section 14): a Box has no skill field. A skill is picked while typing the Box's prompt, as in T3 Code's composer.
- Named by the owner (`owner-words.md` section 15): a Box is added and edited in a panel over the Board. The panel holds T3 Code's own new-chat view, with its composer, project picker and model picker, and says that Send saves the Box and starts no chat. The Board has no composer of its own for a Box.
- Named by the owner (`owner-words.md` section 16, R26): Run asks first in T3 Code's own confirm box, and a run starts new chats. The steps a run reaches let go of the chat, OUTPUT and answer of the run before.
- Named by the owner (section 16, R27): removing a sub-canvas removes everything in it, after T3 Code's own confirm box says what goes. T3 Code has no undo for deleting (it asks to confirm instead), so none is built.
- Named by the owner (section 16, R28): a Human approval is answered Approve or No. No stops the flow at the step, and the step shows No.
- Named by the owner (section 16, R29): the header of a sub-canvas shows the locations of its Boxes as T3 Code shows a chat's project. The colour is picked from the header. "Use at another location" is in the menu. Export has the icon T3 Code uses for exporting a file.
- From the review (section 16, "address the feedback"): a sub-canvas that grows moves what is below it down, as the design does; the model's name on a Box has the whole top row; a waiting Human approval shows the OUTPUT it asks about, and a failed one says Failed.
- Not built, by the owner's rule "no new implementation" (section 16): undo, stopping a Box, search, selecting several steps, a floor for zooming out.
- Named by the owner (`owner-words.md` section 17, R30): each run of a sub-canvas is a T3 Code thread group in the left-hand list, named by the sub-canvas and when the run started. Every chat the run starts is in it. The canvas shows the current run. Shown only while Settings, Labs, "Thread groups" is on, which T3 Code has off by default. A Box joined by a Line after the run started is of that run once the run's OUTPUT reaches it.
- From the second review (section 17, "fix it all", R31), by its item numbers:
  - 1: the access chosen in the panel is saved with the Box and its chat starts with it. A chat dropped on the Board keeps its access with its Box. A Box starts in the project's own folder (R7), so the panel refuses "New worktree" and says so.
  - 2 and 14: the Run confirm box says when a Human approval it reaches cannot ask because Workflows is off. A reason that is cut on a step is shown in full by T3 Code's tooltip.
  - 3: removing a Box, a Check, a Human approval or a Start asks first, in T3 Code's confirm box.
  - 4: Escape and the X of the panel ask before what was written is dropped. Saving an edited Box sends only what was changed in the panel, so what another client changed meanwhile is kept.
  - 5: as in the design, a step is not dropped with the pointer on another step or partly on a sub-canvas, and a sub-canvas is not dragged or resized with the pointer over something else. It goes back and says "No room there". What it already lay on is not in its way, and the arrow keys move freely. A step added from the toolbar, and a chat dropped on the Board, are placed as before.
  - 6: the OUTPUT a Human approval asks about is shown as T3 Code shows a response.
  - 7: Enter on a Check or a Human approval opens its editor. The design's Delete key removes a selected Line only, so a focused step is not removed by it.
  - 8 and 12: when the panel closes, focus goes to the Box, or to the "+ Box" that was used, through T3 Code's own focus. The Board pans to show what has keyboard focus, and stays where it is when a click or T3 Code moved the focus.
  - 9: Edit, Remove and the Line handle name their step.
  - 10: T3 Code's chat header starts with "Board" for a chat of the Board's, which leads back to the Board. T3 Code keeps a chat's group only while "Thread groups" is on, so it shows only then.
  - 11: the yes and no of a Line are not see-through in the dark theme.
  - 15: a Box that cannot start says which one thing it needs.
  - 20: resetting the zoom keeps the place the owner is looking at.
  - Left, as the owner was told: 13, 16 to 19 and 21 to 26.

## Not checked yet

From the state sections of tickets 02 and 03.

- The desktop app was never started. The Board has only been used in the web client.
- A physical trackpad was not used for pan and zoom.
- No provider other than Claude and Replay (dev) was used. The Check was not run on any other provider.
- The fix for a delivery sent a second time after a restart is proven by a unit test only. It was not run again from a clean start on a real server.
- `evals/mcp-tool-use` was not run for `t3_board_read` and `t3_board_apply`. It needs keys that an agent does not read, so the owner runs it or gives the keys another way.
- What ticket 03 sends over the websocket was not measured in the browser's network panel.
- `apps/server/src/process/WatchWorker.test.ts`, an upstream test, failed once on the owner's machine and passes in CI. The cause was not found.

## Found and left as it is

- Each read of a chat's numbers grows with the chat, by about 0.5 KB for each provider turn.
- A Box whose start was recorded and never sent shows Start and Remove and no Edit.
- After a chat is rewound, the Box shows the last token report until the next one arrives.
- When the server starts, a Box with no OUTPUT noted yet takes only its chat's latest turn.
- The flow stops when `board.json` cannot be read at a start of the server, until the next start.
- A Check's reason text can lie over a Line that passes under the Check.
- The pull request of tickets 02 and 03 does not list two upstream files it touched: `apps/server/src/feedback/FeedbackReport.ts` and `apps/web/src/components/sidebar/SidebarUpdatePill.browser.test.tsx`.
- The test Sub-canvases are still on the Board of the development state (`.t3`).

## Waits for the owner's words

Nothing is built for these until he says what he wants. Each is one question to him, with one example.

- A Box whose chat is deleted or archived in T3 Code. Today the Box stays and shows the prompt it stored.
- A delivery that T3 Code refuses. Today it is kept on the step with T3 Code's reason and is not sent again.
- A Human approval reached while Settings, Labs, "Workflows" is off. Today it is refused in that same way and is not asked again. The Run confirm box now says so before the run (section 17).

## Done when

- [ ] Every "Done when" item of tickets 02 and 03 is walked again on `main`, in the web client and in the desktop app, with no mocks. The pull request gives the result of each item.
- [ ] Every item of "Not checked yet" is checked, and the pull request gives the result of each.
- [ ] Every defect found is fixed and proven, or is written here as one question to the owner when his words and T3 Code's native behaviour do not say what the fix is.
- [ ] Every item of "Found and left as it is" is fixed, or is written here as one question to the owner.
- [ ] Every item of "Waits for the owner's words" has been put to the owner as one plain question with one example.
- [ ] `vp run check:changed` is green and CI is green.
- [ ] Nothing was added that the owner did not ask for (R22).

## Not allowed

- A new feature, requirement, limit, cap, counter, timeout, confirmation, retry or setting (R22), other than the confirm boxes the owner named (R26, R27) and the ones of the second review he said to fix (R31).
- Subscriber, cron, events, variables in prompts, a Check decided by anything other than an LLM call. None of these is specified.
- A mock in a test of the UI. If one is ever needed, the component says "mock" in the UI.
- Skipping, weakening or deleting an upstream test to get to green.

## Standards

`AGENTS.md`, section "Factory Board fork: read this first". All of it applies. Branch: `board/04-testing-and-improvements` from `main`. One pull request into `main` of the fork. The agent does not merge.

## Resolving

Follow the Tracker note in `map.md`: set `Status: claimed` before any work; when done append `## Answer`, set `Status: resolved`, and add one line under "Decisions so far" in `map.md`. If the owner's words and T3 Code's native behaviour do not determine something, set `Status: blocked-on-owner`, write one plain question with one example, and stop.
