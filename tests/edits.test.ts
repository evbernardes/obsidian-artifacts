import { describe, expect, it } from "vitest";
import { applyEdits, parseReply, splitReply } from "../src/core/edits";

const block = (search: string, replace: string) => `<<<<<<< SEARCH\n${search}\n=======\n${replace}\n>>>>>>> REPLACE`;
const page = "<html>\n  <p>one</p>\n  <p>two</p>\n  <p>two</p>\n</html>";

describe("parseReply", () => {
  it("leaves prose alone", () => {
    expect(parseReply("It is blue.")).toEqual({ prose: "It is blue.", edits: [], page: null });
  });

  it("takes blocks out of the prose", () => {
    const reply = `First:\n${block("a", "b")}\nThen:\n${block("c", "d")}\nDone.`;
    expect(parseReply(reply)).toEqual({ prose: "First:\n\nThen:\n\nDone.", edits: [{ search: "a", replace: "b" }, { search: "c", replace: "d" }], page: null });
  });

  it("drops the fences around blocks", () => {
    const reply = `Here:\n\`\`\`html\n${block("a", "b")}\n\`\`\`\n\n\`\`\`\n${block("c", "d")}\n${block("e", "f")}\n\`\`\`\nDone.`;
    const parsed = parseReply(reply);
    expect(parsed.prose).toBe("Here:\n\nDone.");
    expect(parsed.edits).toHaveLength(3);
  });

  it("takes a whole page", () => {
    const parsed = parseReply(`All new:\n\`\`\`html\n<!DOCTYPE html>\n${page}\n\`\`\``);
    expect(parsed).toEqual({ prose: "All new:", edits: [], page: `<!DOCTYPE html>\n${page}` });
  });

  it("fails an unclosed block", () => {
    const { edits } = parseReply(`${block("<p>one</p>", "x")}\n<<<<<<< SEARCH\nhalf`);
    expect(applyEdits(page, edits)).toEqual({ failures: [{ index: 1, reason: "not found" }] });
  });
});

describe("applyEdits", () => {
  it("applies in order", () => {
    const edits = [{ search: "one", replace: "$& 1" }, { search: "$& 1", replace: "uno" }];
    expect(applyEdits(page, edits)).toEqual({ page: page.replace("one", "uno") });
  });

  it("refuses a search found twice", () => {
    expect(applyEdits(page, [{ search: "<p>two</p>", replace: "x" }])).toEqual({ failures: [{ index: 0, reason: "found more than once" }] });
  });

  it("applies nothing when one block fails", () => {
    const edits = [{ search: "one", replace: "1" }, { search: "three", replace: "3" }];
    expect(applyEdits(page, edits)).toEqual({ failures: [{ index: 1, reason: "not found" }] });
  });

  it("matches lines whatever their indentation", () => {
    const edits = [{ search: "<html>\n<p>one</p>  ", replace: "<html>\n  <p>1</p>" }];
    expect(applyEdits(page, edits)).toEqual({ page: page.replace("one", "1") });
  });
});

describe("splitReply", () => {
  it("marks a block still streaming", () => {
    expect(splitReply("Sure.\n<<<<<<< SEARCH\nabc")).toEqual([{ kind: "text", text: "Sure." }, { kind: "edit", done: false }]);
  });
});
