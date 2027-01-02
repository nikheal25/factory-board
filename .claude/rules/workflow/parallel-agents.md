# Fan out, and review every component

Made wrong on ticket 07: one agent worked through everything in a row and reviewed its own work, and the reviews missed what the owner saw at a glance.

- Do independent work in parallel. Give each subagent files of its own, so no two edit the same file, and tell it which files those are.
- A subagent never starts a dev server, never stops a process, never runs a git command that changes anything, and never touches `.t3` or `~/.t3`.
- Say in each brief that `.claude/rules/workflow/shell-and-files.md` holds for the subagent too: files are read, searched and changed with the file tools, never with `grep`, `sed`, `cat` or inline scripts in the shell. On ticket 07 subagents that were not told used them.
- Say in each brief that the owner's dev server reloads on every save, so an agent that edits code saves only edits that compile (`.claude/rules/workflow/owner-checkout.md`). On ticket 07 one agent made three saves that did not.
- A test agent reports a bug it finds and leaves the test for it out. Check each reported bug against the source, fix the real ones, and add the test that was held back in the same change.
- After fixing end to end, the work is reviewed by Opus subagents that only read. Split the review so that every component has a reviewer, from the smallest detail on screen (a button, an icon, a label, spacing, focus) to the biggest function, and give them the screenshots of the real client.
- A reviewer compares with the upstream T3 Code component or service that does the nearest thing, and names it in each finding.
- Check every finding against the source before acting on it. Fix the real ones. Say which were dismissed and why.
- When an agent gets something wrong that a rule would have prevented, write that rule: one file under `.claude/rules/`, in the folder of its subject (`board/code`, `board/tests`, `board/ui`, `board/agents`, `workflow`), with `paths:` naming the files it applies to. A rule with no `paths:` is read in every session, so only rules about how to work have none.
