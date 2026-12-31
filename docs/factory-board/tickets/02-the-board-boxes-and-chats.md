# 02 The Board, its Boxes and their chats

Type: task
Status: resolved
Blocked by: 01

## Outcome the owner can use when this is merged

He opens the Board in this fork, draws sub-canvases, adds Boxes, starts them, watches them work live, clicks any Box to land in that exact chat, and drags chats he already has onto the Board. His scattered chats are in one place.

## Requirements

R1 to R7, R13, R15 to R19, R21. Part of R8: nothing on the Board needs a reload.

## What is built

**The Board**

- A Board page in the web app and the desktop app, opened from the left sidebar and from the command palette. Nothing else in T3 Code changes.
- One canvas that is used like Excalidraw: it can be panned and zoomed (R2).
- Sub-canvases can be added to the canvas, named, moved and given a colour (R3, R16). Whatever can be added can be removed, as the upstream rule "Every way in needs a way out and a way to see it" requires.
- The Board is stored the way T3 Code stores its own durable state. It survives a restart and is the same on every connected client.

**Boxes**

- A Box can be added to the Board, inside a sub-canvas or outside one (R7). A Box has a prompt, a skill, a location and a model (R4, R18). The prompt field takes long, multi-line text. The model is picked with T3 Code's own model picker. There is no agent or harness field.
- Starting a Box starts a real T3 thread with that prompt, skill, location and model.
- That chat appears in the left-hand list like any other chat. Nothing in the list is replaced (R5). The relation between the chat and the Board is shown with a T3 Code native feature.
- Clicking a Box that has a chat goes to that exact chat's own page. It does not open at the side (R6). The owner can type there, also after the chat has finished, and the Box reflects it.
- A Box shows, live, as much as T3 Code knows about its chat: its status in T3 Code's own words, its model, and its tokens, cost, tool uses and duration at the side of the Box (R13).
- Several Boxes run at the same time at different locations, on different providers (R17).

**Existing chats**

- A chat in the left-hand list can be dragged and dropped onto the Board, onto empty canvas or into a sub-canvas (R15, R21). The drag builds on how T3 Code already drags thread rows.
- It becomes a Box that is that same chat. Its starting message becomes the Box's prompt. Its model and location are the chat's. The chat stays in the left list; nothing is copied.

**Native first (R1)**

- Every T3 Code feature this ticket relies on is listed in `spec.md` section 6. Confirm each one in this fork before using it, and name its file and symbol in the pull request. Where T3 Code has nothing, as for the canvas, declare what was added as section D.5 of the standards requires.

## Done when

- [ ] The Board opens from the sidebar and the command palette, on web and desktop. Pan and zoom work with mouse, trackpad and keyboard.
- [x] A sub-canvas can be added, named, moved, coloured and removed; each change is still there after a server restart and shows on a second connected client without a reload.
- [x] A Box can be added, edited, started and removed. Removing a Box never removes its chat.
- [x] A started Box's chat is in the left list and is an ordinary T3 thread in every way.
- [x] Clicking the Box opens that chat's own page; a follow-up typed there, also after it finished, shows on the Box.
- [x] Status and numbers on the Box change while the chat works, with no reload.
- [x] Three Boxes at three different locations run at once. A Box works with at least two different providers, and Claude Code is one of them.
- [x] A finished chat and a working chat can each be dragged onto the Board. The Box's prompt is the chat's first message, exactly, and the chat is still the same thread in the left list.
- [x] Every control, the drag included, has a keyboard way to do it.
- [ ] Unit tests cover the Board's and the Box's logic, named after the requirements they prove. Existing T3 Code tests are unchanged and green.

## Not allowed

- Lines, OUTPUT, Check, Human approval, running a sub-canvas, export or import. Those are ticket 03.
- A separate chat view, side panel or copy of the chat inside the Board.
- Any Box field beyond prompt, skill, location and model. Any sub-canvas property beyond name, position, size and colour.

## Standards

`AGENTS.md`, section "Factory Board fork: read this first". All of it applies. Branch: `board/02-the-board-boxes-and-chats` from `main`. One pull request into `main` of the fork. The agent does not merge.

## Resolving

Follow the Tracker note in `map.md`: set `Status: claimed` before any work; when done append `## Answer`, set `Status: resolved`, and add one line under "Decisions so far" in `map.md`. If the owner's words and T3 Code's native behaviour do not determine something, set `Status: blocked-on-owner`, write one plain question with one example, and stop.

## Answer

Built on `board/02-the-board-boxes-and-chats`, one pull request into `main` of the fork. The pull request walks the "Done when" list and names every T3 Code feature used, with its file and symbol.

**Facts later tickets need**

- The Board is one file, `board.json`, in the server's state directory, beside settings and keybindings. It is not in SQLite, because a fork migration would take a number that upstream will use.
- Wire types are in `packages/contracts/src/board.ts`. Every change is a `BoardOperation`. One pure reducer, `applyBoardOperation` in `packages/shared/src/board.ts`, is run by the server and by each client. A new kind of change is a new operation and a new case in that reducer.
- The server is `apps/server/src/board/BoardService.ts`. The methods are `board.subscribe` (a snapshot, then each accepted batch), `board.apply` and `board.addChats`. `Board.revision` goes up by one for each batch that changes the Board, and clients use it to stay in step.
- A Box with a chat has `threadId`. A Box that was asked to start has `startingThreadId` until T3 Code answers. Starting is: `box.claimStart`, then T3 Code's own launch with ids made from the thread id (`boxStartIds`), then `box.setThread`, or `box.releaseStart` when T3 Code made no thread. The chat is asked for once even if the answer is lost.
- A Box with a chat shows the chat. Its prompt, skill, location and model cannot be changed once it has a chat or was asked to start. One chat is one Box.
- A Box becomes part of a Sub-canvas when it is dropped with its centre inside it (`subCanvasUnder` in `packages/client-runtime/src/board/boardCanvas.logic.ts`). Since ticket 03 that is stored on the Box as `subCanvasId` (R23). Moving a Sub-canvas moves its Boxes. Removing one leaves them on the Board.
- Client logic is in `packages/client-runtime/src/board/`. The page is in `apps/web/src/components/board/`. The canvas is written by hand with CSS transforms and pointer events. No dependency was added.
- The relation between a chat and the Board is T3 Code's thread group "Board" (`BOARD_THREAD_GROUP`). It is seen in the left list only when Settings, Labs, "Thread groups" is on.
- A Box reads its numbers from `getThreadProjection` with only the provider threads and provider turns, again each time the chat adds an item or its turn changes state.

**Found, not decided**

- For Claude Code and Codex, T3 Code records tokens and duration for a chat, and no cost or tool-use count. The Box shows the numbers T3 Code has and leaves the others out. Replay (dev) reports no tokens.
- The owner's words do not say what a Box does when its chat is deleted or archived in T3 Code. Today the Box stays and shows the prompt it stored. Nothing was built for this case.
- The zoom has no smallest or largest value, and a Sub-canvas has no smallest size, because none was asked for (R22).

**Not done**

- Mobile: not requested by the owner (`spec.md` section 4). The MCP tools came with ticket 03 (R25).
- No upstream test was skipped, weakened or deleted.

## State on 1 January 2027: done and not done

The owner asked for this: "Update the tickets on what is done and what is not." Tickets 02 and 03 are in one pull request, number 2. It is open and not merged. CI is green on its last commit.

**Done**

- Eight of the ten "Done when" items, in full. Each was walked in a real web client with no mocks, with Replay (dev) and Claude Code.
- The unit tests of the Board and the Box, each named after the requirement it proves.

**Not done**

- First item, in part. The Board was opened and used in the web client only. The desktop app was never started. A physical trackpad was not used: its scroll and pinch events were sent to the page instead.
- Last item, in part. The tests are green, but one upstream test is no longer unchanged. `apps/web/src/components/sidebar/SidebarUpdatePill.browser.test.tsx` counts the buttons of the sidebar's footer, and the Board button made that one more, so its two counts went from 6 and 7 to 7 and 8. What the test checks is the same. No upstream test was skipped, weakened or deleted.
- The pull request's text does not yet list that file among the upstream files touched.

**Found and left as it is**

- Each read of a chat's numbers grows with the chat, by about 0.5 KB for each provider turn, because `getThreadProjection` cannot be asked for only the newest turn.
- A Box whose start was recorded and never sent shows Start and Remove and no Edit.
- After a chat is rewound, the Box shows the last token report until the next one arrives.

**Waits for the owner's words**

- What a Box does when its chat is deleted or archived in T3 Code. Today it stays and shows the prompt it stored.

All of this is carried into [ticket 04](./04-testing-and-improvements.md).
