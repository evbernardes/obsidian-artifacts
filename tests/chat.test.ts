import { describe, expect, it } from "vitest";
import { buildChatMessages, chatLog, type Draft, parseDraft, type Turn } from "../src/core/chat";

const turn = (role: Turn["role"], text: string, more: Partial<Turn> = {}): Turn => ({ role, text, created: "2026-01-01T00:00:00.000Z", ...more });
const draft: Draft = {
  base: 2,
  steps: 1,
  turns: [
    turn("user", "blue", { files: [{ name: "a.md", length: 5, text: "notes" }] }),
    turn("assistant", "Done.", { step: 1, edits: 1 }),
    turn("user", "red"),
    turn("assistant", "", { error: "Stopped", partial: "Half" }),
    turn("user", "green"),
  ],
};

describe("buildChatMessages", () => {
  const messages = buildChatMessages("sys", draft.turns, "<html>", "draft step 1");

  it("keeps the order and leaves error turns out", () => {
    expect(messages.map((m) => m.role)).toEqual(["system", "user", "assistant", "user", "user"]);
    expect(messages[2].content).toBe("Done.\n\n[changed the page: step 1]");
  });

  it("puts files in the user's message", () => {
    expect(messages[1].content).toBe("blue\n\nFile a.md:\n```\nnotes\n```");
  });

  it("sends the page with the last message only", () => {
    expect(messages[4].content).toBe("Current page (draft step 1):\n\n```html\n<html>\n```\n\ngreen");
    expect(messages.filter((m) => String(m.content).includes("<html>"))).toHaveLength(1);
  });
});

describe("chatLog", () => {
  it("drops file texts and steps", () => {
    const log = chatLog(draft);
    expect(log[0].files).toEqual([{ name: "a.md", length: 5, text: "" }]);
    expect(log[1]).not.toHaveProperty("step");
    expect(log[1].edits).toBe(1);
    expect(log[3]).not.toHaveProperty("partial");
    expect(log[3].error).toBe("Stopped");
  });

  it("keeps the effort of a turn", () => {
    expect(chatLog({ ...draft, turns: [turn("assistant", "Hi", { effort: "low" })] })[0].effort).toBe("low");
  });
});

describe("parseDraft", () => {
  it("reads what was written and refuses another shape", () => {
    expect(parseDraft(JSON.stringify(draft))).toEqual(draft);
    expect(() => parseDraft("{}")).toThrow("not a chat draft");
  });
});
