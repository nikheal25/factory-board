# Factory Board fork: read this first

This repository is a fork of T3 Code that adds the Factory Board. It is unofficial and is not affiliated with T3 Tools, Inc.

Before any work:

1. Read `docs/factory-board/map.md`. It names the destination, the rules and where the tickets are.
2. Read `docs/factory-board/owner-words.md`. It is the authority for every requirement. Nothing outside it is a requirement.
3. Work one ticket per session from `docs/factory-board/tickets/`: the lowest-numbered one that is open, unblocked and unclaimed. Ticket 01 comes before everything.

Work happens on branches cut from `main`. Never commit directly to `main`, and never push or open a pull request to `pingdotgg/t3code`.

## Standards

Every ticket is built to these, from the branch to the code comments.

### A. Requirements discipline

1. `docs/factory-board/owner-words.md` is the authority. Build only what it says. `spec.md` numbers those words as R1 to R25; cite those ids.
2. Never add a requirement, an assumption or a rule. The owner's examples of what is forbidden: a max value, max iterations. The same goes for limits, caps, counters, timeouts as product behaviour, confirmation steps and settings nobody asked for.
3. When the owner's words and T3 Code's native behaviour together do not determine what to build, stop. Set the ticket to `Status: blocked-on-owner`, write one question in plain words with one concrete example, and end the session. Do not guess and do not add an option to avoid deciding.
4. `poc.html` is the design the owner provided. Where a ticket is silent on how the Board looks or is operated, follow the design (R24) and decide nothing yourself. A ticket outranks the design: what a ticket forbids stays out even when the design shows it. T3 Code's native features do the work underneath (R1).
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
10. Other agents edit and use the Board (R25). Every change the owner can make in the UI is a Board operation that `t3 board apply` and the `t3_board_apply` MCP tool accept. A change only the UI can make is not finished. Keep `.agents/skills/factory-board/SKILL.md` true in the same commit.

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

## Git hooks

The hooks live in `.vite-hooks/`. `vp i` enables them in a fresh clone.

- `commit-msg` rejects a title that is not a conventional commit.
- `pre-push` rejects a push to `main`, rejects any push to `upstream`, and runs `vp run check:changed`.

## Exceptions to the upstream text

- "Keep plans, research and scratch files outside the worktree" does not apply to `docs/factory-board/`.
- "Ship user-visible changes together on web, desktop, `apps/mobile` and `apps/mobile-nitro`" does not apply to Board work, which targets web and desktop.

Everything below this section is upstream T3 Code guidance. It applies unless this section or a ticket says otherwise.

# T3 Code

T3 Code is a minimal GUI for coding agents. A Node WebSocket server connects web, desktop, and mobile clients to provider CLIs and SDKs.

You can think of T3 Code as an open source "bring-your-own-subscription" alternative to apps like Claude Desktop, Codex App, Cursor Glass and Conductor.

## What makes T3 Code special?

We have over 500,000 users who love T3 Code. It's important we maintain the things they love as we continue to iterate on the product. Here's a brief list of the things we can never compromise on.

### 1. Open at the core

T3 Code is truly open. We share our roadmap, we share how we think about things, and of course we share all our code. A large number of our users run forks (our MIT license covers source code only, not T3 Code's trademarks or branding; see [TRADEMARK.md](TRADEMARK.md)). We work in the open, and should strive to stay that way.

### 2. Performance without compromise

Lots of apps have gotten bogged down with bad tech decisions and "slop". We have not, and we're proud of the performance of T3 Code. We regularly audit for performance regressions, often caused by sending too much data over websockets, css animations causing gpu spikes, lists being hard to render, and more. Make sure all changes are considerate of performance impact.

### 3. Remote ready

The architecture of T3 Code's websocket layer (`t3`) enables a lot of awesome remote features. These have become core to the product. Whether users are connecting directly over their local network, using Tailscale, or leaning in fully with T3 Connect (our tunnel solution, also in this repo), we need to make sure new features are properly supported.

### 4. Multi-surface

T3 Code has 3 key app surfaces: **web**, **desktop**, and **mobile**.

**Web** is kind of two surfaces, as we have the public facing "app.t3.codes" as well as locally hosting the web app through the `t3` command. Both need to be supported by all new features where reasonable.

**Desktop** is the main surface most users install first. It's a full Electron app that bundles the server runner as well. The desktop app can also be used as the host server, allowing remote connections from app.t3.codes or the mobile app.

**Mobile** is a React Native app for both iOS and Android, available on the App Store and Google Play. The mobile app allows for connecting to any T3 Code server to control work remotely.

## A note from Theo

I like ambitious ideas, simple systems, and software that feels obvious. Do not preserve complexity just because it already exists. Do not introduce machinery because it looks architecturally impressive. Understand the real constraint, then fight for the smallest model that makes the correct behavior unsurprising.

Channel both "measure twice, cut once" and "yagni". Fight scope creep. Try to honor the dev's intent in both a minimal and realistic fashion.

The rest of this document is meant to help you navigate the codebase and make changes effectively. Think of these instructions less as "hard rules", more as "good defaults". The developer's preferences should be able to override anything here.

Of note: Most T3 Code contributions will come from T3 Code itself, often controlled remotely. This means you should be careful about accessing data, killing dev servers, and other things that may damage the T3 Code instance that the contributor is using.

## Protect the running app

Use your judgment on defaults. Get the developer’s approval before overriding an explicit requirement.

- Keep `~/.t3/userdata` read-only. Never serve from it, clean it up or symlink it into dev. Copy settings or secrets only when needed. Linked worktrees seed automatically from small databases.
- For fresh history, stop the target dev server and check disk space first. Migration replaces the destination database with a filtered snapshot of `statev2.sqlite`. In a linked worktree, run `vp run migrate-dev-db`. In a plain clone or main checkout, run `vp run migrate-dev-db --base-dir .t3` then `vp run dev --home-dir .t3` from the repo root.
- Keep servers, Metro and builds attached to your shell unless asked otherwise. Use the harness stop command (`vp` may leave children running). Never kill by name, path or pattern. Only kill a PID captured at launch or, on Linux, the owner of your port from `ss -H -ltnp` after verifying `/proc/<pid>/cwd` is your worktree.
- Bound ad hoc build, bundle and replay loops. On Linux use `systemd-run --user --scope --quiet --collect --slice-inherit -p MemoryMax=4G -p MemorySwapMax=0 -- timeout -k 10 300 <command>`. Where unavailable, cap item count and runtime. After exit 137, shrink the job before retrying.

## Working locally

- Wait while `.t3/setup-running` names a live PID. Never race installs. Check `.t3/setup-failed` for errors. If no `.t3/setup-*` marker exists, run `vp i`. Put extra worktrees next to this one and remove them when done.
- [Dev setup, ports and auth](docs/operations/00_development.md). Keep browser dev single-origin for remote users. Leave `VITE_HTTP_URL` and `VITE_WS_URL` unset.
- To share, run `vp run dev --share` and give the user the full `pairingUrl:` unopened. Never consume their link or configure `tailscale serve` manually. Mint a replacement with `node apps/server/src/bin.ts pair`.

## Hit every surface

The most common defect here is fixing only the path you tested.

- Ship user-visible changes together on web, desktop (Electron wraps web), `apps/mobile` and `apps/mobile-nitro`. Follow [client parity](docs/internals/18_client-parity.md). Only platform-specific work or a missing existing feature excuses an omission. Never defer a client on a new feature. Core shortcuts include iPad hardware keyboards on both mobile clients.
- Check chat, Settings, command palette and keybindings. Every way in needs a way out and a way to see it (snooze, find snoozed threads, unsnooze). Check local, remote, relay and tunnel use across devices and environments.
- Decide support for each [provider adapter](docs/internals/03_providers.md). Gate behavior on capabilities and keep accounts separate by provider instance.
- Put non-rendering client logic in `packages/client-runtime` even for one client. Search the runtime and every app for copies and fix them together.
- Add each command field to both the wire schema in `packages/contracts` and the matching MCP input. Expose user commands through a shared service reachable by MCP and scheduled tasks.
- [Translate UI changes](docs/internals/14_i18n.md). Run `vp run i18n:generate` in each affected app (`apps/web`, `apps/desktop`, or `apps/mobile` for both mobile clients). Translate the catalogs and run `vp run i18n:check` at the root. Marketing uses `apps/marketing/src/i18n`.

## Taste

Use the [internal docs index](docs/README.md#internals-in-reading-order) to find constraints relevant to your change. Review enforces the rules. Read only the sections you need before editing. Skip familiar guidance unless the change crosses a trust boundary.

- Complexity belongs at the adapter boundary. Orchestration stays pure, UI stays dumb. Prefer inferred types. Avoid `any`.
- Keep contracts to schemas and small derived helpers. Use `packages/shared` subpath exports for server/client utilities. No barrel exports in `packages/shared`.
- In `apps/server`, keep transport handlers thin. Use [Effect services](docs/internals/02_effect-services.md) with `Effect.fn("Service.operation")`. For Effect API questions see `.repos/effect/LLMS.md`. Never edit or import vendored `.repos/` references. For sparse checkouts use `git show origin/main:.repos/<path>`.
- Client mutations use `createEnvironmentRpcCommand`. Declare protected methods in `CLIENT_GUARDED_RPC_SCOPES`, gate UI with `permissionAtom` and enforce access on the server. Keep raw RPC clients inside `rpc/`.
- [Web UI primitives](docs/internals/10_web-ui.md) own their styling. Derive state during render and act in handlers. Reserve effects for external synchronization and explain each with `// oxlint-disable-next-line t3code/no-unreasoned-state-sync -- <why>`. Avoid continuously repainting animations. They peg the GPU on high-refresh displays.
- Read [SECURITY.md](SECURITY.md) before audits or report triage. For auth, MCP, guest links and assets, check the [trust boundaries](docs/internals/04_environment-auth.md).

## Verifying

- Run `vp test run <files>` and `vp run check <paths>`. Omitting paths checks the entire workspace (~12 GB RAM). Plain `vp lint` and `vp check` fail on the `effecttsgo` plugin. Run Effect snippets from the owning package. Before pushing run `vp run check:changed`. Leave repo-wide checks to CI unless asked.
- Prove every fix. Keep tests only for [realistic, consequential regressions](docs/internals/15_testing.md#what-to-test) missed by existing checks. Extend existing coverage at one layer. Avoid standalone test files for single fixes. Cosmetic polish needs captures only. Keep focused coverage for orchestration, persistence, auth, git safety and provider protocols. Drain async work without sleeps or polling. Use [browser tests](docs/internals/15_testing.md#web-browser-tests) only for behavior that needs a browser. For real-app proof see [Scenarios](docs/internals/15_testing.md#scenarios).
- For visible changes the primary agent walks the integrated flow in a real client, inspects layout and interactions, and fixes rough edges. Use `test-t3-app` or `test-t3-mobile`. Subagents never launch dev servers. Run `vp run mobile:install <ios|android> [device-id]` before Metro. Use free Replay (dev) unless the behavior requires a real provider, then choose its cheapest suitable model.
- Before changing model-facing instructions, MCP descriptions or schemas, or generated titles, read [evals/README.md](evals/README.md) and run the relevant evals. For behavior bugs add a case that fails before the fix and passes afterward.

## Pull requests

- Only open a PR on explicit request. One request, one PR unless asked to split. Check `git remote get-url origin` before forge commands and use the matching tools. See [contribution policy](CONTRIBUTING.md#one-problem).
- Use a plain conventional title and the [PR template](.github/pull_request_template.md), including **Surfaces**, verification and model/harness credit. Capture before/after images for UI changes and a short video for motion or timing. Upload PR evidence to GitHub. Never commit PR-only assets.
- When babysitting, call `watch_pull_request` and end the turn. Never poll. Verify findings against source, fix real ones and explain dismissals. Stay quiet until something changes. Stop when bots are green on the latest commit.

## Documentation

Correct outdated guidance in place. Most changes need no new docs.

- Keep `docs/internals/` for durable decisions, cross-component constraints and traps the code can't explain. Link to source. Skip field lists, control flow, file catalogs and PR summaries. Comment only on a constraint the code cannot show (1–4 lines).
- `docs/user/` helps users accomplish tasks. Maintainer runbooks belong in `docs/operations/`. Track work in issues or project items. Keep plans, research and scratch files outside the worktree.
