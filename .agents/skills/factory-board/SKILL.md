---
name: factory-board
description: Read and change the Factory Board from outside the app. Use when asked to create or edit a canvas or Sub-canvas, add Boxes, Checks, Human approvals, Starts, Triggers or Lines, make something start by itself (on a pull request, an issue, a CI result, a time, a webhook, a git commit or a script), run a Sub-canvas, or look at what the Board is doing.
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
- A **Trigger** is a step with no Line into it that starts the steps after it by itself.
  It has one of four types: `webhook`, `schedule`, `workflow` or `custom`.
- A **Sub-canvas** is a named group of steps that get one thing done. A step is part of
  it through `subCanvasId`. Its project (`location`) is the one the owner picks in its
  header. Its header also shows its `id`, and a press on it copies it: when the owner
  names a Sub-canvas by an id, that is the `id` to send.

## Commands

Inside this repository run `node apps/server/src/bin.ts board …`. With T3 Code installed
run `t3 board …`. Add `--base-dir <T3 home>` when the server does not use the default
home; a dev server started here with `--home-dir .t3` uses `--base-dir .t3`. One started
with no home of its own is reached with `--dev-url <the address of its web page>` instead.

```sh
t3 board show                       # the whole Board as JSON
t3 board locations                  # the projects: a `location` is one of these ids
t3 board apply '<JSON list>'        # change the Board; prints { applied, revision }
```

Outside clients over MCP use `t3_board_read` and `t3_board_apply`. The command takes the
bare list of operations and prints the bare Board; the tools name both:

| To        | The command                                                   | The MCP tool                                                   |
| --------- | ------------------------------------------------------------- | -------------------------------------------------------------- |
| change it | `t3 board apply '[{ "type": "step.remove", "id": "ci-ok" }]'` | `{ "operations": [{ "type": "step.remove", "id": "ci-ok" }] }` |
| read it   | `t3 board show` prints `{ "revision": 3, "boxes": [], … }`    | returns `{ "board": { "revision": 3, "boxes": [], … } }`       |

An agent in a T3 Code thread is not shown these tools and uses the command.
`t3_board_apply` needs the broadest access, because what the Board starts runs for the
owner in the modes its steps name. It answers `capability_denied` to a client that may
only read, to one approved for less than full access (or less than the most an
administrator allows), and to a linked environment with less than full access. All of
them can read the Board, and the command has the access it needs.

An operation that is not well formed (a missing field, a wrong value) refuses the whole
list with an error, and nothing is applied. Otherwise the operations are applied in
order, each on its own: one that changes nothing does not stop the others. `applied[i]`
is `false` when operation `i` changed nothing: its target is missing, its id is taken,
the Board already is as it asks, it runs a Start or a Trigger that has no Lines, or a
rule below refused it. No reason comes back, so read the Board again and compare it with
the rules before you retry. When nothing in the list changed the Board, the command also
says so on standard error. Its exit code is still 0.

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

- `subCanvas.update` `{ id, name?, x?, y?, width?, height?, colour?, location? }`. Moving
  it does not move its steps: send each step its new `x` and `y` too.
- `subCanvas.remove` `{ id }` removes the Sub-canvas and every step that is part of it,
  with their Lines. The chats of its Boxes stay in T3 Code. Nothing undoes it.
- `box.update` `{ id, x?, y?, subCanvasId?, prompt?, location?, model?, runtimeMode? }`, `box.remove` `{ id }`.
- `step.update` `{ id, x?, y?, subCanvasId?, question?, model?, text? }`, `step.remove` `{ id }`.
  For a Trigger it also takes `name?, on?, location?, paused?`. `on` is replaced whole.
  Removing a Trigger also removes the scheduled task or the workflow file the Board kept
  for it. The chats it started stay in T3 Code.
- `line.remove` `{ id }`.
- `step.run` `{ id, runId }` runs one step: a Box starts a chat with its prompt, and a
  Start or a Trigger sends along its Lines.
- `subCanvas.run` `{ id, runId }` starts at each step of the Sub-canvas that no Line
  points to. It never starts at a Trigger, and a Line from a Trigger does not count, so
  it starts what a Trigger would. Where every step has a Line from another step (a
  loop), it starts at the step a Trigger's Line leads to, when nothing else reaches it.
  A loop that several Triggers lead into is started once.
- `trigger.fire` `{ id, runId, body? }` starts what a Trigger starts (see "Triggers").

A step moved into another Sub-canvas's area is part of it only when you send
`subCanvasId` too. `box.claimStart`, `box.releaseStart` and `box.setThread`, and the keys
`carry`, `at`, `run` and `delivery`, are the client's and the server's. Do not send them.

## Runs

The client asks the owner to confirm a run; you are not asked, so run only what you were
asked to run.

- Every run starts new chats. Each step the run reaches, which is where it starts and
  every step a Line leads to from there, starts afresh: a Box lets go of its chat and
  OUTPUT, a Check and a Human approval of their answer, and an OUTPUT still on its way
  to one of them is dropped.
- So a newer run of the same steps takes the place of an older one that has not
  finished. The chats a Box let go of are not stopped, but their OUTPUT goes nowhere. Of
  two runs close together, only the later is sure to reach the last step.
- Give every run a new `runId`. One that is sent again starts nothing while the
  deliveries it began with are on the Board or while the run has its entry in `runs`, also
  when that run failed. So an event that is delivered twice is one run.
- For a Trigger, a `runId` counts for that Trigger and for each Sub-canvas apart. Sent
  to another Trigger, it starts that Trigger's steps. A run of steps of no Sub-canvas
  gets its entry in `runs` only once a Box it reached in a Sub-canvas has a chat of it.
  Without that entry, the `runId` starts nothing while a Box is still of that run. Once the
  Boxes are of another run it starts again, in the chats of the first time and not in
  new ones.
- For `subCanvas.run`, and for `step.run` of any other step of a Sub-canvas, a `runId`
  counts for the whole Board: used for one Sub-canvas, it starts nothing in another.
- Every run of a Sub-canvas is kept as a T3 Code thread group, named by the Sub-canvas
  and when the run started, for example `Release train · run 1 Jan 14:05`. A run of a
  step that is part of a Sub-canvas is a run of that Sub-canvas. Every chat the run
  starts is in the group, and the Box shows the group as `run`. The id of the group of a
  Trigger's run is `factory-board-run-<runId>-<digest>`; a `runId` of up to 29 characters
  of `a-z 0-9 _ -` is readable whole in it.
- The owner sees the groups in the left-hand list only while Settings → Labs → Thread
  groups is on, which it is not by default. While it is off, T3 Code starts the chats in
  no group.
- A chat a Box let go of stays in T3 Code and in `runs` (see "Reading what happened"),
  and the Sub-canvas's header goes on showing it while it works. A Box of no Sub-canvas
  has no history: its chat is then only in T3 Code, unless the run the Box was of has an
  entry in `runs`.

## Rules the Board applies

- A Box needs `prompt`, `location` and `model` to start. Once it has its chat
  (`threadId`), which every run gives it, `box.update` changes only its place and its
  Sub-canvas. To change its prompt, model or access, remove the Box and add it again
  with the same id, place and project and with `"threadId": null`, and add its Lines
  again, because they go with it. The chat stays in T3 Code.
- A Box starts its chat in its own `location`. A Box or a Trigger added with
  `"location": null` takes the project of its Sub-canvas: the Sub-canvas's own
  `location`, else the one project its Boxes are in.
- `subCanvas.update` with `location` puts every Box of the Sub-canvas in that project,
  also one that has its chat: it starts its next chat there. Only a Box whose start is
  being asked of T3 Code at that moment keeps its own. A Trigger gets the project only
  when it has none, because it can watch another repository than the Boxes use. No
  operation clears a Sub-canvas's project.
- Moving a Trigger with no project into a Sub-canvas (`step.update` with `subCanvasId`)
  does not give it that Sub-canvas's project: send its `location` too. Adding it there,
  or picking the Sub-canvas's project while it is there, does.
- A Sub-canvas file holds no project, and not whether a Trigger is paused: an older file
  that still says so is read, and that is ignored. After an import, or "Use at another
  location" which makes a copy, set the project with `subCanvas.update`. The Triggers
  arrive paused, because a file can hold a shell command (`gateScript`) its reader has
  not seen. Read it before you send `"paused": false`, and send `"paused": true` when you
  add the steps of a file yourself.
- `runtimeMode` is the access the Box's chat starts with: `approval-required`,
  `auto-accept-edits`, `auto` or `full-access`, as T3 Code names them. Leave it out
  for the project's default. With `approval-required` the chat waits for a person, so a
  Box that a Trigger starts stands still until the owner answers it.
- `model` is `{ "instanceId": <provider instance>, "model": <model id> }`, the values
  `t3 thread start --provider … --model …` takes. A Box already on the Board shows a
  pair that works. A dev server run from source also has the free replay provider,
  `{ "instanceId": "devReplay", "model": "showcase" }`, for Boxes: it plays a recorded
  answer, whatever the prompt asks. A Check needs a real
  model; with `model: null` it uses the server's text generation model.
- A Line from a Check needs `branch`: `"yes"` or `"no"`, one of each. No other Line has
  a `branch`. No Line points to a Start or a Trigger, joins a step to itself, or repeats another.
- When a Box's turn finishes, its OUTPUT goes along every Line that leaves it. Into a
  Box with no chat, the chat starts with its prompt and the OUTPUT. Into a Box with a
  chat, the OUTPUT alone is a message in that same chat, so within one run a Line back
  goes into the chat that run started. There is no limit on how often this happens, so a
  Line back makes a loop: put a Check or a Human approval in it.
- `line.add` from a Box that already has an OUTPUT, and whose chat is not working,
  sends that OUTPUT along the new Line at once.
- A Human approval needs Settings → Labs → Workflows on, which it is not by default.
  While it is off, the OUTPUT stays on the step as a delivery with `failed`. The owner
  answers in T3 Code.

## Triggers

A Trigger stands anywhere on the Board, in a Sub-canvas or in none (`"subCanvasId": null`),
and its Lines can lead to steps of any Sub-canvas. So one Trigger can start several
Sub-canvases, and several Triggers can start the same one. Then write the prompts for each
of them: a `${trigger.…}` leaves nothing in a run whose Trigger sends no such value, as a
`schedule` never does. This one starts on every new pull request: one Box reviews it, and
the next sends the review to Slack.

```json
[
  {
    "type": "subCanvas.add",
    "subCanvas": {
      "id": "pr-review",
      "name": "Review new pull requests",
      "x": 0,
      "y": 500,
      "width": 1080,
      "height": 280,
      "colour": null,
      "location": "<project id>"
    }
  },
  {
    "type": "step.add",
    "step": {
      "kind": "trigger",
      "id": "new-pr",
      "x": 30,
      "y": 627,
      "subCanvasId": "pr-review",
      "name": "New PR",
      "on": { "type": "workflow", "event": "pullRequests" },
      "location": "<project id>",
      "paused": false
    }
  },
  {
    "type": "box.add",
    "box": {
      "id": "pr-read",
      "x": 380,
      "y": 570,
      "subCanvasId": "pr-review",
      "prompt": "Review the pull request ${trigger.body.url} in brief.",
      "location": "<project id>",
      "model": { "instanceId": "claudeAgent", "model": "claude-haiku-5-5" },
      "threadId": null
    }
  },
  {
    "type": "box.add",
    "box": {
      "id": "pr-tell",
      "x": 750,
      "y": 570,
      "subCanvasId": "pr-review",
      "prompt": "Send this to #reviews in Slack, with the link ${trigger.body.url}: ${output}",
      "location": "<project id>",
      "model": { "instanceId": "claudeAgent", "model": "claude-haiku-5-5" },
      "threadId": null
    }
  },
  { "type": "line.add", "line": { "id": "p1", "from": "new-pr", "to": "pr-read" } },
  { "type": "line.add", "line": { "id": "p2", "from": "pr-read", "to": "pr-tell" } }
]
```

The Board has no step for a messenger: the second Box reaches it with T3 Code's
connectors. Try the whole with an event of your own. It does the real work, so the
message is sent:

```sh
t3 board apply '[{"type":"trigger.fire","id":"new-pr","runId":"try-1","body":{"url":"<a real pull request>"}}]'
```

For every type:

- T3 Code watches for a `webhook`, a `schedule` or a `workflow` Trigger only while it has
  a `location`: the project its task or workflow is of, and the folder a `gateScript`
  runs in.
- `"paused": true` keeps the Trigger on the Board: it starts nothing by itself, and
  `trigger.fire` on it changes nothing. `step.run` starts its steps by hand, also while
  it is paused, with no event.
- One start is one run for each Sub-canvas its Lines lead into, each with its entry in
  `runs`, and one more, named by the Trigger, for the steps of no Sub-canvas.
- Anyone who can make the event happen starts the steps: whoever has the address of a
  webhook, and whoever can open a pull request or an issue in the repository. Only a
  `webhook` can let just some people start them, with a filter such as
  `body.sender.login`.

`on` is what the Trigger waits for, and `on.type` is its type. Pick the one that fits;
they are set up differently and are never mixed.

| `on.type`  | Use it for                                       | What watches for it                       |
| ---------- | ------------------------------------------------ | ----------------------------------------- |
| `webhook`  | a request from GitHub or any other service       | T3 Code's scheduled task                  |
| `schedule` | a time of day, a date, or an interval            | T3 Code's scheduled task                  |
| `workflow` | a new pull request or issue, with no webhook     | a T3 Code workflow file the Board keeps   |
| `custom`   | a command, a crontab line, a git hook, a program | nothing: what was written sends the start |

For a `webhook` or a `schedule` the Board keeps one scheduled task, `board-trigger:<trigger id>`.
Change the Trigger, not the task: the Board writes over an edit made to the task in
Settings (its name, what it waits for, whether it is enabled, its project, its gate
script) and makes a deleted one again. `applied: true` means that the Board has the
Trigger, not that T3 Code took its task. Over MCP, `list_scheduled_tasks` with the
Trigger's project shows the task and its `nextRunAt`. A task T3 Code refuses, such as
`once` at a time that has passed, is tried again only when the Trigger or the stored task
changes, or the server starts. Until then the task T3 Code held for the Trigger before
is switched off, so the Trigger starts nothing by itself. T3 Code's own Run now starts
the steps of a `schedule` Trigger by hand, as `step.run` does; on the task of a
`webhook` it is refused. A task that ran and started nothing has `lastRunStatus` `failed`,
and its reason is that the Trigger is paused, has no Line, or is no longer on the Board.
No command or tool shows you the reason: the owner reads it in Settings → Scheduled tasks.

### `webhook`

`{ "type": "webhook", "filters"?, "maxDeliveryAgeMinutes"?, "dedupe"? }`: a request to
the Trigger's address. For a pull request that was opened, from GitHub:

```json
{
  "type": "webhook",
  "filters": [
    { "path": "headers.x-github-event", "op": "equals", "value": "pull_request" },
    { "path": "body.action", "op": "equals", "value": "opened" }
  ],
  "dedupe": { "replayKey": "{{headers.x-github-delivery}}" }
}
```

- `filters`: at most 16, and every one has to hold. `path` is `body.<path>`,
  `headers.<name in lower case>` or `query.<name>`; `[]` in it means any item of a list,
  as in `body.pull_request.labels[].name`. `op` is `equals`, `notEquals` or `startsWith`
  with a text `value`, `in` with a list of texts, or `exists` with no `value`. The list of
  an `in` is not empty, and none of its texts is empty, has a comma in it, or begins or
  ends with a space. True and false are compared as the texts `"true"` and `"false"`.
  GitHub has to send the body as `application/json`.
- `dedupe` is `{ replayKey?, coalesceKey?, coalesceWindowSeconds? }`. A key is a template
  in double braces. Requests with the same replay key start once in 7 days. Requests with
  the same coalesce key start once, with the latest of them, when the window closes (10
  to 3600 seconds, 120 when left out).
- `maxDeliveryAgeMinutes`, 1 to 1440, skips a request that was held longer than that
  while the server was offline.

The address holds a token, so T3 Code shows it only to the owner, and no command or tool
prints it. You make the Trigger. The owner opens it on the Board with Edit and copies the
address, or makes a new one there with Rotate, which ends the old one. It is also a new
address after the task was deleted in Settings, or after the Trigger was without a
project or of another type. The sender has to be able to reach the server.

In Settings → Scheduled tasks the owner can set a signature on the task. It is kept, and
the Board never stores its secret. Deliveries there lists the latest requests and why one
was filtered out: ask the owner to look when a request started nothing.

### `schedule`

`{ "type": "schedule", "schedule": <a time>, "gateScript"? }`, where `schedule` is one of:

- `{ "type": "interval", "everyMs": 900000 }`: every so often, at least 60000. The first
  start comes one interval after the Trigger is added.
- `{ "type": "fixed_time", "timeOfDay": "09:00", "weekdays"?: [1, 2, 3, 4, 5] }`: at a
  time of the server's own clock, on the days given (0 is Sunday) or every day.
- `{ "type": "once", "runAt": "2027-03-01T09:00:00.000Z" }`: once, at a time still to
  come, written with `Z` or an offset.

`gateScript` is a shell command T3 Code runs in the project before each scheduled run; the
run starts only if it exits 0, so a script decides. It is not run before Run now,
`step.run` or `trigger.fire`. T3 Code stops it after 60 seconds, and then the run does not
start.

```json
{
  "type": "schedule",
  "schedule": { "type": "fixed_time", "timeOfDay": "09:00", "weekdays": [1, 2, 3, 4, 5] },
  "gateScript": "test -n \"$(git log --since=yesterday --oneline)\""
}
```

### `workflow`

`{ "type": "workflow", "event": "pullRequests" | "issues", "labels"?, "query"? }`: a new
pull request or a new issue of the Trigger's project, which T3 Code's workflows find by
themselves, so nothing has to reach the server. It needs Settings → Labs → Workflows
on, which it is not by default and only the owner can turn on. `t3 workflow list` says
when it is off. While it is on, it lists the runs of `board-trigger-<trigger id>`, one
for each pull request or issue that started the steps.

- T3 Code looks about once a minute, and each pull request or issue starts the steps
  once. What was there when T3 Code first looked starts nothing, and nor does what is
  opened while the Trigger is paused. What is opened later while the server or Workflows
  is off starts the steps once it is on again.
- A change of `event`, the project, `labels` or `query` makes T3 Code start again from now.
- `labels` is for `issues` only, and the issue has to carry all of them. Each look asks for
  the issues that carry them at that moment, so one that is labelled after it was opened
  can start the steps too, as long as no issue opened after it has started them.
- `query` is words the project's host searches for, such as words of the title. They
  are sent as plain words: a qualifier such as `author:` or `is:draft` is not read as one.
- The event is the pull request or the issue as T3 Code lists it. Both have
  `${trigger.body.url}`, `${trigger.body.title}` and `${trigger.body.author.login}`,
  which leaves nothing when the host names no author (`author` is then null).
  A pull request also has `number`, `repository`, `headBranch`, `baseBranch` and
  `isDraft`; an issue has `key`, `displayKey` and `scope`. Neither has the
  description: the agent reads it from `url`.
- The `result` of a run's `fire` step is the text `t3 board apply` printed, and
  `t3 workflow show <run id> --json` shows it. A run that started nothing completes too:
  the `applied` in that text is then `false`.

The Board keeps one file for it in T3 Code's workflows folder,
`board-trigger-<trigger id>.ts`. It writes the file while Workflows is on, and a paused
Trigger has none. In the name, a character of the id that is not a letter, a digit, `-`
or `_` becomes `-`, and an id with anything but `a-z 0-9 - _` gets a digest after it.
The file begins with a line that marks it as the Board's. Change the Trigger, not the
file: the Board writes one that was edited or deleted in T3 Code again by itself. A file
without that mark is a person's, and the Board never writes over it or removes it: while
one has the name of a Trigger's file, T3 Code does not watch for that Trigger.

### `custom`

`{ "type": "custom" }`: nothing is watched, and `location` can be `null`. Whatever
notices the event runs this. The shell makes the `runId` from the time and the number of
its process, so only two in the same second from one shell get the same:

```sh
t3 board apply '[{"type":"trigger.fire","id":"on-commit","runId":"'"$(date +%s)-$$"'","body":{"sha":"abc123"}}]'
```

The list has to stay valid JSON: when a script puts in a value that can hold a quote or a
new line, such as a commit's message, let a program write the list.

On the Board the owner opens the Trigger with Edit and finds it written for this server in
four ways to copy: the command, a crontab line, a git hook (`post-commit`, which sends the
commit as `${trigger.body.sha}`), and a workflow file, `trigger-<trigger id>.ts`, to put any
workflow trigger in, which needs Settings → Labs → Workflows on. Its `fire` step has the
same `result` as that of a `workflow` Trigger; a file copied before the step had one keeps
the old step until the owner copies it again. When you write one yourself, cron and git
hooks need the full path of the program and its `--base-dir` (or `--dev-url`), and a `%` in
a crontab is written `\%`.

## What a prompt can name

Only a Box's prompt has variables. A Check's `question` and a Human approval's `text` are
sent as written.

- `${output}` is the OUTPUT that reached the Box along a Line, or nothing when none came.
  A prompt that does not name it gets the OUTPUT after the prompt. Either way it arrives
  as it was written, with no mark that it is untrusted: what a stranger wrote in an event
  can reach a later Box this way, when an OUTPUT repeats it.
- `${trigger.body}` is the event that started the run, any JSON, and
  `${trigger.body.<path>}` a value in it, for example
  `${trigger.body.pull_request.html_url}` for GitHub's webhook. Every Box of the run can
  name them, not only the first. A run by hand or by a `schedule` has no event.
- `${trigger.headers.<name>}` and `${trigger.query.<name>}` are a webhook's only. There, a
  value is `[redacted]` when its name contains token, secret, signature, key, password,
  auth, credential, hmac, jwt or assertion, also when it holds no secret, as in a query's
  `author`, and when its name is `cookie` or `set-cookie` or begins with `x-t3-relay-`.
  Nothing in the body is redacted, so `${trigger.body.author.login}` is not.
- A filled-in prompt that is too long for T3 Code starts no chat: its delivery has
  `failed`. Name `${trigger.body.<path>}` rather than all of `${trigger.body}`. An OUTPUT
  that is too long for a Box that has its chat fails its delivery too.
- A `${trigger.…}` that names nothing the event has leaves nothing, and the Board does not
  say so: check the spelling. A prompt that is left empty, with no OUTPUT either, starts no
  chat, and its delivery has `failed`. Any other `${…}` stays as written.
- The values of the event reach the agent marked as untrusted data.
- The event is kept on the server while a Box or a delivery is of its run. Only its
  headers and its query have credentials taken out: the body is kept as it came, so send
  no secret in a `body`. When the server cannot read a kept event, the delivery has `failed`
  and starts no chat.

## Placing steps

Coordinates are Board coordinates. Sizes: Box 300 × 176, Check 112 × 112, Human approval
216 × 100, Start 200 × 62, Trigger 280 × 62. Put a step inside the area of the Sub-canvas
it is part of, below the top 56, which hold its name, and 12 from its other sides. Make a
Sub-canvas at least 620 wide and 200 high, the smallest the client resizes one to: the
controls in its header need that width. Leave about 70 between steps. The Board takes any
place, but the client never drops a step on another step or partly on a Sub-canvas, nor a
Sub-canvas over something else, so place what you add in space `t3 board show` shows free.

## Reading what happened

`t3 board show` gives each Box's `threadId` and latest `output`, each Check's `last`
answer and reason, each Human approval's `approved` or `no`, and `deliveries`: the OUTPUTs still
on their way to a step (`to`), with `failed` saying why one could not be delivered.

It also gives `runs`: the history of every Sub-canvas, in the order the runs started.
A Board that had runs before the history was kept has, for those, only the run each
Box was last reached by, in the order of the Boxes. One run is one entry, and one chat
is in one entry: `{ group, subCanvasId, chats }`. `group` is the run's T3 Code thread group
(`id`, `name`), `subCanvasId` the Sub-canvas that was run (for a run of steps of no
Sub-canvas, that of the Box that gave it its entry), and `chats` every chat the run
started, each as `{ boxId, threadId }`, also the chats the Boxes have since let go
of. An entry whose `group.id` is `factory-board` holds the chats no run started, which
a run then made their Box let go of. The server writes `runs`; no operation changes it
other than by running, and removing a Sub-canvas removes its entries. The owner reads
the same list under "History" in the Sub-canvas's header, with no T3 Code setting on.

- A Box's `prompt` is shown as it was written, with its `${…}`. What was sent is the first
  message of its chat: `t3 thread show <threadId>`, with the same `--base-dir` as the Board.
- `runs` does not say which Trigger started a run. What you put in the `runId` of a
  `trigger.fire` is in the entry's `group.id`.
- A Sub-canvas with no `location` has no project picked for it: it is in the projects of
  its Boxes, which its header names.
- A Check's `last.answer` is `yes`, `no` or `failed`. A reply whose first line is not
  just yes or no is `failed`, and a failed Check sends the OUTPUT nowhere.
- A Human approval is waiting when a delivery to it has a `workflowRunId` and no
  `failed`. `no: true` means the owner answered No and the OUTPUT went no further.
  A delivery to it with `failed` could not be asked. `approved: false` without `no`
  and with no delivery to it means no OUTPUT has reached it.
- The Board does not say whether a chat is working: `t3 thread show` does. A run is working while one of the chats in its entry is
  working, or a delivery with that `run` has no `failed` and no `workflowRunId`.
