# Map: Factory Board

Label: wayfinder:map

## Destination

The Board works inside this fork of T3 Code, on the `main` branch: requirements R1 to R49 in [`spec.md`](./spec.md) are met, each proven by its ticket's "Done when" list, and built to the standards in `AGENTS.md`. Nothing is in it that the owner did not ask for.

## Notes

- **Authority.** [`owner-words.md`](./owner-words.md) holds the owner's own words. It outranks everything else here. [`spec.md`](./spec.md) numbers those words as requirements. [`poc.html`](./poc.html) is the design the owner provided: the Board follows its node types and look (R24), and a ticket outranks it.
- **This map carries execution.** Wayfinder plans by default. The owner has asked for the tickets here to be built, one at a time, by an agent session ("I will start Claude Code and ask it to finish the tickets one by one"). So a `task` ticket here is resolved when its outcome is built, verified and its pull request is open, not when a decision is written down.
- **One ticket per session.** Take the lowest-numbered ticket in [`tickets/`](./tickets/) that is open, unblocked and unclaimed. Claim it before any work.
- **Standards.** `AGENTS.md`, section "Factory Board fork: read this first". Ticket 01 puts them there and enforces them; nothing else starts before it is resolved.
- **No invention (R22).** No new requirement, assumption or rule. When the owner's words and T3 Code's native behaviour do not determine something, set the ticket to `Status: blocked-on-owner`, ask one plain question with one example, and stop.
- **Native first (R1).** Use T3 Code's own features before building a mechanism.
- **Reporting to the owner.** A blocker or the next step, in five lines at most. No account of what was done. No ASCII diagrams.
- **Tracker.** Markdown files in `docs/factory-board/tickets/`, one per ticket. Each has a `Type:` line, a `Status:` line (`open`, `claimed`, `blocked-on-owner` or `resolved`) and a `Blocked by:` line. A ticket is unblocked when every ticket it lists is `resolved`. Claim: set `Status: claimed` before any work. Resolve: append `## Answer`, set `Status: resolved`, and add one line under "Decisions so far" below.
- **Roles.** The owner decides and merges. The orchestrator (the Claude session that wrote this map) reviews each pull request against the ticket and the standards. A Claude Code session in this folder builds one ticket.

## Decisions so far

<!-- one line per resolved ticket: [ticket title](link): gist -->

- [01 Guardrails and quality standards](./tickets/01-guardrails-and-quality-standards.md): standards A to I are in `AGENTS.md`, two git hooks check commit titles and pushes, CI runs on GitHub's runners, and every pull request goes to `main` (no `dev` branch).
- [02 The Board, its Boxes and their chats](./tickets/02-the-board-boxes-and-chats.md): the Board is one `board.json` file changed by operations through one shared reducer, a Box is a real T3 thread that is asked for once, the canvas is hand-written with no dependency, and the chat's relation to the Board is the thread group "Board".
- [03 Lines, Check, Human approval and reuse](./tickets/03-lines-check-human-approval-and-reuse.md): an OUTPUT on its way is a delivery stored on the Board with ids made from what caused it, so a restart loses none and sends none twice; a Check is one T3 Code text generation call, a Human approval is a T3 Code workflow `ask`, membership of a Sub-canvas is stored, and agents change the Board with `t3 board apply` or the `t3_board_apply` tool.
- [06 Project dropdown, run history and live runs](./tickets/06-project-dropdown-run-history-and-live-runs.md): a Sub-canvas has a project of its own, picked in T3 Code's own project dropdown in its header, and picking one puts every Box of it there; the Board keeps each run as one entry of its Sub-canvas's history (`runs`), so a chat a Box lets go of stays on the Board; and a Box's numbers come from one subscription to T3 Code's own usage events, with nothing read again. The owner declined the ticket's four questions; the ticket's Answer says how each was settled.
- [07 Hooks that start a sub-canvas by themselves](./tickets/07-hooks-that-start-a-sub-canvas.md): what the ticket calls a hook is a Trigger, a step added from Add, and a Line leads from it to what it starts. It has one of four types that are never mixed, each with its own entry in Add, its own dialog and its own look: Webhook and Schedule, for which T3 Code's own scheduled task (`board-trigger:<trigger id>`) does the waiting and hands the run to the Board with no chat in between; Workflow, for which the server keeps a T3 Code workflow file (`board-trigger-<trigger id>.ts`, with a digest in the name when the id has anything but `a-z 0-9 - _`) that finds new pull requests and issues while Workflows is on under Settings, Labs; and Custom, which a person starts with a command, a crontab line, a git hook or a workflow file of their own, through the operation `trigger.fire`. A Box names what started its run as `${trigger.…}` and what came along the Line as `${output}`, and there are no custom variables; a messenger is reached with a connector, never with code written for it. A Sub-canvas shows its id in its header. **The main limit:** a newer run takes the place of an older one that has not finished. Every step a run reaches starts afresh, so the earlier chats finish but their OUTPUT goes no further, and of two events close together only the later is sure to reach the last step.

## Not yet specified

In scope, not sharp enough to ticket. Do not design or build any of it. It graduates into tickets when the owner specifies it.

- **"expose".** The drawing's arrow reads "subscriber, expose". "expose" is not explained.
- **A Check decided by something other than an LLM call.** "…or something that will be used for validation." Not said which.
- **Mobile clients.** Not mentioned by the owner.

## Out of scope

- **Custom variables in prompts**: `${trigger.…}` and `${output}` are the standard (R41, R42). The owner said "but no custom".
- **Pi Roam, and Claude Code plugins, as hosts**: T3 Code was chosen.
- **What the design shows and a ticket forbids**: counters on Boxes and Lines, a Check decided by a command, and its simulated answers.
