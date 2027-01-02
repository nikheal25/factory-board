---
paths:
  - "apps/server/src/board/**"
  - "apps/server/src/cli/board.ts"
  - "apps/server/src/mcp/toolkits/board/**"
  - "apps/web/src/components/board/**"
  - "packages/client-runtime/src/board/**"
  - "packages/shared/src/board*.ts"
  - "packages/contracts/src/board.ts"
---

# No hardcoded values in Board code

Made wrong on ticket 07: numbers, id prefixes, file names and folder names were typed inline where they were used, some of them in more than one package.

- A value with a meaning is defined **once**, as a named constant, in the module that owns it. Code uses the name.
- This covers: sizes, gaps and counts; id prefixes such as `board-trigger:`; file-name patterns such as `board-trigger-<id>.ts`; folder names; operation names; header and event names; any string two places must agree on.
- A value the server and a client both need lives in `packages/shared/src/board.ts` or `packages/contracts/src/board.ts`, and both import it. Never type the same literal in two packages.
- A value taken from the design says so next to the constant: `// The design's freeOut (docs/factory-board/poc.html).` Do not invent a value the design or T3 Code does not give.
- A limit, a cap, a timeout or a maximum nobody asked for is a new requirement. Do not add one (AGENTS.md, Standards A2).
- Tailwind classes used once for layout are not constants. A class string repeated in several places is.
