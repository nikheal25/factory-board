---
paths:
  - ".agents/skills/factory-board/**"
  - "apps/server/src/cli/board.ts"
  - "apps/server/src/mcp/toolkits/board/**"
  - "packages/contracts/src/board.ts"
  - "packages/shared/src/board.ts"
---

# Agents edit the Board through operations

Made wrong on ticket 07: the skill told agents to write a search qualifier (`author:name`) into a workflow Trigger's query, which T3 Code never reads as one. The guidance was written from a guess, not from T3 Code's source.

- Every change the owner can make in the UI is a Board operation that `t3 board apply` and the `t3_board_apply` MCP tool accept (R25). A change only the UI can make is not finished.
- `.agents/skills/factory-board/SKILL.md` and the MCP tool descriptions are kept true in the same change as the code. An agent given only the skill must be able to do the whole thing.
- **Check every fact about T3 Code or GitHub in the source before writing it down.** Name the file you read. Facts already checked:
  - A workflow Trigger's `query` is plain words. T3 Code quotes it before the host searches, so a qualifier is not read as one and the query does not limit who can start the steps. `labels` are for issues only.
  - A Box that has its chat keeps its prompt: `box.update` then changes only its place and its Sub-canvas. To change the prompt, remove the Box and add it again with the same id, place, project, model and Lines.
  - An operation that is refused returns `false` in `applied` and gives no reason. Read the Board again before retrying.
  - `subCanvas.run` starts at each step that no Line points to, and a Line from a Trigger does not count. Where every step has a Line from another step (a loop), it starts at the step a Trigger's Line leads to, when nothing else reaches it, and once for a loop several Triggers lead into (`startsOfRun` in `packages/shared/src/board.ts`). The skill once said the opposite.
  - A Sub-canvas file holds no `paused`, and the key of an older file is read and ignored. Triggers from a file, or from "Use at another location", arrive paused, because a file can hold a shell command (`gateScript`) its reader has not seen (`importSubCanvasOperations` in `packages/shared/src/board.ts`).
  - A pull request or an issue that is opened while a `workflow` Trigger is paused starts nothing later: its file is gone, and T3 Code forgets when it last looked. One that is opened while the server or Workflows is off starts the steps when it is on again (`fireOpened` and `triggersKeep` in `apps/server/src/workflows/`).
- A sentence of the skill that says what the reducer does has a test in `packages/shared/src/board.test.ts` that would fail if the sentence were false.
- Before changing a tool description, a schema or the skill, read `evals/README.md` and run the evals that cover it. When none covers the Board, say so in the pull request.
- Say the limits plainly where the owner sets a thing up. A Trigger anyone can start on a public repository says so in its dialog.
