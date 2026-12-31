# Factory Board: product requirements

The authority is [`owner-words.md`](./owner-words.md). This file organises those words into numbered requirements so tickets and code comments can cite them. Where this file and `owner-words.md` differ, `owner-words.md` wins.

## 1. What we are building

A **Board** inside this fork of T3 Code: one large live canvas where each box is a real T3 chat, boxes are joined by lines, and boxes are grouped into sub-canvases that can be reused at another location. The owner calls it his software factory. It brings chats that would otherwise be scattered into one place. It replaces nothing in T3 Code.

## 2. Terms

Use these words exactly, in code, comments, UI copy and tickets.

| Term           | Meaning                                                                                                                                                                                                           |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Board          | The one canvas.                                                                                                                                                                                                   |
| Sub-canvas     | A named group of boxes and lines on the Board that gets a few things done. It is a concept of its own: a step dropped into it is part of it (R23). It has a colour, and it can be used at another location (R14). |
| Box            | One agent session. A Box is one T3 thread (a chat).                                                                                                                                                               |
| Line           | A connection from one Box (or Check, or Human approval) to another.                                                                                                                                               |
| OUTPUT         | The final response of a Box when its turn finishes.                                                                                                                                                               |
| Check          | The yes/no decision step, drawn as a diamond.                                                                                                                                                                     |
| Human approval | The step where the owner is required.                                                                                                                                                                             |
| Start          | The step a flow is started from by hand. No Line points to it. It is one of the design's node types (R24).                                                                                                        |
| Location       | The folder a chat runs in. In T3 Code this is the project's workspace root.                                                                                                                                       |
| Skill          | A skill the Box is driven by.                                                                                                                                                                                     |
| Model          | The model the Box's chat uses, chosen the way T3 Code chooses models.                                                                                                                                             |
| Subscriber     | The later feature that lets a sub-canvas start from an event.                                                                                                                                                     |

## 3. Requirements

Each requirement cites the section of `owner-words.md` it comes from.

| ID  | Requirement                                                                                                                                                                                                                    | Source  |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- |
| R1  | The host is this fork of T3 Code. Use T3 Code's native features wherever they exist. "If it is working in T3 then it is T3."                                                                                                   | 1, 3, 5 |
| R2  | There is one Board. It is used like Excalidraw: a canvas you draw on. It is canvas driven.                                                                                                                                     | 1, 4    |
| R3  | The Board holds many sub-canvases. Each gets a few things done. Many run at the same time.                                                                                                                                     | 2, 4    |
| R4  | A Box is one agent session, and that session is a T3 chat. A Box has a prompt, a skill, a location and a model. The prompt can be long. There is no "agent" or harness field: the model is selected as T3 Code selects models. | 1, 2, 5 |
| R5  | Chats stay in the left-hand list where they are. Nothing is replaced. The Board has a relation to those chats, and the Board launches them.                                                                                    | 4       |
| R6  | Clicking a Box takes the owner to that exact chat. It does not open at the side. He can type in that chat, including after it has finished.                                                                                    | 4       |
| R7  | A new chat can be started from the Board: add a new Box and start on it.                                                                                                                                                       | 4       |
| R8  | The Board is live and not static. Boxes and flows can be added in real time while others are running, and they are part of the live Board.                                                                                     | 4       |
| R9  | When a Box finishes, its final response is its OUTPUT.                                                                                                                                                                         | 5       |
| R10 | Boxes are joined in a line: when one finishes, the next one in line runs. A message can be sent back to a Box that ran before; the response goes into the same chat of that Box.                                               | 1, 5    |
| R11 | A Check is decided by an LLM call or by something used for validation. It is never a guess or a preset answer.                                                                                                                 | 2, 5    |
| R12 | The human step is called "Human approval". It uses T3 Code's native tool. It is not called "needs you" or "approval".                                                                                                          | 1, 5    |
| R13 | The live Board shows as much information as possible. Example given: while a session is running, show its tokens and similar at the side of the Box.                                                                           | 4       |
| R14 | A sub-canvas is a template. It can be used at a different location or repo. Sub-canvases can be exported and then used elsewhere, for example taking a CI/CD sub-canvas into a new project and running it there.               | 4, 5    |
| R15 | An existing chat can be brought onto the Board by drag and drop. Its starting message becomes the prompt of the Box.                                                                                                           | 5       |
| R16 | A sub-canvas can be given a colour.                                                                                                                                                                                            | 5       |
| R17 | Many agents run in parallel at different locations. Different harnesses take part through T3 Code. Claude Code should work, if possible.                                                                                       | 1, 4    |
| R18 | A Box can be driven by a skill.                                                                                                                                                                                                | 4       |
| R19 | The result is lightweight. The same footprint can be reused.                                                                                                                                                                   | 1       |
| R20 | A sub-canvas can be run manually.                                                                                                                                                                                              | 6       |
| R21 | Philosophy: the owner does not design everything up front. He works, then brings that work onto the Board so it becomes part of the design naturally.                                                                          | 5       |
| R22 | No new requirement, assumption or rule may be added by anyone implementing this. Examples he named: a max value, max iterations.                                                                                               | 7       |
| R23 | A sub-canvas is not just visual. It is a concept of its own: when a Box is dropped into it, the Box is part of that sub-canvas.                                                                                                | 11      |
| R24 | The Board follows the design the owner provided (`poc.html`): its types of node, including the Start, the look of a Box, and drawing a Line from one Box to the next. The implementer makes no decisions of its own.           | 11      |
| R25 | Other agents edit and use the Board as well, so it is editable from outside agents. An agent that is asked to create a canvas can create it. A skill tells agents how.                                                         | 12      |

### How R9 and R10 are applied

Apply them literally and add nothing:

- Every finished turn of a Box produces an OUTPUT: its final response.
- The OUTPUT goes along every Line that leaves that Box.
- When it arrives at a Box that has not run, that Box's chat starts with its prompt and the OUTPUT as input.
- When it arrives at a Box that has already run, it is sent as a message into that Box's same chat.

No limit, wait, counter, cap, confirmation step or extra control is added on top of these. The owner said how one agent calls the next "will come out in the solution as we go": where T3 Code's native behaviour gives the answer, use it and say so in the pull request.

## 4. Not yet specified

In scope, but the owner has not specified it yet. Do not design, build or decide any of it. When work reaches one of these, stop and raise it to the owner.

- **Subscriber.** Sub-canvases subscribe to events such as a new day or a new PR, so they keep running without the owner. "Each sub-canvas can be run manually, or by subscriber, or cron." He said: "We can look into the subscriber later as we go." Only the manual run (R20) is in scope now.
- **"expose".** The arrow in the drawing is labelled "subscriber, expose". The word "expose" has not been explained.
- **A Check decided by something other than an LLM call.** He said: "It can be an LLM call or something that will be used for validation." Which other thing has not been said. Only the LLM call is built.
- **Mobile clients.** The owner has not mentioned them. Board work targets the web app and the desktop app that wraps it.

## 5. Out of scope

- **Variables in prompts** (`${}`): "that is for the future."
- **Pi Roam and Claude Code plugins as hosts.** T3 Code was chosen.
- **Anything in the POC that is not in `owner-words.md`.**

## 6. What T3 Code already has

Found by reading the upstream source at commit `bbfe52fb` (29 December 2026). This fork was cut from a newer upstream commit, `5257ccfb31`, so paths may have moved. Each build ticket confirms the lines it relies on in this fork before any code depends on them.

| Need                                 | T3 Code feature                                                                                              | Where                                                                           |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| A chat that survives restarts        | Thread                                                                                                       | `docs/internals/00_glossary.md`                                                 |
| A location                           | Project, rooted at a directory. A thread can also exist with no project.                                     | `docs/internals/00_glossary.md`, `docs/user/thread-sidebar.md`                  |
| Choosing a model                     | Model picker grouped by provider, with a project default model                                               | `apps/web/src/components/chat/ProviderModelPicker.tsx`, `docs/user/composer.md` |
| Different harnesses                  | Providers: Codex, Claude Code, Cursor, OpenCode and others                                                   | `AGENTS.md`, `packages/provider-*`                                              |
| Skills                               | Invoked with `$` in a message                                                                                | `docs/user/composer.md` ("Commands and skills")                                 |
| Start a chat from code               | `create_threads` and the thread launch tool                                                                  | `apps/server/src/mcp/toolkits/orchestrator/tools.ts`                            |
| Send a message into an existing chat | `t3_thread_send`: starts an idle thread, steers a running turn, or queues                                    | same file                                                                       |
| Know a turn has finished             | `t3_thread_wait`                                                                                             | same file                                                                       |
| Read the final response              | `t3_thread_read`                                                                                             | same file                                                                       |
| Ask the human                        | `ask` in Workflows, shown under "Needs you"; `t3_pending_request` for threads                                | `docs/user/workflows.md`, `apps/server/src/mcp/toolkits/thread/tools.ts`        |
| Chat status words                    | "Working", "Completed", "Needs you", "Awaiting Input", "Pending Approval", "Waiting", "Failed"               | `apps/web/src/components/Sidebar.logic.ts`                                      |
| Tokens and cost of a chat            | `ThreadTokenUsageSnapshot`: used and max tokens, input, output, cached, reasoning, tool uses, duration, cost | `packages/contracts/src/providerRuntime.ts`                                     |
| Grouping chats in the left list      | Thread groups (Labs, off by default)                                                                         | `docs/user/thread-sidebar.md`                                                   |
| Dragging chats                       | Threads are already draggable in the left list                                                               | `docs/user/thread-sidebar.md`                                                   |
| Running on a schedule or an event    | Workflows triggers (every, daily, webhook, new issue, new PR) and scheduled tasks                            | `docs/user/workflows.md`, `apps/server/src/workflows`                           |
| A canvas                             | Nothing. No canvas or graph library is in the repository.                                                    | `package.json` files                                                            |

## 7. The design

[`poc.html`](./poc.html) is the design the owner provided: a clickable mock-up with simulated data. Open it in a browser.

- After the first Board the owner said to follow it (R24, `owner-words.md` section 11): its types of node (Box, Start, Check, Human approval), the look of a Box, and drawing a Line from one step to the next. Where a ticket is silent on how something on the Board looks or is operated, the design decides, so that nobody implementing it decides.
- The real implementation uses T3 Code's native features underneath (R1).
- A ticket outranks the design. What the tickets forbid stays out even though the design shows it: the counters on Boxes and Lines ("×N"), a Check decided by a command, the "daily" and "bot" kinds of Start (subscriber), and variables in prompts.
- Its simulated answers and its JSON export format are not requirements.
