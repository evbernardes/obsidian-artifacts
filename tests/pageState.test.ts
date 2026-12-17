import { describe, expect, it } from "vitest";
import { parseState, stateText } from "../src/core/pageState";

describe("page state", () => {
  it("keeps the string items", () => {
    expect(parseState('{"localStorage":{"a":"1","b":2}}')).toEqual({ a: "1" });
    expect(parseState("{}")).toEqual({});
  });

  it("throws on invalid JSON", () => {
    expect(() => parseState("nope")).toThrow();
  });

  it("reads back what it writes", () => {
    const items = { theme: "dark", done: "[1,2]" };
    expect(parseState(stateText(items))).toEqual(items);
  });
});
