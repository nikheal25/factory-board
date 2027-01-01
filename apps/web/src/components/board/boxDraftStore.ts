import { BoxDraftRequest } from "@t3tools/client-runtime/board/box";
import * as Schema from "effect/Schema";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { createMemoryStorage, resolveStorage } from "../../lib/storage";

interface BoxDraftStore {
  /** The Boxes being written in the panel, by the id of their draft's thread group. */
  readonly requests: Readonly<Record<string, BoxDraftRequest>>;
  readonly remember: (groupId: string, request: BoxDraftRequest) => void;
  readonly forget: (groupId: string) => void;
}

const isRequest = Schema.is(BoxDraftRequest);

/**
 * What the owner asked for when the panel was opened to write a Box. It is saved on this
 * client as T3 Code saves the draft itself (apps/web/src/composerDraftStore.ts), so a Box that is
 * being written is still saved to the Board after the page is loaded again.
 */
export const useBoxDraftStore = create<BoxDraftStore>()(
  persist(
    (set) => ({
      requests: {},
      remember: (groupId, request) =>
        set((state) => ({ requests: { ...state.requests, [groupId]: request } })),
      forget: (groupId) =>
        set((state) => {
          const { [groupId]: _forgotten, ...requests } = state.requests;
          return { requests };
        }),
    }),
    {
      name: "t3code:board-box-drafts:v1",
      storage: createJSONStorage(() => {
        try {
          return resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined);
        } catch {
          return createMemoryStorage();
        }
      }),
      partialize: ({ requests }) => ({ requests }),
      // What was saved is read as data: anything that is not a request is left out.
      merge: (saved, current) => {
        const requests = (saved as Partial<Pick<BoxDraftStore, "requests">> | null)?.requests;
        return {
          ...current,
          requests: Object.fromEntries(
            Object.entries(requests ?? {}).filter((entry) => isRequest(entry[1])),
          ),
        };
      },
    },
  ),
);
