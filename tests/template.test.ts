import { readdirSync, readFileSync } from "fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import {
  clipText,
  defaultValues,
  missingFields,
  parseTemplate,
  pipelineNameProblem,
  pipelineReady,
  type PipelineSource,
  placeholderTexts,
  promptView,
  renderArtifactName,
  renderPrompt,
  sameValues,
  TemplateError,
} from "../src/core/template";

function load(text: string, path = "Templates/T.md", source?: PipelineSource) {
  const match = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/)!;
  return parseTemplate(path, parse(match[1]) ?? {}, match[2], source);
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

describe("structured options", () => {
  const t = load(
    "---\nfields:\n  - key: topic\n  - key: extras\n    type: checks\n    options:\n      - name: Focus mode\n        text: Explain focus mode in depth.\n      - name: Side notes\n        text: Add side notes.\n        when: Focus mode\n      - Print\n  - key: style\n    type: select\n    options:\n      - Plain\n      - name: Fancy\n        text: Use fancy formatting.\n        when: topic\n---\nHi",
  );

  it("parses plain strings as names and mappings with text and when", () => {
    const plain = load("---\nfields:\n  - key: a\n    type: select\n    options: [x, y]\n---\nHi {{a}}");
    expect(plain.fields[0].options).toEqual([
      { name: "x", text: "", when: "" },
      { name: "y", text: "", when: "" },
    ]);
    expect(t.fields[1].options).toEqual([
      { name: "Focus mode", text: "Explain focus mode in depth.", when: "" },
      { name: "Side notes", text: "Add side notes.", when: "Focus mode" },
      { name: "Print", text: "", when: "" },
    ]);
    expect(defaultValues(t).style).toBe("Plain");
  });

  it("refuses a when that names no option of the field or another field's key", () => {
    expect(() => load("---\nfields:\n  - key: a\n    type: checks\n    options:\n      - name: x\n        when: Nope\n---\nHi")).toThrow(/when/);
    expect(() => load("---\nfields:\n  - key: a\n    type: checks\n    options:\n      - name: x\n        when: a\n---\nHi")).toThrow(/when/);
  });

  it("lists key_texts for checked options with text, dropping options whose when fails", () => {
    const on = promptView(t, { topic: "", extras: ["Focus mode", "Side notes", "Print"], style: "Plain" }, [], "d");
    expect(on.extras).toEqual(["Focus mode", "Side notes", "Print"]);
    expect(on.extras_texts).toEqual(["Explain focus mode in depth.", "Add side notes."]);
    const off = promptView(t, { topic: "", extras: ["Side notes", "Print"], style: "Plain" }, [], "d");
    expect(off.extras).toEqual(["Print"]);
    expect(off.extras_texts).toEqual([]);
  });

  it("gives a select its key_text, and treats a selected option whose when fails as unselected", () => {
    const on = promptView(t, { topic: "Knots", extras: [], style: "Fancy" }, [], "d");
    expect(on.style).toBe("Fancy");
    expect(on.style_text).toBe("Use fancy formatting.");
    const off = promptView(t, { topic: "", extras: [], style: "Fancy" }, [], "d");
    expect(off.style).toBe("");
    expect(off.style_text).toBe("");
  });
});

describe("pipeline", () => {
  it("parses a valid 3-step pipeline with derived file names", () => {
    const t = load(
      "---\npipeline:\n  - name: Gather requirements\n    prompt: Collect everything the page must contain.\n  - name: Plan the layout\n    prompt: Sketch the page structure.\n  - name: Build\n    prompt: Produce the whole page in one html block.\n---\nHi",
    );
    expect(t.pipeline).toEqual([
      { name: "Gather requirements", prompt: "Collect everything the page must contain.", file: "step-1-gather-requirements.md" },
      { name: "Plan the layout", prompt: "Sketch the page structure.", file: "step-2-plan-the-layout.md" },
      { name: "Build", prompt: "Produce the whole page in one html block.", file: "step-3-build.md" },
    ]);
  });

  const source: PipelineSource = {
    pipelines: [
      { name: "Standard", steps: [{ name: "Plan", prompt: "Plan it." }, { name: "Build", prompt: "Build it." }] },
      { name: "Paper", steps: [{ name: "Research", prompt: "Research it." }, { name: "Write", prompt: "Write it." }] },
    ],
    defaultPipeline: "Standard",
  };

  it("leaves pipeline absent when not defined and no default is set", () => {
    const t = load("---\nfields:\n  - key: a\n---\nHi {{a}}");
    expect(t.pipeline).toBeUndefined();
  });

  it("uses the default pipeline when the key is absent", () => {
    const t = load("---\nfields:\n  - key: a\n---\nHi {{a}}", "Templates/T.md", source);
    expect(t.pipeline).toEqual([
      { name: "Plan", prompt: "Plan it.", file: "step-1-plan.md" },
      { name: "Build", prompt: "Build it.", file: "step-2-build.md" },
    ]);
  });

  it('resolves "none", "default" and a named pipeline', () => {
    expect(load("---\npipeline: none\n---\nHi", "T.md", source).pipeline).toBeUndefined();
    expect(load("---\npipeline: default\n---\nHi", "T.md", source).pipeline?.map((s) => s.name)).toEqual(["Plan", "Build"]);
    expect(load("---\npipeline: Paper\n---\nHi", "T.md", source).pipeline?.map((s) => s.name)).toEqual(["Research", "Write"]);
  });

  it("rejects an unknown pipeline name", () => {
    expect(() => load("---\npipeline: not-a-list\n---\nHi", "T.md", source)).toThrow(/pipeline "not-a-list" is not among the pipelines/);
  });

  it('takes "default" as no pipeline when the default setting is No pipeline', () => {
    expect(load("---\npipeline: default\n---\nHi").pipeline).toBeUndefined();
  });

  it("refuses reserved and taken pipeline names, and spots incomplete pipelines", () => {
    expect(pipelineNameProblem("none", [])).toMatch(/reserved/);
    expect(pipelineNameProblem("Mine", ["Mine"])).toMatch(/already exists/);
    expect(pipelineNameProblem("Mine", ["Other"])).toBe("");
    const step = { name: "A", prompt: "a" };
    expect([[step], [step, { name: "B", prompt: "" }], [step, step]].map(pipelineReady)).toEqual([false, false, true]);
  });

  it("rejects a pipeline that is neither a name nor a list", () => {
    expect(() => load("---\npipeline: 42\n---\nHi")).toThrow(/pipeline must be a list of steps/);
  });

  it("parses the html flag on a step", () => {
    const t = load("---\npipeline:\n  - name: Build\n    prompt: Make it.\n    html: true\n  - name: Review\n    prompt: Check it.\n---\nHi");
    expect(t.pipeline?.[0].html).toBe(true);
    expect(t.pipeline?.[1].html).toBeUndefined();
  });

  it("rejects a named pipeline whose steps are broken", () => {
    const bad: PipelineSource = { pipelines: [{ name: "Bad", steps: [{ name: "First", prompt: "Do it." }, { name: "Second", prompt: "" }] }], defaultPipeline: "" };
    expect(() => load("---\npipeline: Bad\n---\nHi", "T.md", bad)).toThrow(/prompt is empty/);
  });

  it("rejects a single-step pipeline", () => {
    expect(() => load("---\npipeline:\n  - name: Build\n    prompt: Make the page.\n---\nHi")).toThrow(/at least 2 steps/);
  });

  it("rejects steps with missing name or prompt", () => {
    expect(() => load(`---
pipeline:
  - prompt: Do something.
  - name: Build
    prompt: Make the page.
---
Hi`)).toThrow(/name is empty/);
    expect(() => load(`---
pipeline:
  - name: Gather
  - name: Build
    prompt: Make the page.
---
Hi`)).toThrow(/prompt is empty/);
  });

  it("gives same-named steps different file names via the index", () => {
    const t = load("---\npipeline:\n  - name: Build\n    prompt: First.\n  - name: Build\n    prompt: Second.\n---\nHi");
    expect(t.pipeline?.[0].file).toBe("step-1-build.md");
    expect(t.pipeline?.[1].file).toBe("step-2-build.md");
  });

  it("rejects non-mapping steps", () => {
    expect(() => load("---\npipeline:\n  - just a string\n  - name: Build\n    prompt: Make the page.\n---\nHi")).toThrow(/not a mapping/);
  });
});
