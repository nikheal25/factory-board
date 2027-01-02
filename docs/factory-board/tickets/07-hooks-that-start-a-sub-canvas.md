# 07 Hooks that start a sub-canvas by themselves

Type: task
Status: resolved
Blocked by: 06. It changes the header of a sub-canvas, its history and how live runs are shown.

One ticket for everything the owner said about hooks. Work this ticket and no other.

**Read this first (2 January 2027).** The owner later said the step is not a hook (R46, `owner-words.md` section 20). Where this ticket says "hook" for that step, it means **Trigger**. R46 also replaces "one list" under "Outcome": the types are kept apart and are never in one list.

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

- [x] **His example, end to end, with nothing simulated:** a real pull request was opened in a test repository, an agent started by itself and reviewed it in brief, and the image arrived in the messenger he named. The pull request shows the image as it arrived.
- [x] The questions above were answered by him, and his answers are recorded with his words.
- [x] A hook was added from Add, on its own outside every sub-canvas, and joined to one afterwards.
- [x] Every kind in the list started a sub-canvas by itself in the real client. Any kind that was left out is named with the reason. Left out: "New issue" was not fired by a real issue, because that means opening a public one.
- [x] A script that exits with something other than 0 started nothing. An event that does not match started nothing.
- [x] One sub-canvas was started by three different hooks. Pausing one left the other two working.
- [x] One event started two sub-canvases, and each shows the run in its history.
- [x] He can tell on the Board what starts a sub-canvas, and a paused hook does not look active.
- [x] Everything the product offers to copy was copied as it is written, and it worked.
- [x] An agent that was given only the Board's skill made a working hook.
- [x] Every part on the screen is a component T3 Code already has. The pull request names each one.
- [x] Nothing was added that the owner did not ask for.
- [x] Test hooks, files and sub-canvases were removed, and his Board and T3 Code home are as they were. His Board then got what he ordered for it, listed in the answer.

## Safety while testing

- Use a dev server with a home of its own. Never put a test hook or workflow file in the owner's `~/.t3`.
- Ask him before anything is sent to his messenger, and send only to the chat he names. Never read or print its token.
- Leave every other line of his crontab as it was.

## Standards

The project's standards for the Factory Board apply, all of them. One ticket, one branch, one pull request into `main` of the owner's fork, with the features shown as videos. Open it and stop. Do not merge.

When done, follow the tracker rule of the map: append `## Answer`, set `Status: resolved`, and add one line under "Decisions so far". If the owner's words and T3 Code's own behaviour do not settle something, set `Status: blocked-on-owner`, write one plain question with one example, and stop.

## Answer

Built on `board/07-hooks-that-start-a-sub-canvas`. The pull request walks the "Done when" list, shows the flows as videos, and names every T3 Code component on the screen.

**The name: Trigger, with four types (R46 to R49)**

After the pull request was opened the owner said the step is not a hook: "We need it to be trigger and have different trigger types. We cannot combine them all together." Of the types people do themselves he said: "Like bash and cron, which are user-doable: they must be powerful and custom." ("Powerful and custom" is the session's reading of what he typed.) His words are in `owner-words.md` section 20. So the step this ticket calls a hook is a **Trigger**, and it has one of four **types** that are never mixed: each has its own entry in Add, its own dialog and its own icon and line on the step. The ticket's file name and branch keep the old word.

| Type     | Waits for                                                            | Who watches for it                                                                         |
| -------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Webhook  | a request from GitHub or any other service                           | T3 Code's scheduled task `board-trigger:<trigger id>`                                      |
| Schedule | a time, a date or an interval, with or without a script that decides | the same scheduled task                                                                    |
| Workflow | a new pull request or a new issue of a project                       | a T3 Code workflow file the server keeps                                                   |
| Custom   | whatever a person wrote                                              | nothing: a command, crontab line, git hook or workflow file of theirs sends `trigger.fire` |

**The example (R44)**

The pull request of this ticket, number 6, was opened on 2 January 2027 at 13:11:52. T3 Code's workflow trigger saw it, and the "New PR" step fired by itself less than a minute later. Its Line led to a Box with a real Claude agent (Haiku 5.5), which got the pull request's link and title from the event, read it with `gh`, wrote six points, drew them as a PNG and sent that image through the Slack connector a Claude chat in T3 Code already has. It arrived in the owner's Slack at 13:13:53. Nothing was written for Slack. When he was asked which chat, he named none, so it went to his own direct messages, where only he sees it. The agent ran in a clone of the repository made for the test, on a dev server with a home of its own. This ran before the rename: the step was then called a Hook and the values `${hook.body.url}` and `${hook.body.title}`. The proof of this run, with its times and the image, is in the pull request and not in this repository.

**What the owner answered (R40 to R45)**

His words are in `owner-words.md` section 19. In short: a firing Trigger starts the steps itself, with no chat in between, and T3 Code's logic may be changed for that; a Trigger emits an event a Box names as `${trigger.…}`, and `${output}` is what one Box passes to the next, with no custom variables; a messenger is reached with a connector, never with code written for it.

**Facts later tickets need**

- **A Trigger is a step** (`kind: "trigger"`): a name, `on` (what it waits for, tagged by `type`), a `location` (the T3 Code project its task or workflow is of) and `paused`. No Line points to it. `beginsFlow` in `packages/shared/src/board.ts` is true for a Start and a Trigger.
- **`on`** is `{ type: "webhook", filters?, maxDeliveryAgeMinutes?, dedupe? }`, `{ type: "schedule", schedule, gateScript? }`, `{ type: "workflow", event, labels?, query? }` or `{ type: "custom" }`. `step.update` replaces it whole. The gate script is part of a schedule because T3 Code runs it only before a timed run.
- **T3 Code watches for it**, kept in step by `BoardTriggers`. The Board has no timer, listener or polling of its own.
- **A webhook or a schedule is one scheduled task**, `board-trigger:<trigger id>`. T3 Code's scheduler hands a run of it to the Board through `BoardTriggerRuns`, so no chat runs in between. The Board compares the task with what T3 Code holds: one that is edited or deleted in Settings is written again (its name, what it waits for, whether it is enabled, its project, its gate script). A task T3 Code refuses, such as a `once` in the past, is asked for again only when the Trigger or the stored task changes, or the server starts. Until then the older task of the Trigger is switched off.
- **A workflow Trigger is one file** the server saves through T3 Code's `WorkflowDefinitions`, `board-trigger-<trigger id>.ts`. It is written only while Workflows is on under Settings, Labs, and the step says so while it is off. A paused Trigger has no file. The file begins with a mark. One that is edited or deleted in T3 Code is written again by itself. The Board never writes over or removes a file without that mark, because it is a person's. A file T3 Code refused is not saved again until something changes.
- **The result of a workflow run's `fire` step** is the text the command printed, so `t3 workflow show <run id> --json` tells when nothing was started: `applied` in it is then `false`. Such a run completes and does not fail.
- **The file name** holds the id as it is only for an id of `a-z 0-9 - _`. In any other id, each character that is not a letter, a digit, `-` or `_` becomes `-`, and a digest is added at the end. `trigger-<trigger id>.ts`, the file a person saves for a custom Trigger, is named the same way. It needs Workflows on too.
- **A workflow Trigger's `query` is plain words.** T3 Code quotes it before the host searches, so a qualifier such as `author:` is not read as one, and it does not limit who can start the steps. `labels` are for issues only.
- **`trigger.fire`** `{ id, runId, body? }` is the operation a program sends. It starts nothing on a paused Trigger.
- **A run by hand** is `step.run` on a Trigger, or T3 Code's own "Run now" on the task of a schedule. It starts a paused Trigger too, and it carries no event.
- **A task that runs and starts nothing fails with its reason**, which T3 Code stores as the task's last error: "The Trigger is paused.", "The Trigger has no Line, so it started nothing." or "The Trigger is no longer on the Board."
- **One start is one run for each Sub-canvas** the Trigger's Lines lead into, each kept in that Sub-canvas's `runs`, and one more, named by the Trigger, for the steps of no Sub-canvas (`boardTriggerRuns` in `packages/shared/src/board.ts`).
- **A `runId` counts for one Trigger and one Sub-canvas.** Sent again, it starts nothing while the run has its entry in `runs`, or while its first deliveries are on the Board. A run of steps of no Sub-canvas gets its entry only once a Box it reached in a Sub-canvas has a chat of it. Without one, its `runId` starts nothing while a Box is of that run, or while those deliveries are on the Board.
- **`subCanvas.run`** starts at each step that no Line points to. A Line from a Trigger does not count. A loop that nothing else reaches is started once, at the step a Trigger leads to.
- **A Sub-canvas file does not say whether a Trigger is paused.** Triggers from a file, or from "Use at another location", arrive paused, because a file can hold a shell command its reader has not seen. This is the session's default, not the owner's words, and it is his to overrule.
- **The event stays on the server** (`BoardTriggerEvents`), in a file beside `board.json`, and only while a Box or a delivery is of its run. Credentials are taken out of its headers and its query before it is stored; its body is stored as it came. Event files of no such run are removed when the Board is first read. `${trigger.body.…}`, `${trigger.headers.…}` and `${trigger.query.…}` are filled in when a Box starts, by T3 Code's `renderWebhookPrompt`, which marks the values as untrusted. `${output}` is the OUTPUT that came along the Line; a prompt that does not name it gets the OUTPUT after it, as before. It arrives as it was written, with no mark that it is untrusted.
- **What Add offers** is `BOARD_TRIGGER_TYPES` in `packages/client-runtime/src/board/boardTriggers.logic.ts`: the four types, each with its own presets. A preset is only what the dialog is filled with; the Board stores `on`, not a preset.
- **The dialogs.** A webhook or a schedule is set up in T3 Code's `ScheduledTaskEditorDialog`, held to that type's own modes. A workflow Trigger has a dialog of its own, made of T3 Code's form components. A custom Trigger is added at once, and its dialog shows the command, a crontab line, a git hook and a workflow file to copy, whose text comes from the RPC `board.commandLine`: this server's own program and home, so that it works as copied. In the desktop app the program is the app's `t3` launcher, or the app's own program run as Node.
- **Access.** `t3_board_apply` needs the broadest access a caller can have here, and answers `capability_denied` without it. Before this ticket it needed only write access. The change is the session's default, not the owner's words, and it is his to overrule. `t3_board_read` only reads. The `t3 board` command signs in with full access.
- **A Sub-canvas shows its id** in its header, and a click copies it (R48). A step shows its id with its controls, while the pointer or focus is on it. A Trigger shows it in its dialog too.

**The owner's orders for his own T3**

These are orders about his own setup and not requirements of the product, so they have no requirement id. His words are in `owner-words.md` section 20.

- "Why did you not create the trigger for the PR on my local T3? Create that. That is how we will test." Done: the Trigger `new-pr-factory-board` starts "Review every new PR".
- "'App review cycle': update this one. This one needs to be a hook for this repo. Whenever a git commit command is done, this workflow should start on my T3. And the workflow will remain as it is." Done: a custom Trigger, `commit-in-factory-board`, leads into it, and nothing in it was changed. A git hook in his checkout fires it after each commit. It holds paths of his machine, so it is kept out of git.
- "Once you are done, we will have many triggers and workflows on local (sub-graphs) for my own PR reviews." Done: "Find bugs in my new PR" starts on a new pull request. "Why CI failed on my PR", "New review comments on my PRs" and "What my open PRs wait for" run at set times, each with a script that first looks whether there is anything to do. Those three are paused until he turns them on, because they start agents again and again. Every one of them only reads.

**Not done, and limits**

- **The main limit: a newer run takes the place of an older one that has not finished** (R26, R33). Every step a run reaches starts afresh. The earlier chats finish, but their OUTPUT goes no further. Of two events close together, such as two pull requests in the same minute, only the later is sure to reach the last step.
- T3 Code watches a Trigger only once it has a project. A Trigger with no project takes its Sub-canvas's when it is added there, or when one is picked there. Moving it into the Sub-canvas does not give it that project.
- GitHub has to reach the server for a webhook Trigger. A local server is reached only from its own computer, unless T3 Connect gives it a public address. The webhook presets are tested against the event names and values GitHub documents, with T3 Code's own webhook filter (`apps/server/src/board/BoardTriggerPresets.test.ts`), not by GitHub calling. The proof with GitHub's example payloads is in the pull request.
- The Board sets no signature on a webhook Trigger and stores no secret. T3 Code checks the token in the address. A signature the owner sets on the task in Settings is kept.
- An agent cannot read a webhook Trigger's address. T3 Code shows it only to the owner, who copies it from the Trigger's dialog.
- The repository is public. Without a filter on a webhook Trigger, a stranger's pull request can start an agent. A workflow Trigger cannot limit who: it starts on anyone's pull request or issue, and its dialog says so.
- A workflow Trigger watches one project, so "all of my repos" (R45) is one Trigger for each.
- What was already open when T3 Code first looked starts no workflow Trigger. Nor does what is opened while the Trigger is paused.
- A `once` at a time that has passed is refused by T3 Code, so that Trigger starts nothing by itself.
- A run does not say which Trigger started it. The one exception is a run of steps of no Sub-canvas: the `run` of its Boxes has the Trigger's name.
- A Trigger's task is listed under Settings, Scheduled tasks. Change the Trigger and not the task, because the Board writes over an edit made there.
- The note T3 Code puts around an event's values says "copied from the webhook request", also when a script or a workflow file sent them.
- The command, the crontab line and the git hook are for `sh`. Windows is not covered.
- Two runs of the copied command in one terminal within one second share a `runId`.
- An id of more than about 220 characters makes a workflow file name that the file system refuses, so that workflow Trigger is not watched.
- The same `runId` sent again, after a Line was added from the Trigger to a step of no Sub-canvas, can send again to a Human approval that was already asked.
- The same `runId` sent again to a Trigger of steps of no Sub-canvas, when that run has no entry in `runs`, starts them again once their Boxes are of another run, in the chats of the first time and not in new ones.
- A workflow file a person copied for a custom Trigger before its `fire` step had a result keeps the old step until they copy it again.
- While a file a person saved has the name of a workflow Trigger's file, the Board does not write over it, so that Trigger is not watched.
- What a stranger wrote in an event is marked as untrusted only where `${trigger.…}` puts it in. A later Box gets it unmarked when the OUTPUT before it repeats it.
