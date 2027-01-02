import {
  BOARD_TRIGGER_TYPES,
  type BoardTriggerPresetGroup,
} from "@t3tools/client-runtime/board/triggers";
import { describe, expect, it } from "vite-plus/test";

import { matchingPresetGroups } from "./boardAddMenu.logic";

const GROUPS = BOARD_TRIGGER_TYPES.find((offer) => offer.type === "webhook")!.groups;
const asWritten = (message: string) => message;
const titlesOf = (groups: ReadonlyArray<BoardTriggerPresetGroup>) =>
  groups.flatMap((group) => group.presets.map((preset) => preset.title));

describe("searching the presets of a type of Trigger", () => {
  it("R46: with nothing typed, every group is listed as it is offered", () => {
    expect(matchingPresetGroups(GROUPS, "", asWritten)).toEqual(GROUPS);
    expect(matchingPresetGroups(GROUPS, "  ", asWritten)).toEqual(GROUPS);
  });

  it("R46: a group none of whose presets match is left out with its heading", () => {
    const found = matchingPresetGroups(GROUPS, " ci FAILED ", asWritten);

    expect(found.map((group) => group.title)).toEqual(["GitHub: CI and deploys"]);
    expect(titlesOf(found)).toEqual(["CI failed"]);
  });

  it("R46: a preset is found by its detail, and a whole group by its heading", () => {
    const security = GROUPS.find((group) => group.title === "GitHub: security")!;

    expect(titlesOf(matchingPresetGroups(GROUPS, "known problem", asWritten))).toEqual([
      "Dependabot alert",
    ]);
    expect(matchingPresetGroups(GROUPS, "security", asWritten)).toEqual([security]);
  });

  it("R46: it is searched in the language it is read in", () => {
    const inFrench = (message: string) => (message === "CI failed" ? "Échec de la CI" : message);

    expect(titlesOf(matchingPresetGroups(GROUPS, "echec", inFrench))).toEqual(["CI failed"]);
    expect(matchingPresetGroups(GROUPS, "ci failed", inFrench)).toEqual([]);
  });

  it("R46: text no preset holds lists nothing", () => {
    expect(matchingPresetGroups(GROUPS, ".*", asWritten)).toEqual([]);
  });
});
