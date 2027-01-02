---
paths:
  - "apps/server/src/board/BoardTriggers.ts"
  - "apps/server/src/board/BoardTriggers.logic.ts"
---

# Keeping T3 Code in step with the Board

Made wrong on ticket 07: the sync remembered what it had sent and never looked at what T3 Code held, so a task switched off or deleted in Settings stayed that way. It saved a workflow file T3 Code had refused about three times a second. It removed every file whose name began with the Board's prefix, also one a person had saved.

- Compare with what T3 Code holds **now**, not with what was sent last. Read the task or the file, and write only when it differs from what the Trigger asks.
- Read it inside the turn that writes. A turn waits for the one before it, so a state taken before the wait is old.
- A refusal and a failure are not the same. T3 Code refuses an ask for what it says, and would again. A database that could not be written is a failure, and the ask stands.
- A file with the Board's name but without its mark is a person's. It is left as it is, and that is logged once.
- What T3 Code owns stays T3 Code's. Pass it through (the signature of a webhook task) and leave it out of the comparison.
- A refusal is remembered. Ask again only when what is asked, or what T3 Code holds, has changed. Never on a timer and never in a loop.
- When a new ask is refused, what T3 Code still holds for the Trigger is switched off: an old task must not go on starting a Trigger as it was.
- Remove only what the Board wrote: a task with the Board's id prefix, a file that begins with the Board's mark (`boardWroteWorkflowFile`). A name pattern alone is never a reason to delete.
- A failure ends one attempt, not the watching. The next change of a Trigger is still acted on. Log it once, with the Trigger's id.
- A task that ran and started nothing fails with its reason (`BoardTriggerNotStartedError`), so T3 Code shows why. It is never reported as a success.
- The decisions (what is wanted, what is stale, which problems are this file's) are pure functions in `BoardTriggers.logic.ts` with tests. The service reads, writes and logs.
