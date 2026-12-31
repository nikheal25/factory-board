# 05 Documentation

Type: task
Status: open
Blocked by: 04

## The owner's words

"Also have one ticket for documentation." (`owner-words.md` section 13)

He said no more than this. This ticket reads "documentation" as the kinds of documentation T3 Code already keeps, written for the Board, because the Board is built to T3 Code's standards (`owner-words.md` section 11). If he meant something else, his words replace what is below before the work starts.

## Outcome the owner can use when this is merged

A person or an agent who has never seen the Board can read how to use it and how it is built, in the same places and the same form as T3 Code's own documentation.

## Requirements

No new requirement. The documentation describes R1 to R25 as they are built. It adds nothing to them.

## What is written

**For the person who uses the Board**

- A page in `docs/user/`, in the form of the pages already there. It says how to do each thing the owner can do on the Board: open it, add a Sub-canvas, a Box, a Start, a Check and a Human approval, draw a Line, start a Box, run a Sub-canvas, drag a chat onto the Board, use a Sub-canvas at another location, export it and import it.
- It says what must be turned on in T3 Code for a part to work: Settings, Labs, "Workflows" for a Human approval, and Settings, Labs, "Thread groups" to see the group "Board" in the left list.
- The `t3 board` commands are in `docs/user/cli.md` with T3 Code's other commands.

**For the person or agent who changes the Board's code**

- A page in `docs/internals/`, under that folder's own rule: durable decisions, constraints that cross components, and traps the code cannot explain, each with a link to the source. No field lists, no control flow, no file catalogue.
- `docs/README.md` links both pages.

**For the agent that edits the Board (R25)**

- `.agents/skills/factory-board/SKILL.md` is checked against the Board as it is after ticket 04, and made true where it is not.

## Done when

- [ ] The user page is in `docs/user/`. Every step in it was done in a real client exactly as written, and it worked.
- [ ] The internals page is in `docs/internals/` and follows that folder's rule. Every source link in it opens the file it names.
- [ ] `docs/user/cli.md` has the `t3 board` commands, and each example in it was run.
- [ ] An agent that is given only the skill builds and runs a Sub-canvas, as in ticket 03, on the Board as it is after ticket 04.
- [ ] `docs/README.md` links the new pages.
- [ ] The terms of `spec.md` section 2 are used exactly. There is no ASCII diagram anywhere.
- [ ] `vp run check:changed` is green.

## Not allowed

- Documenting anything that is not built: subscriber, cron, events, variables in prompts, mobile.
- A change to how the Board behaves. A defect found while writing is a new ticket.
- A new kind of document, a documentation site, or a tool for making documentation.

## Standards

`AGENTS.md`, section "Factory Board fork: read this first", and its upstream section "Documentation". All of it applies. Branch: `board/05-documentation` from `main`. One pull request into `main` of the fork. The agent does not merge.

## Resolving

Follow the Tracker note in `map.md`: set `Status: claimed` before any work; when done append `## Answer`, set `Status: resolved`, and add one line under "Decisions so far" in `map.md`. If the owner's words and T3 Code's native behaviour do not determine something, set `Status: blocked-on-owner`, write one plain question with one example, and stop.
