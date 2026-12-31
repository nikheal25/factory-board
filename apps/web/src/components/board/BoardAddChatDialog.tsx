import { useAtomValue } from "@effect/atom-react";
import { filterVisibleThreadListThreads } from "@t3tools/client-runtime/state/thread-list";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { textDirection } from "../../textDirection";
import { environmentThreadShells } from "../../state/threads";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";

// The chats the left-hand list shows, by the list's own rule.
const listedThreadsAtom = Atom.make((get) =>
  filterVisibleThreadListThreads(get(environmentThreadShells.threadShellsAtom), {
    delegatedUnderParent: get(environmentThreadShells.delegatedUnderParentAtom),
  }),
).pipe(Atom.withLabel("board:listed-threads"));

/**
 * R15 by keyboard: the dialog that brings an existing chat onto the Board without a drag. It
 * lists the chats of the left-hand list that are not Boxes yet; choosing one adds it.
 */
export function BoardAddChatDialog(props: {
  readonly environmentId: EnvironmentId;
  /** The chats that are Boxes already. A chat is one Box, so they are not offered again. */
  readonly onBoard: ReadonlySet<ThreadId>;
  readonly onChoose: (threadId: ThreadId) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const needle = query.trim().toLocaleLowerCase();
  const chats = useAtomValue(listedThreadsAtom).filter(
    (thread) =>
      thread.environmentId === props.environmentId &&
      thread.archivedAt === null &&
      !props.onBoard.has(thread.id) &&
      (needle === "" || thread.title.toLocaleLowerCase().includes(needle)),
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogPopup className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>Add a chat to the Board</T>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <Input
            autoFocus
            aria-label={gt`Search chats`}
            placeholder={gt`Search chats`}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {chats.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">
              <T>No chats to add.</T>
            </p>
          ) : (
            <ul className="mt-3 flex max-h-80 flex-col overflow-y-auto">
              {chats.map((thread) => (
                <li key={thread.id}>
                  <button
                    className="flex h-9 w-full cursor-pointer items-center rounded-md px-2 text-start text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                    type="button"
                    onClick={() => {
                      props.onChoose(thread.id);
                      props.onClose();
                    }}
                  >
                    <span className="truncate" dir={textDirection(thread.title)}>
                      {thread.title}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
