---
name: factory-board
description: Read and change the Factory Board from outside the app. Use when asked to create or edit a canvas or Sub-canvas, add Boxes, Checks, Human approvals, Starts or Lines, run a Sub-canvas, or look at what the Board is doing.
---

# Factory Board for agents

The Board is one canvas on a running T3 Code server. You change it with the same
operations the web client sends, so the owner sees every change at once.

- A **Box** is one chat. It has a prompt, a location (a project) and a model.
- A **Line** carries a Box's **OUTPUT** (the final response of a finished turn) to the next step.
- A **Check** is a yes/no question decided by one LLM call. It has one Line for yes and one for no.
- A **Human approval** holds the OUTPUT until the owner answers in T3 Code. Approve sends
  it on. No stops it there.
- A **Start** is a step with no Line into it. Running it starts the steps after it.
- A **Sub-canvas** is a named group of steps that get one thing done. A step is part of
  it through `subCanvasId`.

## Commands

Inside this repository run `node apps/server/src/bin.ts board …`. With T3 Code installed
run `t3 board …`. Add `--base-dir <T3 home>` when the server does not use the default
home; a dev server started here with `--home-dir .t3` uses `--base-dir .t3`.

```sh
t3 board show                 # the whole Board as JSON
t3 board locations            # the projects: a Box's `location` is one of these ids
t3 board apply '<JSON list>'  # change the Board; prints { applied, revision }
```

Outside clients over MCP use `t3_board_read` and `t3_board_apply` with the same shapes.

The operations are applied in order, each on its own: one that is refused does not
stop the others. `applied[i]` is `false` when operation `i` changed nothing: its target
is missing, its id is taken, or a rule below refused it. No reason comes back, so read
the Board again and compare it with the rules before you retry.

## Operations

You make every id: any text not used on the Board yet. Send every field the example
shows, including `"threadId": null` and `"approved": false`. To put a chat that already
exists on the Board, send `box.add` with that chat's id as `threadId`, and its starting
message, project and model as `prompt`, `location` and `model`. A Box is driven by a skill
by naming it in the prompt as `$name`, as in any T3 Code message. `colour` is null or one of gray,
red, orange, amber, yellow, lime, green, emerald, teal, cyan, sky, blue, indigo, violet,
purple, fuchsia, pink, rose.

```json
[
  {
    "type": "subCanvas.add",
    "subCanvas": {
      "id": "ci",
      "name": "CI",
      "x": 0,
      "y": 0,
      "width": 1200,
      "height": 400,
      "colour": "blue"
    }
  },
  {
    "type": "step.add",
    "step": { "kind": "start", "id": "ci-start", "x": 30, "y": 140, "subCanvasId": "ci" }
  },
  {
    "type": "box.add",
    "box": {
      "id": "ci-build",
      "x": 280,
      "y": 90,
      "subCanvasId": "ci",
      "prompt": "Build the project.",
      "location": "<project id>",
      "model": { "instanceId": "claudeAgent", "model": "claude-haiku-5-5" },
      "threadId": null
    }
  },
  {
    "type": "step.add",
    "step": {
      "kind": "check",
      "id": "ci-ok",
      "x": 640,
      "y": 120,
      "subCanvasId": "ci",
      "question": "Did the build pass?",
      "model": null
    }
  },
  {
    "type": "step.add",
    "step": {
      "kind": "humanApproval",
      "id": "ci-approve",
      "x": 820,
      "y": 126,
      "subCanvasId": "ci",
      "text": "Approve the release",
      "approved": false
    }
  },
  { "type": "line.add", "line": { "id": "l1", "from": "ci-start", "to": "ci-build" } },
  { "type": "line.add", "line": { "id": "l2", "from": "ci-build", "to": "ci-ok" } },
  {
    "type": "line.add",
    "line": { "id": "l3", "from": "ci-ok", "to": "ci-approve", "branch": "yes" }
  },
  { "type": "line.add", "line": { "id": "l4", "from": "ci-ok", "to": "ci-build", "branch": "no" } },
  { "type": "subCanvas.run", "id": "ci", "runId": "ci-run-1" }
]
```

The others:

- `subCanvas.update` `{ id, name?, x?, y?, width?, height?, colour? }`.
- `subCanvas.remove` `{ id }` removes the Sub-canvas and every step that is part of it,
  with their Lines. The chats of its Boxes stay in T3 Code. Nothing undoes it.
- `box.update` `{ id, x?, y?, subCanvasId?, prompt?, location?, model?, runtimeMode? }`, `box.remove` `{ id }`.
- `step.update` `{ id, x?, y?, subCanvasId?, question?, model?, text? }`, `step.remove` `{ id }`.
- `line.remove` `{ id }`.
- `step.run` `{ id, runId }` runs one step: a Box starts a chat with its prompt, and a
  Start sends along its Lines.
- `subCanvas.run` `{ id, runId }` runs each step of the Sub-canvas that no Line points to.
- Every run starts new chats. Each step the run reaches, which is where it starts and
  every step a Line leads to from there, starts afresh: a Box lets go of its chat and
  OUTPUT, a Check and a Human approval of their answer, and an OUTPUT still on its way
  to one of them is dropped. The old chats stay in T3 Code and are not stopped. Give
  every run a new `runId`. The client asks the owner to confirm a run; you are not asked,
  so run only what you were asked to run.
- Every run of a Sub-canvas is kept as a T3 Code thread group, named by the Sub-canvas
  and when the run started, for example `Release train · run 1 Jan 14:05`. Every chat
  the run starts is in it, and the Box shows the group as `run`. A run of a step that
  is part of a Sub-canvas is a run of that Sub-canvas. The server sets `run` and the
  run's `at`; do not send them. The owner sees the groups in the left-hand list only
  while Settings → Labs → Thread groups is on, which it is not by default. While it is
  off, T3 Code starts the chats in no group.
- A chat a Box lets go of stays in T3 Code, in the group it was started in.

## Rules the Board applies

- A Box needs `prompt`, `location` and `model` to start. While it has its chat
  (`threadId`), only its place and its Sub-canvas change.
- `runtimeMode` is the access the Box's chat starts with: `approval-required`,
  `auto-accept-edits`, `auto` or `full-access`, as T3 Code names them. Leave it out
  for the location's default.
- With the pointer, the client does not drop a step on another step or partly on a
  Sub-canvas, and does not drop a Sub-canvas over something else. The Board itself
  takes any place, so place what you add the same way.
- `model` is `{ "instanceId": <provider instance>, "model": <model id> }`, the values
  `t3 thread start --provider … --model …` takes. A Box already on the Board shows a
  pair that works. A dev server run from source also has the free replay provider,
  `{ "instanceId": "devReplay", "model": "showcase" }`, for Boxes. A Check needs a real
  model; with `model: null` it uses the server's text generation model.
- A Line from a Check needs `branch`: `"yes"` or `"no"`, one of each. No other Line has
  a `branch`. No Line points to a Start, joins a step to itself, or repeats another.
- When a Box's turn finishes, its OUTPUT goes along every Line that leaves it. Into a
  Box with no chat, the chat starts with its prompt and the OUTPUT. Into a Box with a
  chat, it is a message in that same chat, so within one run a Line back goes into the
  chat that run started. There is no limit on how often this happens, so a Line back
  makes a loop: put a Check or a Human approval in it.
- `line.add` from a Box that already has an OUTPUT, and whose chat is not working,
  sends that OUTPUT along the new Line at once.
- A Human approval needs Settings → Labs → Workflows on, which it is not by default.
  While it is off, the OUTPUT stays on the step as a delivery with `failed`. The owner
  answers in T3 Code.

## Placing steps

Coordinates are Board coordinates. Sizes: Box 300 × 176, Check 112 × 112, Human approval
216 × 100, Start 200 × 62. The top 48 of a Sub-canvas hold its name. Put a step inside
the area of the Sub-canvas it is part of, leave about 70 between steps, and place a new
Sub-canvas where `t3 board show` shows free space.

## Reading what happened

`t3 board show` gives each Box's `threadId` and latest `output`, each Check's `last`
answer and reason, each Human approval's `approved` or `no`, and `deliveries`: the OUTPUTs still
on their way to a step (`to`), with `failed` saying why one could not be delivered.

- A Check's `last.answer` is `yes`, `no` or `failed`. A reply whose first line is not
  just yes or no is `failed`, and a failed Check sends the OUTPUT nowhere.
- A Human approval is waiting when a delivery to it has a `workflowRunId` and no
  `failed`. `no: true` means the owner answered No and the OUTPUT went no further.
  A delivery to it with `failed` could not be asked. `approved: false` without `no`
  and with no delivery to it means no OUTPUT has reached it.
- The Board does not say whether a Box's chat is working. Read the chat and its state
  with `t3 thread show <threadId>`.
