---
paths:
  - "apps/server/src/server.ts"
  - "apps/server/src/scheduledTasks/**"
  - "apps/server/src/cli/invocation.ts"
  - "apps/server/src/provider/**"
  - "apps/server/benchmarks/**"
  - "apps/server/src/board/BoardService.ts"
  - "apps/web/src/components/settings/**"
---

# Upstream files stay upstream's

Made wrong on ticket 07: one Board layer needed another, and that was wired into three upstream files, two of them a test and a benchmark. The Board also built its own command line from the running program and its first argument, although T3 Code has a helper for exactly that, and the result opened the desktop app instead of running the command.

- A Board layer brings its own Board dependencies (`Layer.provideMerge`). An upstream file names a Board layer once, where the server is put together. No upstream test or benchmark changes because the Board grew.
- Before writing a mechanism, find T3 Code's and use it. For running this install's own program: `resolveSelfInvocation` (`packages/shared/src/nodeRuntime.ts`) and `resolveInstallLauncher` (`apps/server/src/cli/invocation.ts`). For tasks: `ScheduledTaskService`. For workflow files: `WorkflowDefinitions`. Name the one you used in the pull request.
- The change to an upstream file is the smallest that works: one call, one field, one `export`. The logic stays in Board files.
- Every upstream file touched is listed in the pull request with its reason. A file that can go back to `main` goes back.
