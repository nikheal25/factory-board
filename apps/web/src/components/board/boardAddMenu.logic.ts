import type { BoardTriggerPresetGroup } from "@t3tools/client-runtime/board/triggers";
import { foldSearchText } from "@t3tools/shared/path";

/**
 * The groups of presets that hold what was typed, each with only the presets that do: in their
 * title, their detail or their group's heading. A group with none is left out, heading and all.
 * `words` gives a message in the reader's language.
 */
export function matchingPresetGroups(
  groups: ReadonlyArray<BoardTriggerPresetGroup>,
  query: string,
  words: (message: string) => string,
): ReadonlyArray<BoardTriggerPresetGroup> {
  const needle = foldSearchText(query.trim());
  const holds = (message: string) => foldSearchText(words(message)).includes(needle);
  return groups.flatMap((group) => {
    const presets =
      group.title !== null && holds(group.title)
        ? group.presets
        : group.presets.filter((preset) => holds(preset.title) || holds(preset.detail));
    return presets.length === 0 ? [] : [{ ...group, presets }];
  });
}
