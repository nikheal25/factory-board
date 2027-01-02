# Work in the owner's checkout, test on a server of your own

Made wrong on ticket 07: the work was done in a separate git worktree, so the owner saw no change in his T3 Code for hours. He ordered it stopped.

- Edit the owner's checkout. Do not move the work into a worktree or a copy: what he cannot see in his running app has not been done.
- His local T3 Code is the dev server of this repository, started with `--home-dir .t3`. Reach its Board with `node apps/server/src/bin.ts board … --base-dir .t3`. Never use the installed `t3` for the Board, and never touch `~/.t3`.
- Never stop, restart or kill his dev server. It reloads when a file is saved, so save only edits that compile.
- A change that needs two edits in one file is saved as one edit. When it spans files, save what is added first (the new export, the import) and what uses it after, so no save leaves a name that is missing or declared twice.
- An import is part of the edit that uses it. When the two places are far apart in the file, write the whole file once instead of editing it twice.
- Put on his Board only what he asked for. Test Triggers, test Sub-canvases and test files go on a dev server with a home of its own.
- Vite allows one dev server per checkout. A test server therefore runs from a read-only mirror of the checkout kept outside it, on other ports, with a home outside the repository. The mirror is never edited by hand and never holds the only copy of any work.
- Before new code reaches his checkout, make sure his stored Board still loads with it. Data the new code cannot read is changed first, with the old code.
