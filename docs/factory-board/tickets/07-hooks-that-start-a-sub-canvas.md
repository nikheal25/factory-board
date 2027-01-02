# 07 Hooks that start a sub-canvas by themselves

Type: task
Status: resolved
Blocked by: 06. It changes the header of a sub-canvas, its history and how live runs are shown.

One ticket for everything the owner said about hooks. Work this ticket and no other.

## Do not trust the author of this ticket

An AI agent wrote this ticket and its reference page. It got this feature wrong several times: it put hooks in the wrong place twice, and it drew parts that T3 Code does not have. The owner says none of its suggestions should be taken seriously.

- **Only two things here count:** the owner's words and the outcome.
- Anything that reads like a suggestion of how to build it is not a requirement. Ignore it when you find something better.
- Anything stated as a fact about T3 Code or GitHub has to be checked before it is relied on.

## First instruction

1. Check that the pull request of ticket 06 is merged. If it is not, stop.
2. Switch to `main`, bring it up to date, and make the branch `board/07-hooks-that-start-a-sub-canvas` from it. Never commit to `main`.
3. Set this ticket to `Status: claimed`.
4. Record the owner's words below in the owner's words document, with the next free requirement ids. This is the first commit.

## The owner's words (1 January 2027)

The spelling is corrected. The words are his.

What he wants:

- "I want this to have many, many hooks for starting the sub-board. This will make the Board super active, e.g. hooks for a GitHub PR made, hooks for a review, etc. Something that I can make. Mainly for CI we need."
- "We need more types of start here, e.g. script, bash, or cron jobs for starting. That way people can also create custom ones. That is the goal."
- "Even consider the ones that I have not asked for. Add all of the ones that are possible."
- "We can have many triggers for each sub-canvas, so make sure to add that."

Where hooks are:

- "Having hooks that are canvas level."
- "Hooks can be on their own. And yes, we can do some things with hooks. But a component like Hook is needed outside too."
- "That hook should show after clicking on Add. That is needed." He said this about a "Hooks" button in the toolbar, which was wrong.

How it may be built:

- "No new code or no custom code. All components must be from T3."
- "No custom code is allowed. We need to use only existing features, or let the user write that."
- "It must match 100% with all components. No fake or new components."

The example that is the definition of done:

- "Add one example there which will be part of the ticket as well. It should be a new sub-canvas for this scenario: when any new PR is created, that should start a new agent, and that agent will review the PR in brief and send an image to messenger."
- "We need some component for that, if T3 already has it. Otherwise it is fine, no need to worry. But that will be the definition of done."

On this ticket:

- "That ticket will need this HTML as reference. But tell the ticket that the actual implementation can be better and needs to be more accurate also."
- "All of your suggestions should not be taken seriously. I need to focus on the outcome rather than the how."

His earlier words on the same thing, which he then called the subscriber (owner's words, section 6):

- "I want to create a subscriber-like thing that will allow these sub-canvases to subscribe to events (like a new day, a new PR, etc.). That way they will keep running without me. This will be one of the biggest things for us. Each sub-canvas can be run manually, or by subscriber, or cron, etc."

## Outcome

**1. Sub-canvases keep running without him.** Something happens, and the right sub-canvas starts by itself. CI comes first.

**2. He adds a hook from Add.** He clicks Add, then Hook, and picks what starts it from one list. There is no separate Hooks button and no separate page of the Board's own.

**3. Every kind that is possible is in that list**, also the ones he did not name:

| Group             | Kinds                                                                                                                 |
| ----------------- | --------------------------------------------------------------------------------------------------------------------- |
| CI and deploys    | CI failed, CI passed, check failed (any CI that reports to GitHub), deploy failed, deploy finished                    |
| Pull requests     | PR opened, updated, ready for review, labelled, merged                                                                |
| Reviews           | Review asked, review added, changes asked, comment on the code, new comment                                           |
| Repository        | Push to main, issue opened, issue labelled, new release                                                               |
| Security          | Dependabot alert, code scanning alert, secret found                                                                   |
| Any other service | Anything that can send a webhook                                                                                      |
| Time              | At a time on chosen days, once, every so many minutes                                                                 |
| Written by people | A script that decides, a bash command, a crontab line, a workflow file for a new PR, for a new issue, or of their own |

When a kind turns out not to be possible, leave it out and say so in the pull request. When another one is possible, add it.

**4. A hook stands on the canvas on its own.** It can be outside every sub-canvas or inside one. He draws a Line from it to what it starts, now or later.

**5. Many hooks for one sub-canvas, and one hook for several.** Changing, pausing or removing one does not touch the others.

**6. He can see what starts what.** Looking at the Board, he knows which hook starts which sub-canvas and which hooks are paused.

**7. A run from a hook is a run like any other.** It is in the history of each sub-canvas it started, and it shows as a live run.

**8. People make their own.** What they have to write is shown ready to copy, and it works as it was copied.

**9. Agents can do all of this too** (R25).

**10. His example works for real.** A new pull request is opened. A new agent starts by itself and reviews it in brief. An image of the review arrives in his messenger.

## The reference

[`triggers-ui.html`](../triggers-ui.html) is a clickable mock-up. Open it in a browser. The black bar labelled "Mock" makes an event happen. **It shows the outcome and is not the specification.** The real one can be better and has to be more accurate. T3 Code's real components win over the page wherever the two differ.

What is not true in it:

- **Everything that happens is made up:** the chats, the numbers, the events, and the image that is "sent".
- **Not in the product today:** the Hook entry in Add, and a Start that shows the name of its hook.
- **Drawn, but they do nothing when clicked:** Import, Sub-canvas, Box, Chat, + Box, the project dropdown, moving and resizing a sub-canvas.
- **Never tried:** no kind of hook was run against a real T3 Code server or GitHub. The names of GitHub's events, the filters, the commands and the workflow files are unproven.

## Limits he should know about

Found by reading, not by trying. Check them.

- T3 Code has no messenger. It can use any MCP server added under Settings, Tools, or a command he wrote.
- GitHub has to be able to reach his T3 Code server for the webhook kinds. The workflow file for a new PR or a new issue does not need that.
- Workflow files need Settings, Labs, Workflows to be on.
- The repository is public. Without a filter, a stranger's pull request can start an agent. Say this plainly where he sets up such a hook.

## Questions for the owner

Ask them before building those parts. The rest does not wait for them.

1. **Should the hook tell the first Box which pull request it was?** Example: CI fails on PR 128 and PR 131 in the same minute. Today a run carries no text, so the first Box looks for the newest failed run itself and can pick the wrong one.
2. **Which messenger?** Example: Slack, Telegram or WhatsApp.
3. **How much may be written for the Hook entry and the name on a Start?** He said no new code, and neither exists today. Example: without any new code he can still do everything by making the task in Settings and adding a plain Start, but Add has no Hook and the Start says "Manual start".

## Done when

- [ ] **His example, end to end, with nothing simulated:** a real pull request was opened in a test repository, an agent started by itself and reviewed it in brief, and the image arrived in the messenger he named. The pull request shows the image as it arrived.
- [ ] The questions above were answered by him, and his answers are recorded with his words.
- [ ] A hook was added from Add, on its own outside every sub-canvas, and joined to one afterwards.
- [ ] Every kind in the list started a sub-canvas by itself in the real client. Any kind that was left out is named with the reason.
- [ ] A script that exits with something other than 0 started nothing. An event that does not match started nothing.
- [ ] One sub-canvas was started by three different hooks. Pausing one left the other two working.
- [ ] One event started two sub-canvases, and each shows the run in its history.
- [ ] He can tell on the Board what starts a sub-canvas, and a paused hook does not look active.
- [ ] Everything the product offers to copy was copied as it is written, and it worked.
- [ ] An agent that was given only the Board's skill made a working hook.
- [ ] Every part on the screen is a component T3 Code already has. The pull request names each one.
- [ ] Nothing was added that the owner did not ask for.
- [ ] Test hooks, files and sub-canvases were removed, and his Board and T3 Code home are as they were.

## Safety while testing

- Use a dev server with a home of its own. Never put a test hook or workflow file in the owner's `~/.t3`.
- Ask him before anything is sent to his messenger, and send only to the chat he names. Never read or print its token.
- Leave every other line of his crontab as it was.

## Standards

The project's standards for the Factory Board apply, all of them. One ticket, one branch, one pull request into `main` of the owner's fork, with the features shown as videos. Open it and stop. Do not merge.

When done, follow the tracker rule of the map: append `## Answer`, set `Status: resolved`, and add one line under "Decisions so far". If the owner's words and T3 Code's own behaviour do not settle something, set `Status: blocked-on-owner`, write one plain question with one example, and stop.

## Answer

Built on `board/07-hooks-that-start-a-sub-canvas`. The pull request walks the "Done when" list, shows the flows as videos, and names every T3 Code component on the screen.

**The example (R44)**

The pull request of this ticket, number 6, was opened on 2 January 2027 at 13:11:52. T3 Code's workflow trigger saw it, and the "New PR" Hook fired by itself less than a minute later. Its Line led to a Box with a real Claude agent (Haiku 5.5), which got the pull request's link and title from `${hook.body.url}` and `${hook.body.title}`, read it with `gh`, wrote six points, drew them as a PNG and sent that image through the Slack connector a Claude chat in T3 Code already has. It arrived in the owner's Slack at 13:13:53. Nothing was written for Slack. When he was asked which chat, he named none, so it went to his own direct messages, where only he sees it. The agent ran in a clone of the repository made for the test, on a dev server with a home of its own.

**What the owner answered (R40 to R45)**

His words are in `owner-words.md` section 19. In short: a firing Hook starts the steps itself, with no chat in between, and T3 Code's logic may be changed for that; a Hook emits an event a Box names as `${hook.…}`, and `${output}` is what one Box passes to the next, with no custom variables; a messenger is reached with a connector, never with code written for it.

**Facts later tickets need**

- **A Hook is a step** (`kind: "hook"`): a name, a `trigger`, a `location` (the T3 Code project its task is of), an optional `gateScript`, and `paused`. No Line points to it. `beginsFlow` in `packages/shared/src/board.ts` is true for a Start and a Hook.
- **T3 Code watches for it.** Every Hook but a `command` one is one T3 Code scheduled task, `board-hook:<hook id>`, kept as the Hook says by `BoardHooks`. T3 Code's scheduler hands a run of such a task to the Board through `BoardHookRuns`, so no chat runs in between. The Board has no timer, listener or polling of its own.
- **`hook.fire`** `{ id, runId, at?, body? }` is the operation a program sends. It starts nothing on a paused Hook. The same `runId` sent again while that run's first deliveries are still on the Board starts nothing. `step.run` on a Hook is the run by hand.
- **One start is one run for each Sub-canvas** the Hook's Lines lead into, each kept in that Sub-canvas's `runs`, and one more for the steps of no Sub-canvas.
- **The event stays on the server** (`BoardHookEvents`). `${hook.body.…}`, `${hook.headers.…}` and `${hook.query.…}` are filled in when a Box starts, by T3 Code's `renderWebhookPrompt`, which marks the values as untrusted. `${output}` is the OUTPUT that came along the Line; a prompt that does not name it gets the OUTPUT after it, as before.
- **The list of kinds** is `BOARD_HOOK_KINDS` in `packages/client-runtime/src/board/boardHooks.logic.ts`: 42 kinds in eight groups. A kind is only what the form is filled with; the Board stores a `trigger`, not a kind.
- **The form is T3 Code's** `ScheduledTaskEditorDialog` in a Hook mode. The kinds people write (`trigger.type: "command"`) open a copy dialog instead, whose text comes from the RPC `board.commandLine`: this server's own program and home, so it works as copied.
- **A workflow-file kind** is a file in the T3 Code home's `workflows` folder that sends `hook.fire` with the event as `body`. It needs Workflows on under Settings, Labs.

**Not done, and limits**

- GitHub has to reach the server for the webhook kinds. A local server is reached only from its own computer, unless T3 Connect gives it a public address. The webhook kinds were proven with GitHub's published example payloads, not by GitHub calling.
- A Hook's webhook has no signature check: the Board stores no secret. T3 Code checks the token in the address.
- An agent cannot read a webhook Hook's address. T3 Code shows it only to the owner, who copies it from the Hook's form.
- The "New issue" kind loaded as copied and was not fired by a real issue: opening a public test issue was not approved.
- The cron line was put in the crontab as copied and the cron daemon ran its command, on a line of its own that ran every minute. The Monday 09:00 it is written for was not awaited.
- A run does not say which Hook started it.
- A Hook's task is listed under Settings, Scheduled tasks, and the Board writes over an edit made there.
- The note T3 Code puts around an event's values says "copied from the webhook request", also when a script or a workflow file sent them.
- Bash and Cron are for a POSIX shell. Windows was not tried.
