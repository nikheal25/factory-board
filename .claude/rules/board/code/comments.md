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

# Comments in Board code

Made wrong on ticket 07: the code was full of inline comments that said what the next line does. The owner called them out and they had to be stripped.

- The default inside a function or a component is **no comment**.
- A comment is allowed only when it gives one of these. Inside a function it is one line. Above a function, a type or a constant that is not exported it is at most 4 lines, as the lint rule allows:
  - a reason the code cannot show;
  - the requirement the code exists for: `// R39: a paused Trigger starts nothing by itself.`;
  - a T3 Code behaviour the code depends on, with the source file.
- Never narrate steps, repeat a name, or describe what a call does. If the code already says it, delete the comment.
- Every exported function, type, component and constant has one doc comment: its purpose and what a caller must keep true. It is at most 4 lines. The lint rule `t3code(no-low-value-comments)` fails a longer one.
- Match the comment density of the upstream T3 Code file next to yours. When your file has more comments than its neighbour, remove comments.
- When code changes, its comment changes or goes in the same edit.
