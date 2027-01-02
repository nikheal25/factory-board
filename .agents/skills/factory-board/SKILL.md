---
name: factory-board
description: Read and change the Factory Board from outside the app. Use when asked to create or edit a canvas or Sub-canvas, add Boxes, Checks, Human approvals, Starts, Hooks or Lines, make something start by itself (on a pull request, a CI result, a time, a webhook or a script), run a Sub-canvas, or look at what the Board is doing.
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
- A **Hook** is a step with no Line into it that starts the steps after it by itself:
  at a time, when a webhook is called, or when a program someone wrote says so.
- A **Sub-canvas** is a named group of steps that get one thing done. A step is part of
  it through `subCanvasId`. Its project (`location`) is the one the owner picks in its
  header. A Sub-canvas stored before a project was picked for it has no `location`: it
  is in the projects of its Boxes. It has a history of its runs (`runs`).

## Commands

Inside this repository run `node apps/server/src/bin.ts board …`. With T3 Code installed
run `t3 board …`. Add `--base-dir <T3 home>` when the server does not use the default
home; a dev server started here with `--home-dir .t3` uses `--base-dir .t3`.

```sh
t3 board show                 # the whole Board as JSON
t3 board locations            # the projects: a `location` is one of these ids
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
      "colour": "blue",
      "location": "<project id>"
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

- `subCanvas.update` `{ id, name?, x?, y?, width?, height?, colour?, location? }`.
  `location` is the project of the Sub-canvas, which the owner picks in the dropdown in
  its header. Setting it puts every Box of the Sub-canvas in that project too, also a
  Box that has its chat: it starts its next chat there. Only a Box whose start is being
  asked of T3 Code at that moment keeps its own. There is no operation that clears it.
- `subCanvas.remove` `{ id }` removes the Sub-canvas and every step that is part of it,
  with their Lines. The chats of its Boxes stay in T3 Code. Nothing undoes it.
- `box.update` `{ id, x?, y?, subCanvasId?, prompt?, location?, model?, runtimeMode? }`, `box.remove` `{ id }`.
- `step.update` `{ id, x?, y?, subCanvasId?, question?, model?, text? }`, `step.remove` `{ id }`.
  For a Hook it also takes `name?, trigger?, gateScript?, location?, paused?` (see "Hooks").
- `line.remove` `{ id }`.
- `step.run` `{ id, runId }` runs one step: a Box starts a chat with its prompt, and a
  Start or a Hook sends along its Lines.
- `subCanvas.run` `{ id, runId }` runs each step of the Sub-canvas that no Line points to.
  It never starts at a Hook, and a step only a Hook leads to is not where it starts.
- `hook.fire` `{ id, runId, body? }` starts what a Hook starts (see "Hooks").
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
- A chat a Box lets go of stays in T3 Code, in the group it was started in, and it
  stays on the Board in `runs` (see "Reading what happened"). It goes on working, and
  the Sub-canvas's header goes on showing it as working. Its OUTPUT goes nowhere: only
  the chat a Box has now sends its OUTPUT along the Lines, so an earlier run stops at
  the Boxes a later run took over. A Box that is part of no Sub-canvas has no history:
  the chat it lets go of is then only in T3 Code, unless the run the Box was of has an
  entry in `runs`.

## Rules the Board applies

- A Box needs `prompt`, `location` and `model` to start. While it has its chat
  (`threadId`), `box.update` changes only its place and its Sub-canvas.
- A Box starts its chat in its own `location`. `box.add` with `"location": null` takes
  the project of its Sub-canvas: the Sub-canvas's own `location`, else the one project
  its Boxes are in. The header of a Sub-canvas names the Sub-canvas's own project and
  the projects its Boxes are in. When they are not all the same one, set it with
  `subCanvas.update`, which puts every Box there.
- `subCanvas.add` takes `location` or leaves it out. A Sub-canvas file has no project:
  after an import, or "Use at another location" which makes a copy, set it with
  `subCanvas.update`.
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
  a `branch`. No Line points to a Start or a Hook, joins a step to itself, or repeats another.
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

## Hooks

A Hook starts the steps its Lines lead to, by itself. It stands anywhere on the Board:
in a Sub-canvas or in none. A Line from it can lead to a step of any Sub-canvas, so one
Hook can start several Sub-canvases, and several Hooks can start the same one. What
starts a Sub-canvas is every Hook with a Line into one of its steps.

```json
[
  {
    "type": "step.add",
    "step": {
      "kind": "hook",
      "id": "new-pr",
      "x": 30,
      "y": 500,
      "subCanvasId": null,
      "name": "New PR",
      "trigger": {
        "type": "webhook",
        "filters": [
          { "path": "headers.x-github-event", "op": "equals", "value": "pull_request" },
          { "path": "body.action", "op": "equals", "value": "opened" }
        ]
      },
      "location": "<project id>",
      "paused": false
    }
  },
  { "type": "line.add", "line": { "id": "l5", "from": "new-pr", "to": "ci-build" } }
]
```

`trigger` is what the Hook waits for:

- `{ "type": "webhook", "filters"?, "maxDeliveryAgeMinutes"?, "dedupe"? }`: a request to
  the Hook's address. A filter is `{ path, op, value }` with `op` `equals`, `notEquals`
  or `startsWith` and a text `value`, `{ path, op: "in", value: [texts] }`, or
  `{ path, op: "exists" }`. `path` is `body.<path>`, `headers.<name in lower case>` or
  `query.<name>`. Every filter has to hold. True and false are compared as the texts
  `"true"` and `"false"`. GitHub names the event in `headers.x-github-event` and sends
  the rest in the body, which it has to send as `application/json`.
- `{ "type": "interval", "everyMs": 900000 }`: every so often. The first start comes
  one interval after the Hook is added.
- `{ "type": "fixed_time", "timeOfDay": "09:00", "weekdays"?: [1, 2, 3, 4, 5] }`: at a
  time of day, on the days given (0 is Sunday) or every day.
- `{ "type": "once", "runAt": "2027-03-01T09:00:00.000Z" }`: once, at a time still to come.
- `{ "type": "command" }`: nothing is watched. A program someone wrote sends `hook.fire`.
  Its `location` can be `null`.

T3 Code watches for every trigger but `command` with a scheduled task of its own, whose
id is `board-hook:<hook id>`. It does so only while the Hook has a `location`: the
project the task is of, and the folder a `gateScript` runs in. The Board keeps that
task as the Hook says, so change the Hook, not the task.

The address of a webhook Hook holds a token, which is all T3 Code checks: a Hook has no
signature check. T3 Code shows the address only to the owner, so you make the Hook and
he copies its address: on the Board he opens the Hook with Edit, and the address is in
the form with a Copy button. No command or tool prints it. Anyone who can make the
event happen starts the steps: for a public repository, add a filter such as
`body.sender.login` to let only some people start them.

`gateScript` is a shell command T3 Code runs in the project before each timed run
(`interval`, `fixed_time`, `once`). The run starts only when it exits with 0. With
`step.update`, `"gateScript": null` removes it. `"paused": true` keeps the Hook on the
Board and starts nothing by itself.

For a `command` Hook, whatever notices the event runs this, with a new `runId` each time:

```sh
t3 board apply '[{"type":"hook.fire","id":"new-pr","runId":"'"$(uuidgen)"'","body":{"pr":12}}]'
```

The client shows this command for a Hook, written for the server it is on, under
Add → Hook → Bash, and as a crontab line and as a T3 Code workflow file (a new pull
request, a new issue, or anything else a workflow can watch) under the other entries
of "Written by you". `trigger.code` (`bash`, `cron`, `pullRequests`, `issues` or
`workflow`) only says which of them the client shows for the Hook, and a Hook with no
`code` is shown the Bash command; for `pullRequests` and `issues`, `location` is the
project whose repository the file watches.

- `hook.fire` on a paused Hook changes nothing. `step.run` on a Hook starts its steps
  by hand, also while it is paused.
- One start of a Hook is one run for each Sub-canvas its Lines lead into, each kept in
  that Sub-canvas's `runs` as any run is, and one more run for the steps of no
  Sub-canvas it starts. The same `runId` sent again while that run's first deliveries
  are still on the Board starts nothing.
- `body` is the event: any JSON. A Box's prompt names a value of the event that started
  its run as `${hook.body.<path>}`, for example `${hook.body.pull_request.html_url}`.
  For a webhook it also names `${hook.headers.<name>}`, `${hook.query.<name>}` and
  `${hook.body}` for the whole body. A value the event does not have leaves nothing,
  and a timed run (`interval`, `fixed_time`, `once`) has no event.
  The values reach the agent marked as untrusted data.
- A Box's prompt names the OUTPUT that reached it along a Line as `${output}`. A prompt
  that does not name it gets the OUTPUT after the prompt, as before. There are no other
  variables: any other `${…}` stays as written.

## Placing steps

Coordinates are Board coordinates. Sizes: Box 300 × 176, Check 112 × 112, Human approval
216 × 100, Start and Hook 200 × 62. The top 48 of a Sub-canvas hold its name. Put a step inside
the area of the Sub-canvas it is part of, leave about 70 between steps, and place a new
Sub-canvas where `t3 board show` shows free space.

## Reading what happened

`t3 board show` gives each Box's `threadId` and latest `output`, each Check's `last`
answer and reason, each Human approval's `approved` or `no`, and `deliveries`: the OUTPUTs still
on their way to a step (`to`), with `failed` saying why one could not be delivered.

It also gives `runs`: the history of every Sub-canvas, in the order the runs started.
A Board that had runs before the history was kept has, for those, only the run each
Box was last reached by, in the order of the Boxes. One run is one entry, and one chat
is in one entry: `{ group, subCanvasId, chats }`. `group` is the run's T3 Code thread group
(`id`, `name`), `subCanvasId` the Sub-canvas that was run, and `chats` every chat the
run started, each as `{ boxId, threadId }`, also the chats the Boxes have since let go
of. An entry whose `group.id` is `factory-board` holds the chats no run started, which
a run then made their Box let go of. The server writes `runs`; no operation changes it
other than by running, and removing a Sub-canvas removes its entries. The owner reads
the same list under "History" in the Sub-canvas's header, with no T3 Code setting on.

- A Check's `last.answer` is `yes`, `no` or `failed`. A reply whose first line is not
  just yes or no is `failed`, and a failed Check sends the OUTPUT nowhere.
- A Human approval is waiting when a delivery to it has a `workflowRunId` and no
  `failed`. `no: true` means the owner answered No and the OUTPUT went no further.
  A delivery to it with `failed` could not be asked. `approved: false` without `no`
  and with no delivery to it means no OUTPUT has reached it.
- The Board does not say whether a chat is working. Read a chat and its state with
  `t3 thread show <threadId>`. A run is working while one of the chats in its entry is
  working, or a delivery with that `run` has no `failed` and no `workflowRunId`.
