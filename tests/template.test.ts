import { readdirSync, readFileSync } from "fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import {
  clipText,
  defaultValues,
  missingFields,
  parseTemplate,
  placeholderTexts,
  renderArtifactName,
  renderPrompt,
  sameValues,
  TemplateError,
} from "../src/core/template";

function load(text: string, path = "Templates/T.md") {
  const match = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/)!;
  return parseTemplate(path, parse(match[1]) ?? {}, match[2]);
}

const shipped = readFileSync(`${__dirname}/../templates/Interactive explorer.md`, "utf8");

describe("shipped template", () => {
  const t = load(shipped, "Artifacts/Templates/Interactive explorer.md");

  it("parses with its tabs in order", () => {
    expect(t.name).toBe("Interactive explorer");
    expect(t.tabs).toEqual(["Basics", "Content", "Compare", "Page"]);
    expect(t.fields.map((f) => f.key)).toContain("criteria");
  });

  it("renders defaults without empty sections or leftover tags", () => {
    const values = { ...defaultValues(t), topic: "Open-source note apps" };
    const prompt = renderPrompt(t, values, [], "2026-12-16");
    expect(prompt).toContain("# Open-source note apps");
    expect(prompt).toContain("- Features");
    expect(prompt).not.toContain("{{");
    expect(prompt).not.toContain("## Goal");
    expect(prompt).not.toContain("Categories:");
    expect(prompt).not.toContain("## Also");
    expect(prompt).not.toMatch(/\n{3,}/);
  });

  it("renders lists, custom rows and HTML characters as typed", () => {
    const values = { ...defaultValues(t), topic: "A & B <x>", categories: "One\n\n Two ", goal: "Decide" };
    const prompt = renderPrompt(t, values, [{ name: "Budget", value: "0 €" }, { name: "", value: "" }], "2026-12-16");
    expect(prompt).toContain("A & B <x>");
    expect(prompt).toContain("  - One\n  - Two");
    expect(prompt).toContain("## Goal\n\nDecide");
    expect(prompt).toContain("- Budget: 0 €");
    expect(prompt.match(/^- .*: $/gm)).toBeNull();
  });

  it("names the artifact from title, else topic", () => {
    expect(renderArtifactName(t, { ...defaultValues(t), topic: "Topic" }, "d")).toBe("Topic");
    expect(renderArtifactName(t, { ...defaultValues(t), topic: "Topic", title: "Title" }, "d")).toBe("Title");
  });
});

describe("every shipped template", () => {
  const dir = `${__dirname}/../templates`;
  for (const file of readdirSync(dir)) {
    it(`${file} renders with its required fields filled`, () => {
      const t = load(readFileSync(`${dir}/${file}`, "utf8"), `T/${file}`);
      const values = defaultValues(t);
      const files: Record<string, ReturnType<typeof clipText>> = {};
      for (const f of t.fields.filter((x) => x.required)) {
        if (f.type === "file") {
          files[f.key] = clipText("paper.pdf", "Section 1. Hello", f.max);
          values[f.key] = "paper.pdf";
        } else values[f.key] = "Something";
      }
      expect(missingFields(t, values)).toEqual([]);
      const prompt = renderPrompt(t, values, [], "2026-12-16", files);
      expect(prompt).not.toContain("{{");
      expect(prompt).not.toMatch(/\n{3,}/);
      expect(renderArtifactName(t, values, "d")).not.toBe("");
    });
  }
});

describe("file fields", () => {
  const t = load("---\nfields:\n  - key: paper\n    type: file\n    max: 5\n---\nName {{paper_name}}{{#paper_cut}} (cut, {{paper_length}}){{/paper_cut}}\n{{paper}}");

  it("defaults to empty and is required like any field", () => {
    expect(defaultValues(t)).toEqual({ paper: "" });
    expect(t.fields[0].max).toBe(5);
  });

  it("clips the text and says so", () => {
    const file = clipText("a.pdf", "0123456789", 5);
    expect(renderPrompt(t, { paper: "a.pdf" }, [], "d", { paper: file })).toBe("Name a.pdf (cut, 10)\n01234\n");
    expect(renderPrompt(t, { paper: "a.pdf" }, [], "d", { paper: clipText("a.pdf", "abc", 5) })).toBe("Name a.pdf\nabc\n");
  });

  it("saves a placeholder instead of the text", () => {
    const saved = renderPrompt(t, { paper: "a.pdf" }, [], "d", placeholderTexts({ paper: clipText("a.pdf", "0123456789", 5) }));
    expect(saved).toContain("[text of a.pdf: 5 characters]");
    expect(saved).not.toContain("01234\n");
  });

  it("refuses a field named like the file's extra keys, and a bad max", () => {
    expect(() => load("---\nfields:\n  - key: p\n    type: file\n    max: 0\n  - key: p_name\n---\nx")).toThrow(/p_name.*file field|max must/);
  });
});

describe("README example", () => {
  it("parses and renders", () => {
    const readme = readFileSync(`${__dirname}/../README.md`, "utf8");
    const example = readme.match(/```yaml\n([\s\S]*?)```/)![1];
    const t = load(example);
    expect(t.tabs).toEqual(["Basics", "Page"]);
    expect(t.fields.find((f) => f.key === "subject")?.required).toBe(true);
    const prompt = renderPrompt(t, { ...defaultValues(t), subject: "Topology", themes: "Knots\nManifolds" }, [], "d");
    expect(prompt).toBe("A page listing 10 books on Topology.\nThemes:\n- Knots\n- Manifolds\n");
    expect(renderArtifactName(t, { ...defaultValues(t), subject: "Topology" }, "d")).toBe("Topology");
  });
});

describe("parseTemplate", () => {
  it("defaults a select to its first option and checks to none", () => {
    const t = load("---\nfields:\n  - key: a\n    type: select\n    options: [x, y]\n  - key: b\n    type: checks\n    options: [p]\n---\nHi {{a}}");
    expect(defaultValues(t)).toEqual({ a: "x", b: [] });
    expect(t.tabs).toEqual(["Main"]);
    expect(t.name).toBe("T");
  });

  it("lists every problem at once", () => {
    try {
      load("---\nfields:\n  - key: 1bad\n  - key: ok\n    type: colour\n  - key: ok\n  - key: s\n    type: select\n  - key: today\n---\n");
      throw new Error("no error");
    } catch (error) {
      expect(error).toBeInstanceOf(TemplateError);
      const problems = (error as TemplateError).problems.join("\n");
      expect(problems).toMatch(/1bad/);
      expect(problems).toMatch(/type must be/);
      expect(problems).toMatch(/used twice/);
      expect(problems).toMatch(/needs options/);
      expect(problems).toMatch(/reserved/);
      expect(problems).toMatch(/no prompt/);
    }
  });

  it("compares values", () => {
    expect(sameValues({ a: ["x"] }, { a: ["x"] })).toBe(true);
    expect(sameValues({ a: ["x"] }, { a: [] })).toBe(false);
  });
});
