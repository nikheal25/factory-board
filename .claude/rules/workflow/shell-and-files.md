# Files with the file tools, the shell for programs

Made wrong on ticket 07: files were read, searched and changed with long shell commands, which the owner cannot follow and which skip the rules scoped to those files.

- Read, search and change files with the Read, Edit and Write tools. A rule under `.claude/rules/` that names a file is loaded only when the file is opened with those tools.
- Never use `cat`, `grep`, `sed`, `awk` or inline Python or Node in the shell for file work. A broad search goes to a read-only subagent.
- The shell is for programs: git, `vp` checks and tests, the Board command, a dev server, a script kept in a file. One short command at a time, said in plain words first.
- Give the owner commands as `command vp …`. Never `./node_modules/.bin/vp`.
- Never restore a file through git. Undo your own edit by editing forward. Never rebase, amend or force-push.
