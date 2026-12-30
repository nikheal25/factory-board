import { createBoardEnvironmentAtoms } from "@t3tools/client-runtime/board/state";
import {
  parseScopedThreadKey,
  scopedThreadKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import * as Atom from "effect/reactivity/Atom";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentThreadShells } from "./threads";

// R13: a chat's usage is read again when it adds an item or its turn changes state. The item
// count is read from the live shell, because the quiet shell holds it still while a turn runs
// (threadShell.ts `sameQuietThread`). Text being written changes neither, so it asks for nothing.
const chatActivityAtom = Atom.family((key: string) => {
  const ref = parseScopedThreadKey(key);
  return Atom.make((get) => {
    const shell = ref === null ? null : get(environmentThreadShells.threadShellAtom(ref));
    return shell === null
      ? null
      : `${shell.itemCount}:${shell.latestRun?.runId ?? ""}:${shell.latestRun?.status ?? ""}`;
  }).pipe(Atom.withLabel(`board:chat-activity:${key}`));
});

/** The Board's live state and commands on each environment. */
export const boardEnvironment = createBoardEnvironmentAtoms(connectionAtomRuntime, {
  chatActivity: (environmentId, threadId) =>
    chatActivityAtom(scopedThreadKey(scopeThreadRef(environmentId, threadId))),
});
