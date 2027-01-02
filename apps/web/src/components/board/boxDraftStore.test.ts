import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { useBoxDraftStore } from "./boxDraftStore";

describe("a new Box that was just saved", () => {
  it("R24: its place is given once, and only to the Board it is on", () => {
    const here = EnvironmentId.make("here");
    const elsewhere = EnvironmentId.make("elsewhere");
    const at = { x: 40, y: -20 };
    const { setAdded, takeAdded } = useBoxDraftStore.getState();

    expect(takeAdded(here)).toBeNull();
    setAdded(here, at);

    expect(takeAdded(elsewhere)).toBeNull();
    expect(takeAdded(here)).toEqual(at);
    expect(takeAdded(here)).toBeNull();
  });
});
