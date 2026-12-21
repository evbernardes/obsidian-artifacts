import { describe, expect, it } from "vitest";
import { buildChatMessages, buildSummaryMessages, chatLog, type Draft, parseDraft, type Turn } from "../src/core/chat";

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

describe("buildSummaryMessages", () => {
  const customMessages = [
    { name: "Fix it", text: "Apply the fix we discussed, keeping everything else." },
    { name: "Unused", text: "Never sent." },
  ];
  const turns = [
    turn("user", "Make it blue", { snippet: "Fix it" }),
    turn("assistant", "Done.", { step: 1 }),
    turn("assistant", "", { error: "Stopped", partial: "Half" }),
    turn("user", "and red"),
  ];
  const messages = buildSummaryMessages(turns, customMessages, "draft step 1");

  it("carries the page label in the system prompt", () => {
    expect(messages[0].role).toBe("system");
    expect(messages[0].content).toContain("draft step 1");
  });

  it("leaves errored turns out and marks the turns sent as a custom message", () => {
    expect(messages.map((m) => m.role)).toEqual(["system", "user", "assistant", "user", "user"]);
    expect(messages[1].content).toBe('Make it blue\n\n[Sent as the custom message "Fix it"]');
    expect(messages[2].content).toBe("Done.\n\n[changed the page: step 1]");
    expect(messages[3].content).toBe("and red");
  });

  it("appends the full texts of the custom messages used, not the unused ones", () => {
    const last = messages[messages.length - 1];
    expect(last.role).toBe("user");
    expect(last.content).toContain("Fix it:\nApply the fix we discussed, keeping everything else.");
    expect(last.content).not.toContain("Unused");
  });

  it("appends nothing when no custom message was used or kept", () => {
    const plain = buildSummaryMessages([turn("user", "hi")], customMessages, "v2");
    expect(plain).toHaveLength(2);
    const gone = buildSummaryMessages([turn("user", "hi", { snippet: "Deleted" })], customMessages, "v2");
    expect(gone).toHaveLength(2);
    expect(gone[1].content).toContain('[Sent as the custom message "Deleted"]');
  });
});
