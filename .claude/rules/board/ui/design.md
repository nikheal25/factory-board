---
paths:
  - "apps/web/src/components/board/**"
  - "packages/client-runtime/src/board/**"
---

# The Board follows the design

Made wrong on ticket 07: a step added outside a Sub-canvas was put by a rule of the agent's own (a cascade), so new Triggers landed on top of each other and partly on a Sub-canvas. The design already had the rule.

- `docs/factory-board/poc.html` is the design (R24). Before deciding how something looks, where it goes or how it is operated, read what the design does and do that. Decide nothing yourself.
- Placing is the design's: `freeIn` inside a Sub-canvas, `freeOut` outside one. A new step never lands on another step or partly on a Sub-canvas.
- The sizes, gaps and steps of the design are named constants that cite the design (`.claude/rules/board/code/constants.md`).
- A ticket outranks the design: what a ticket forbids stays out even when the design shows it. T3 Code's real components win over a mock-up wherever the two differ.
- When the design, the ticket and T3 Code together do not settle it, stop and ask the owner one plain question with one example (AGENTS.md, Standards A3).
