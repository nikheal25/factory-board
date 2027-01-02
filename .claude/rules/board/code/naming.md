---
paths:
  - "apps/server/src/board/**"
  - "apps/server/src/cli/board.ts"
  - "apps/server/src/mcp/toolkits/board/**"
  - "apps/web/src/components/board/**"
  - "packages/client-runtime/src/board/**"
  - "packages/shared/src/board*.ts"
  - "packages/contracts/src/board.ts"
  - ".agents/skills/factory-board/**"
  - "docs/factory-board/**/*.md"
---

# Names in Board code

Made wrong on ticket 07: the step that starts a Sub-canvas by itself was called a "Hook", and every kind of it shared one box and one list. The owner said it is not a hook and the kinds must not be mixed. All of it was renamed.

- The step is a **Trigger**. It has exactly one of four **types**: `webhook`, `schedule`, `workflow`, `custom`. Each type has its own entry under Add, its own dialog, its own icon and its own line on the step. Never put two types in one list or one form.
- Never call the Board step a "hook" in code, UI copy, comments, commits or docs. The word stays only where it names something else: a git hook, a React hook, `.vite-hooks`, `.claude/hooks`, T3 Code's workflow hooks, the owner's quoted words, and the file name of ticket 07.
- Use the terms of `docs/factory-board/spec.md` section 2 exactly: Board, Sub-canvas, Box, Line, OUTPUT, Check, Human approval, Start, Trigger.
- Before naming a new thing, ask what T3 Code already calls it and what the owner called it in `docs/factory-board/owner-words.md`. Use that word.
- A name the owner rejects is changed everywhere in one change: identifiers, file names, operation names, copy, the skill, the MCP tool text and the docs.
