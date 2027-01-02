---
paths:
  - "apps/server/src/board/**/*.test.ts"
  - "apps/web/src/components/board/**/*.test.ts"
  - "packages/client-runtime/src/board/**/*.test.ts"
  - "packages/shared/src/board.test.ts"
  - "apps/server/src/cli/board.test.ts"
  - "apps/server/src/mcp/toolkits/board/**/*.test.ts"
---

# Board tests must be useful

Made wrong on ticket 07: tests that only proved a fake was called, and almost no tests for what must be refused. The owner ordered the mock tests removed and negative and edge-case tests added.

- **No mock tests.** A test never replaces its subject with a fake and then asserts the fake was called. Assert on results: the Board that comes out, the task that exists, the file on disk, the text that is returned.
- Use the real service with a temporary directory where upstream T3 Code tests do. A test double is allowed only at a true outside boundary, in the form an upstream test of the same kind uses.
- Every test proves one rule of Board behaviour and is named after its requirement: `it("R39: a paused Trigger starts nothing by itself")`.
- A test that cannot fail when the rule breaks is deleted. So is one that restates the implementation or repeats another test.
- For every rule write the **negative** test too: the operation that must be refused changes nothing, and the test asserts both the refusal and the unchanged Board.
- For every function write the **edge cases**: empty, missing, duplicate, paused, unknown id, the same id twice, the largest and smallest shape, and hostile text (quotes, backticks, `${`, newlines, `../`) wherever text becomes a file, a command or a prompt.
- An id the Board makes (a run's thread group, a delivery, a workflow file's name, a task's id) is taken from the function that makes it (`boardTriggerRuns`, `boardTriggerWorkflowFile`, `boardTriggerTaskId`) or from the Board that comes out. It is never typed as a literal: 18 tests failed when an id's shape changed although the behaviour they proved had not.
- No sleeps, no polling, no timers. Follow `docs/internals/15_testing.md`.
- Never skip, weaken or delete an upstream test to get to green. A test that exposes a bug stays out of the commit until the bug is fixed; report the bug.
