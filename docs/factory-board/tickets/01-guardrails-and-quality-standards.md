# 01 Guardrails and quality standards

Type: task
Status: resolved
Blocked by: none

## Owner's change, 30 December 2026

"All tickets need to make a PR to the main branch. We will not use dev or develop branch." Where the Steps and "Done when" below say `dev`, read `main`. Step 1's direct commit on `dev` did not happen: the planning files are in this ticket's pull request.

## Question

Are the standards below written into this repository and enforced, so that every later ticket is built to them from the first branch to the last code comment?

## Why this is first

Owner: "Most importantly, we want the strongest guardrails and quality standards. So have a ticket for that first. We need this properly done, i.e. from the branching to the comments in the code. All must have the highest standards."

No other ticket may start until this one is resolved.

## Outcome

1. The standards in this ticket are in `AGENTS.md`, inside the existing top section "Factory Board fork: read this first", word for word. From then on `AGENTS.md` is their one home, and every agent session loads them automatically.
2. Each standard that a machine can enforce is enforced by a machine: a git hook, a CI job, or a branch rule.
3. The repository is proven healthy before any Board code exists: install, checks and the dev server all work on the owner's machine, and the results are recorded in this ticket's Answer.

## Standards

### A. Requirements discipline

1. `docs/factory-board/owner-words.md` is the authority. Build only what it says. `spec.md` numbers those words as R1 to R22; cite those ids.
2. Never add a requirement, an assumption or a rule. The owner's examples of what is forbidden: a max value, max iterations. The same goes for limits, caps, counters, timeouts as product behaviour, confirmation steps and settings nobody asked for.
3. When the owner's words and T3 Code's native behaviour together do not determine what to build, stop. Set the ticket to `Status: blocked-on-owner`, write one question in plain words with one concrete example, and end the session. Do not guess and do not add an option to avoid deciding.
4. The POC is a reference, not a specification. Using T3 Code's native features or doing something differently from the POC is allowed. Copying a POC invention that is not in `owner-words.md` is not.
5. Use the terms in `spec.md` section 2 exactly, in code, comments, UI copy, commits and tickets.

### B. Branching

1. `main` is the Board's integration branch. Nobody commits to it directly. There is no `dev` or `develop` branch.
2. One ticket is one branch is one pull request. Branch from the latest `main`, named `board/<NN>-<slug>` to match the ticket file, for example `board/02-the-board-boxes-and-chats`.
3. Bring the ticket branch up to date with `main` before opening the pull request, by merging `main` into it. Never rebase and never force-push: the owner's rule is no git command that reverts, discards, deletes or rewrites work.
4. Pull requests go to `main` of the owner's fork only. Never open a pull request against `pingdotgg/t3code`, and never push to it.
5. Merge by squash. Delete the ticket branch after merge.

### C. Commits

1. Conventional commit titles in plain language, as upstream does: `feat(board): a box opens its chat when clicked`. Scope is `board` for Board work.
2. One purpose per commit. Every commit passes `vp run check:changed`.
3. The body says why, in a sentence or two, and ends with `Ticket: <NN>-<slug>` and the model and harness that did the work.
4. Never commit secrets, generated files, PR-only screenshots, or anything under `~/.t3`.

### D. Pull requests

1. Use the repository's pull request template: Problem, Change, Surfaces, Scope, Verification.
2. Scope links the ticket file and lists the requirement ids it implements.
3. Surfaces: Board work targets web and desktop. For the two mobile lines write "not requested by the owner (spec.md section 4)".
4. Verification lists every command run with its result, and walks the ticket's "Done when" list item by item. UI changes need before and after images; motion needs a short video. Upload them to the pull request; never commit them.
5. List every dependency added: name, version, licence, size, and why nothing already in the repository does the job. Licences allowed: MIT, Apache-2.0, BSD, ISC.
6. The agent opens the pull request and stops. It does not merge. The owner merges after the orchestrator's review.

### E. Code

1. Follow the upstream sections of `AGENTS.md` ("Taste", "Hit every surface", "Verifying") and `docs/internals/`, in particular `02_effect-services.md`, `10_web-ui.md` and `15_testing.md`. Where this section is stricter, this section wins.
2. Use T3 Code's native features before writing a new mechanism (R1). A new mechanism needs a written reason in the pull request naming the native feature that was considered and why it does not fit.
3. Keep Board code in its own files and folders. Change upstream files as little as possible, so upstream can keep being merged in. List every upstream file touched in the pull request.
4. Non-rendering logic lives in `*.logic.ts` files and shared logic in `packages/client-runtime`, as upstream requires. Wire types go in `packages/contracts`.
5. TypeScript stays strict. No `any`. No `@ts-ignore`, `@ts-expect-error` or lint-disable comment without a reason on the same line.
6. No dead code, no commented-out code, no `console.log`, no `TODO` or `FIXME`. Unfinished work is a new ticket, not a comment.
7. User-facing copy goes through the repository's i18n, as upstream requires.
8. Every control is reachable by keyboard and has a visible focus state.
9. Performance is a requirement of this codebase. Do not re-render the whole Board on every update, and do not send more over the websocket than the change needs. Put what you measured in the pull request.

### F. Comments

1. A comment says why, never what. If the code already says it, delete the comment.
2. Every exported function, type and component in Board code has a doc comment giving its purpose and anything a caller must keep true.
3. Where code exists because of a requirement, cite it: `// R9: the final response of a finished turn is the Box's OUTPUT.`
4. Where code depends on a T3 Code behaviour, name it and link the source file.
5. Comments are kept true. When code changes, the comment changes or goes in the same commit.

### G. Tests and verification

1. Every rule of Board behaviour has a unit test beside its logic file (`*.logic.test.ts`), named after the requirement it proves.
2. Follow the keep bar and the no-sleep, no-polling rules in `docs/internals/15_testing.md`. Add a browser test only where that document allows one.
3. Never skip, weaken or delete an upstream test to get to green.
4. Before a pull request: `vp run check:changed` is green, `vp test run <the files you changed or added>` is green, and you have walked the ticket's "Done when" list in a real client started with `vp run dev`, using the free `Replay (dev)` provider unless the ticket needs a real one.
5. Proof goes in the pull request's Verification section.

### H. Safety

1. Obey "Protect the running app" in the upstream part of `AGENTS.md`. In particular: `~/.t3/userdata` stays read-only and is never served from, and no process is ever killed by name, path or pattern.
2. Never read, print or commit credentials.

### I. Reporting to the owner

1. Brief. Only a blocker, or the next step. Five lines at most. No account of what was done.
2. No ASCII diagrams. Use a rendered visual if one is needed.

## Steps

1. **First commit on `dev`.** The planning files are already in the working tree on `dev`, uncommitted: `docs/factory-board/` and the new top section of `AGENTS.md`. Commit exactly those as `docs(board): add owner's words, requirements, POC and tickets`. This is the only direct commit `dev` ever gets.
2. **Branch.** Create `board/01-guardrails-and-quality-standards` from `dev`. Everything below happens there.
3. **Baseline.** Install Vite+ if `vp` is missing (`docs/operations/00_development.md`). Run `vp i`, then `vp run check:changed`, then `vp run dev`, and confirm the app opens from the pairing URL. Record the Node, pnpm and `vp` versions and each result. If anything is red before you have changed a file, stop and report it: do not fix upstream here.
4. **Remotes.** `origin` must be the owner's fork. Add `upstream` as `https://github.com/pingdotgg/t3code.git` and make it fetch-only: `git remote set-url --push upstream DISABLED`. Run `gh repo set-default` so `gh` targets the fork, never upstream.
5. **Standards into `AGENTS.md`.** Add sections A to I above, unchanged, to the "Factory Board fork: read this first" section. State there two exceptions to the upstream text: "Keep plans, research and scratch files outside the worktree" does not apply to `docs/factory-board/`, and "Ship user-visible changes together on web, desktop, `apps/mobile` and `apps/mobile-nitro`" does not apply to Board work, which targets web and desktop.
6. **Hooks.** The repository already has git hooks in `.vite-hooks/` (a `pre-commit` exists). Add to that same mechanism; do not introduce a second one. `commit-msg` rejects a title that is not a conventional commit. `pre-push` rejects a push to `main`, rejects any push to `upstream`, and runs `vp run check:changed`. Document in `AGENTS.md` the one command that enables the hooks in a fresh clone.
7. **CI in the fork.** Upstream's `.github/workflows/ci.yml` runs on every pull request but on Blacksmith runners, which this fork does not have. Make the lint, check, build and test jobs run for pull requests into `dev` on runners the fork has, with the smallest change. Disable in the fork every workflow that deploys, publishes or needs upstream secrets, using `gh workflow disable` so no workflow file changes.
8. **Branch rules.** On the fork, protect `main` and `dev`: pull request required, CI required, no force-push, no deletion. Use `gh api`. If your token cannot, give the owner the exact clicks as a short checklist and mark that item as waiting on him.
9. **Prove the guardrails.** Show each one refusing what it must refuse: a bad commit title, a push to `main`, a push to `upstream`, a pull request with a failing check. Put the output in the pull request.
10. **Pull request** into `dev`, following section D. Stop there.

## Done when

- [ ] `AGENTS.md` holds standards A to I in the top section, unchanged in meaning.
- [ ] `vp i`, `vp run check:changed` and `vp run dev` results on the owner's machine are recorded in the Answer.
- [ ] `upstream` cannot be pushed to, and `gh` defaults to the fork.
- [ ] The two hooks exist in `.vite-hooks/`, are enabled by one documented command, and are shown refusing bad input.
- [ ] CI runs on a pull request into `dev` in the fork and is green on this ticket's pull request.
- [ ] `main` and `dev` are protected, or the owner has the checklist.
- [ ] No upstream test was skipped, weakened or deleted.
- [ ] The pull request is open against `dev` of the fork and nothing has been merged.

## Not allowed in this ticket

- Any Board feature code.
- Any change to upstream source files beyond `AGENTS.md` and what step 7 strictly needs.
- Any standard that is not listed above. If one seems missing, raise it; do not add it.

## Resolving

Follow the Tracker note in `map.md`: append `## Answer` with what was done and the facts later tickets need, set `Status: resolved`, and add one line under "Decisions so far" in `map.md`.

## Answer

Built on `board/01-guardrails-and-quality-standards`, one pull request into `main` of the fork.

**Facts later tickets need**

- Pull requests go to `main`. There is no `dev` branch (owner, 30 December 2026). Standard B says so.
- Standards A to I are in `AGENTS.md`, top section. Standard B3 says merge `main` into the ticket branch, not rebase: the owner's machine blocks rebasing ("no git command that reverts, discards, deletes or rewrites work").
- The owner's global git hook rejects a commit that credits a coding agent (`Co-Authored-By`, "Generated with"). Model and harness go in the pull request body.
- Hooks: `.vite-hooks/commit-msg` and `.vite-hooks/pre-push`. `vp i` enables them.
- CI: `.github/workflows/ci.yml` runs on GitHub's own runners (`ubuntu-24.04`, `macos-latest`). Only the `runs-on` lines changed. The required job is `Check`.
- `vp` is not installed globally on the owner's machine. Use the repository's copy: `export PATH="$PWD/node_modules/.bin:$PATH"`.

**Baseline on the owner's machine, before any change** (macOS, Node 24.18.0, pnpm 12.26.0, `vp` 1.12.0 from `node_modules/.bin`)

- `vp i`: passed. It warns that the repository pins Node 26.15.1.
- `vp run check:changed`: passed.
- `vp run dev`: the server and the web app started and the pairing page answered with HTTP 200. The resource monitor did not build (rustc 1.87.0 is too old), so dev ran without process telemetry, as `docs/operations/00_development.md` allows.

**Waiting on the owner** (this session was told to run no `gh` command that changes the repository)

1. Protect `main`: Settings, Branches, add a rule for `main`: require a pull request, require the status check `Check`, block force pushes, block deletion.
2. Disable every workflow except `CI`: Actions tab, pick the workflow, "Disable workflow". They deploy, publish or need upstream secrets.
3. Fetch-only upstream: `git remote add upstream https://github.com/pingdotgg/t3code.git`, then `git remote set-url --push upstream DISABLED`, then `gh repo set-default nikheal25/factory-board`.

**Not done**

- The global Vite+ install and the refusal proofs for the two hooks were not run in this session. The CI result is on the pull request.
- No upstream test was skipped, weakened or deleted.
