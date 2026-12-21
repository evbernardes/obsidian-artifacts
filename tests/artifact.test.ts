import { describe, expect, it } from "vitest";
import { baseOf, headOf, nextVersion, type ArtifactVersion } from "../src/core/artifact";

const v = (version: number, more: Partial<ArtifactVersion> = {}): ArtifactVersion => ({
  version,
  file: `v${version}.html`,
  created: "2026-01-01T00:00:00.000Z",
  request: `v${version}`,
  ...more,
});

const versions = [v(1), v(2), v(3, { base: 1 }), v(4, { base: 2 })];

describe("headOf", () => {
  it("defaults to the latest version", () => {
    expect(headOf(versions)?.version).toBe(4);
    expect(headOf(versions, undefined)?.version).toBe(4);
  });

  it("returns the recorded head when it exists", () => {
    expect(headOf(versions, 2)?.version).toBe(2);
  });

  it("falls back to the latest when the head was deleted", () => {
    expect(headOf(versions, 9)?.version).toBe(4);
  });

  it("is null without versions", () => {
    expect(headOf([])).toBeNull();
    expect(headOf([], 3)).toBeNull();
  });
});

describe("baseOf", () => {
  it("returns the recorded base", () => {
    expect(baseOf(versions, versions[3])?.version).toBe(2);
  });

  it("falls back to the version before when the base was deleted", () => {
    const kept = [v(1), v(3, { base: 2 }), v(4)];
    expect(baseOf(kept, kept[1])?.version).toBe(1);
  });

  it("uses the version before when no base is recorded", () => {
    expect(baseOf(versions, versions[1])?.version).toBe(1);
    expect(baseOf(versions, versions[0])).toBeNull();
  });
});

describe("nextVersion", () => {
  it("counts past a middle deletion without renumbering", () => {
    expect(nextVersion([v(1), v(2), v(4), v(5)])).toBe(6);
  });
});
