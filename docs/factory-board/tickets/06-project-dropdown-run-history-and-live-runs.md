# 06 Project dropdown, run history and live runs on the Board

Type: task
Status: claimed
Blocked by: nothing. The owner merged the pull request of ticket 04 and gave this ticket himself.

The owner hands this ticket to a new session. Work this ticket and no other.

At the owner's request this ticket names no files. Find each part by what it is called in the product.

## First instruction

1. Switch to `main` and bring it up to date. The pull request of ticket 04 is merged there.
2. Make a new branch from it: `board/06-project-dropdown-run-history-and-live-runs`.
3. Never commit to `main`. All work of this ticket is on that branch.
4. Set this ticket to `Status: claimed`.

## The owner's words (1 January 2027, after he merged ticket 04)

The spelling is corrected. The words are his.

On the box "Use at another location" (its words: "A copy of this sub-canvas is added below it, with every Box set to this location. Nothing in the copy has run." with a Location field, Cancel and "Use here"):

- "This is still not good."
- "On our main page we just select the project like this." (His picture: T3 Code's new-chat page, "What should we build in gamma?", with the project dropdown open. It has a search field, the projects, a pin on the chosen one, and "Add project".)
- "We need the selected project shown by default in the Board as a dropdown. The exact same component as the main chat box."
- "It will be somewhere here." (His picture: the header of a sub-canvas, where the project name, "+ Box", "Run", the colour and the three dots are.)
- "And also when I run it in the host it should show it."

On history:

- "Also, are we showing history or not? I do not see the history."
- "Why are you not showing the history for each sub-canvas?"
- "It will be a session and it must be shown there. Not per Box. Show it per canvas."

On live runs:

- "Not only that. If I have a sub-canvas running 2 live runs, then in the canvas it should also show that it is running."
- "Remember, we have one and only one goal. This will be a software factory. So a user like me needs to see all running things properly."
- "And the canvas also keeps updating values as much as it can, without adding code anti-patterns."

On how to work:

- "Think end to end. Fan out adversarial review using Opus subagents. Once that is done, then only act."

On this ticket:

- "Create a spec file for these changes. I will start a new session and will pass your spec to that session."
- "You need to tell, as the first instruction to that session, that it should make a new branch."
- "That new agent will need to make the same PR."
- "Do not put file names etc. in the spec."

Earlier words of his that still hold for this ticket:

- "In each sub-canvas we need the history of the sub-canvas's runs." "The older runs and the older history of that sub-canvas should be there."
- "I really want it to be visible in the same canvas but without cluttering the UI."
- "No new implementation, ever." "Follow the T3 standard."
- "The canvas will be live. We should show as much info as possible there."

## Before any code

1. Record the words above in the owner's words document as a new section. Give what they ask for the next requirement ids after R31 in the requirements list. This is the first commit. Nothing outside the owner's words is a requirement.
2. Think the whole change through, end to end: what the owner sees, what an agent sends, what the server keeps, what happens when two clients are open.
3. Write the plan, then fan out adversarial reviews of the plan with Opus subagents. Each reviewer gets the plan and the code, not your conclusion. Fix what is real.
4. Only then build.

## Outcome the owner can use when this is merged

**1. The project of a sub-canvas is a dropdown in its header.**

- It is T3 Code's own project dropdown, the same component as on the new-chat page: search, the list of projects, the pin, "Add project". No select of the Board's own.
- It is in the header of the sub-canvas, where the project name is shown today.
- It shows the selected project by default, without a click.
- The box "Use at another location" as it is today is what he called "still not good". The dropdown is how he picks the project.
- A sub-canvas can still be used at another location, exported and imported. That requirement stays.

**2. Each sub-canvas shows its history on the canvas.**

- The history is the runs of that sub-canvas. One run is one entry. It is not shown per Box.
- Older runs are there too, not only the current one.
- It is visible in the same canvas and does not clutter it.
- The thread groups in the left-hand list stay as they are. They are not a replacement for this: the owner looked at the Board and saw no history.
- If a setting of T3 Code must be on for the history to show, the Board says so in the place where the history would be. It never shows nothing without a reason.

**3. Every live run is shown as running.**

- A sub-canvas with two live runs shows on the canvas that both are running.
- Today a new run makes the Boxes let go of the chats of the run before. Those chats keep working in T3 Code, and the canvas stops showing them. That is the gap.
- The owner sees every running thing of the Board on the Board.

**4. The values on the canvas stay current.**

- State, tokens, cost, tool uses and time update as T3 Code's own live data arrives.
- No anti-patterns: no timer, no polling, no repeated reads, no re-render of the whole Board on each update, and nothing more over the websocket than the change needs.

**5. Agents can do the same.**

- Every change the owner can make here is a Board operation an agent can send. The Board's skill for agents and the text of the Board's tool stay true in the same commit.

## Questions for the owner

His words and T3 Code's own behaviour do not settle these. Ask each one before building the part it belongs to, in plain words, one at a time. Do not guess, and do not add an option to avoid deciding.

1. **Choosing another project in the dropdown.** Example: the sub-canvas "CI" shows "gamma", and he picks "beta". Does the same sub-canvas now belong to "beta", so its next run starts its chats there? Or is a copy of it made for "beta", as the box does today?
2. **"When I run it in the host it should show it."** Example: he runs "CI" while the dropdown shows "beta". Does he mean the chats that start in T3 Code must be in "beta" and show "beta" there? Or does he mean something else by "the host"?
3. **A sub-canvas whose Boxes are in different projects.** Example: "CI" has one Box in "gamma" and one in "beta". What does the one dropdown show, and what does picking "alpha" do to those two Boxes?
4. **One entry of the history.** Example: "CI" has a run from 14:41 that finished and a run from 14:58 that is still working. What does he want to see for each, and what should a click on the older one do?

## Done when

- [ ] The owner's words above are in the owner's words document, with requirement ids, before the first line of code.
- [ ] The plan was reviewed by Opus subagents before building, and the finished work was reviewed by Opus subagents before the pull request. The pull request says what each review found and what was done about it.
- [ ] Each question above was answered by the owner, and his answer is recorded with his words.
- [ ] The header of a sub-canvas has T3 Code's own project dropdown, and it shows the selected project by default.
- [ ] Each sub-canvas shows the history of its runs on the canvas, one entry for each run, with older runs.
- [ ] A sub-canvas with two live runs shows both as running. Walked in the real client with two runs working at the same time.
- [ ] The values on the canvas update while chats work, with no timer and no polling. The pull request says what was measured.
- [ ] Every rule has a unit test named after its requirement.
- [ ] An agent can send every change the owner can make here, and the skill and the tool text say so.
- [ ] Every flow was walked in the real client with the free replay provider. Test sub-canvases were removed afterwards, and the owner's Board is as it was.
- [ ] The pre-push check is green.
- [ ] Nothing was added that the owner did not ask for.

## The pull request

The same kind of pull request as ticket 04.

- One pull request, into `main` of the owner's fork. Never to the upstream repository.
- The repository's pull request template: Problem, Change, Surfaces, Scope, Verification.
- A video recording of the flows in the real client: the project dropdown, the history of a sub-canvas, and two live runs shown as running. Upload it to the pull request. Never commit it. Put it in the text before the pull request is opened.
- Scope links this ticket and lists the requirement ids. It lists every upstream file touched and every dependency added.
- Verification lists every command with its result, walks this "Done when" list item by item, and says plainly what was not checked.
- Commits: conventional titles, scope `board`, the body says why and ends with the ticket. No agent name in a commit. The model and the harness go in the pull request text.
- Open the pull request and stop. Run nothing after it. Do not merge.

## Not allowed

- A feature, requirement, limit, cap, counter, timeout, confirmation, retry or setting the owner did not ask for.
- A mechanism of the Board's own where T3 Code has one. A new mechanism needs a written reason in the pull request that names the T3 Code part that was considered.
- A timer, polling, or any other anti-pattern to keep the canvas current.
- Clutter on the canvas.
- A mock in a test of the UI.
- Skipping, weakening or deleting an upstream test.
- A git command that reverts, discards, deletes or rewrites work. No rebase, no force-push.

## Standards

The project's standards for the Factory Board apply, all of them. One ticket, one branch, one pull request. The agent does not merge.

## Resolving

Follow the tracker rule of the map: when done, append `## Answer`, set `Status: resolved`, and add one line under "Decisions so far". If the owner's words and T3 Code's own behaviour do not settle something, set `Status: blocked-on-owner`, write one plain question with one example, and stop.
