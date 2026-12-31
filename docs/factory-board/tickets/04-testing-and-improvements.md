# 04 Testing and improvements

Type: task
Status: open
Blocked by: 03

## The owner's words

"Next ticket will be testing and improvements. That is it." (`owner-words.md` section 13)

On testing (`owner-words.md` section 11): "Do actual testing." "0 mock data, 0 mocks allowed. If you must do a mock, then make sure that component says mock in the UI."

## Outcome the owner can use when this is merged

Everything tickets 02 and 03 built has been used in the real app, with no mocks, and what did not work, or did not match his words and the design, is fixed. Nothing new is on the Board.

## Requirements

No new requirement. R1 to R25 as they stand in `spec.md`.

## What is done

**Testing**

- The pull request of tickets 02 and 03 is merged into `main` before this ticket starts. The work is tested on `main`.
- Every "Done when" item of tickets 02 and 03 is walked again, in the web client and in the desktop app, with no mocks.
- Everything in "Not checked yet" below is checked.

**Improvements**

- An improvement is a change that makes something the owner already asked for work, or match his words and the design (R24). A new feature is not an improvement.
- Every defect the testing finds is fixed and proven the way `docs/internals/15_testing.md` requires.
- Everything in "Found and left as it is" below is fixed, where the owner's words and T3 Code's native behaviour say what the fix is.
- The owner has named no improvement of his own yet. One he names goes into `owner-words.md` and into this ticket before it is built.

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
- A Human approval reached while Settings, Labs, "Workflows" is off. Today it is refused in that same way and is not asked again.

## Done when

- [ ] Every "Done when" item of tickets 02 and 03 is walked again on `main`, in the web client and in the desktop app, with no mocks. The pull request gives the result of each item.
- [ ] Every item of "Not checked yet" is checked, and the pull request gives the result of each.
- [ ] Every defect found is fixed and proven, or is written here as one question to the owner when his words and T3 Code's native behaviour do not say what the fix is.
- [ ] Every item of "Found and left as it is" is fixed, or is written here as one question to the owner.
- [ ] Every item of "Waits for the owner's words" has been put to the owner as one plain question with one example.
- [ ] `vp run check:changed` is green and CI is green.
- [ ] Nothing was added that the owner did not ask for (R22).

## Not allowed

- A new feature, requirement, limit, cap, counter, timeout, confirmation, retry or setting (R22).
- Subscriber, cron, events, variables in prompts, a Check decided by anything other than an LLM call. None of these is specified.
- A mock in a test of the UI. If one is ever needed, the component says "mock" in the UI.
- Skipping, weakening or deleting an upstream test to get to green.

## Standards

`AGENTS.md`, section "Factory Board fork: read this first". All of it applies. Branch: `board/04-testing-and-improvements` from `main`. One pull request into `main` of the fork. The agent does not merge.

## Resolving

Follow the Tracker note in `map.md`: set `Status: claimed` before any work; when done append `## Answer`, set `Status: resolved`, and add one line under "Decisions so far" in `map.md`. If the owner's words and T3 Code's native behaviour do not determine something, set `Status: blocked-on-owner`, write one plain question with one example, and stop.
