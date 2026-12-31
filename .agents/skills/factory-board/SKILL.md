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
- A **Human approval** holds the OUTPUT until the owner approves it in T3 Code.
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
shows, including `"skill": null`, `"threadId": null` and `"approved": false`. `skill`
is the name of a skill the Box is driven by, or null. `colour` is null or one of gray,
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
      "skill": null,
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

- `subCanvas.update` `{ id, name?, x?, y?, width?, height?, colour? }`, `subCanvas.remove` `{ id }`
  (its steps stay on the Board as loose steps).
- `box.update` `{ id, x?, y?, subCanvasId?, prompt?, skill?, location?, model? }`, `box.remove` `{ id }`.
- `step.update` `{ id, x?, y?, subCanvasId?, question?, model?, text? }`, `step.remove` `{ id }`.
- `line.remove` `{ id }`.
- `step.run` `{ id, runId }` runs one step: a Box starts, or takes its prompt again in its chat.
- `subCanvas.run` `{ id, runId }` runs each step of the Sub-canvas that no Line points to.
  Give every run a new `runId`.

## Rules the Board applies

- A Box needs `prompt`, `location` and `model` to start. Once it has its chat
  (`threadId`), only its place and its Sub-canvas change.
- `model` is `{ "instanceId": <provider instance>, "model": <model id> }`, the values
  `t3 thread start --provider … --model …` takes. A Box already on the Board shows a
  pair that works. A dev server run from source also has the free replay provider,
  `{ "instanceId": "devReplay", "model": "showcase" }`, for Boxes. A Check needs a real
  model; with `model: null` it uses the server's text generation model.
- A Line from a Check needs `branch`: `"yes"` or `"no"`, one of each. No other Line has
  a `branch`. No Line points to a Start, joins a step to itself, or repeats another.
- When a Box's turn finishes, its OUTPUT goes along every Line that leaves it. Into a
  Box with no chat, the chat starts with its prompt and the OUTPUT. Into a Box with a
  chat, it is a message in that same chat. There is no limit on how often this happens,
  so a Line back makes a loop: put a Check or a Human approval in it.
- A Human approval needs Settings → Labs → Workflows on. The owner answers in T3 Code.

## Placing steps

Coordinates are Board coordinates. Sizes: Box 300 × 176, Check 112 × 112, Human approval
216 × 100, Start 200 × 62. The top 48 of a Sub-canvas hold its name. Put a step inside
the area of the Sub-canvas it is part of, leave about 70 between steps, and place a new
Sub-canvas where `t3 board show` shows free space.

## Reading what happened

`t3 board show` gives each Box's `threadId` and latest `output`, each Check's `last`
answer and reason, each Human approval's `approved`, and `deliveries`: the OUTPUTs still
on their way to a step (`to`), with `failed` saying why one could not be delivered.

- A Check's `last.answer` is `yes`, `no` or `failed`. A reply whose first line is not
  just yes or no is `failed`, and a failed Check sends the OUTPUT nowhere.
- A Human approval is waiting when a delivery to it has a `workflowRunId` and no
  `failed`. `approved: false` with no such delivery means no OUTPUT has reached it.
- The Board does not say whether a Box's chat is working. Read the chat and its state
  with `t3 thread show <threadId>`.
