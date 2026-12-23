import { describe, expect, it } from "vitest";
import { extractHtml, frameHtml, injectFirst, SCROLL_MESSAGE, ZOOM_MESSAGE } from "../src/core/html";
import { baseOf, nextVersion, readVersions, safeName, uniqueName } from "../src/core/artifact";
import { lineDiff } from "../src/core/diff";

describe("lineDiff", () => {
  it("counts and keeps context", () => {
    const before = "a\nb\nc\nd\ne\nf\ng\nh\n";
    const after = "a\nb\nc\nD\ne\nf\ng\nh\nI\n";
    const d = lineDiff(before, after, 1);
    expect([d.added, d.removed]).toEqual([2, 1]);
    expect(d.lines[0].kind).toBe("@");
    expect(d.lines.filter((l) => l.kind === "-").map((l) => l.text)).toEqual(["d"]);
  });

  it("is empty for equal texts", () => {
    expect(lineDiff("x", "x").lines).toEqual([]);
  });
});

const doc = "<!DOCTYPE html>\n<html><body><p>Hi</p></body></html>";

describe("extractHtml", () => {
  it("takes the fenced block", () => {
    expect(extractHtml(`Here:\n\`\`\`html\n${doc}\n\`\`\`\nDone.`).html).toBe(doc);
  });

  it("takes the longest of several fences", () => {
    const reply = "```html\n<p>x</p>\n```\ntext\n```html\n" + doc + "\n```";
    expect(extractHtml(reply).html).toBe(doc);
  });

  it("takes a bare document", () => {
    expect(extractHtml(`Sure! ${doc} Enjoy`).html).toBe(doc);
  });

  it("keeps the whole page when its script contains code fences or </html>", () => {
    const page = '<!DOCTYPE html>\n<html><body><script>\nout.push("```sh");\nout.push("```");\nconst t = `\n```\n`;\nsave("</html>");\n</script></body></html>';
    expect(extractHtml(`Here:\n\`\`\`html\n${page}\n\`\`\`\nDone.`).html).toBe(page);
    expect(extractHtml(page).html).toBe(page);
  });

  it("refuses a page cut inside a script that contains a code fence", () => {
    expect(extractHtml('```html\n<!DOCTYPE html>\n<html><script>\nout.push("```sh");\nout.push("').problem).toMatch(/before <\/html>/);
  });

  it("says why when the document is cut off", () => {
    expect(extractHtml("```html\n<!DOCTYPE html><html><body>").problem).toMatch(/before <\/html>/);
    expect(extractHtml("No code here").problem).toMatch(/no HTML/);
  });
});

describe("artifact names and versions", () => {
  it("cleans names", () => {
    expect(safeName(' a/b: "c" ')).toBe("a b c");
    expect(safeName("...")).toBe("Artifact");
  });

  it("numbers taken names", () => {
    const taken = new Set(["A", "A 2"]);
    expect(uniqueName("A", (n) => taken.has(n))).toBe("A 3");
  });

  it("reads versions in order and skips junk", () => {
    const versions = readVersions([{ version: 2, request: "x" }, "junk", { version: 1, file: "v1.html", seconds: "3" }]);
    expect(versions.map((v) => v.version)).toEqual([1, 2]);
    expect(versions[1].file).toBe("v2.html");
    expect(versions[0].seconds).toBe(3);
    expect(nextVersion(versions)).toBe(3);
  });

  it("compares with the version a change was made from", () => {
    const versions = readVersions([{ version: 1 }, { version: 2 }, { version: 3, base: 1 }]);
    expect(baseOf(versions, versions[2])?.version).toBe(1);
    expect(baseOf(versions, versions[1])?.version).toBe(1);
    expect(baseOf(versions, versions[0])).toBeNull();
  });
});

describe("frameHtml", () => {
  const page = '<!DOCTYPE html><html><head lang="x"><script>use()</script></head><body></body></html>';

  it("puts a script after <head>, else after <html>, else at the start", () => {
    expect(injectFirst('<html><head lang="x"><title>t</title>', "!")).toBe('<html><head lang="x">!<title>t</title>');
    expect(injectFirst("<html><body><header>", "!")).toBe("<html>!<body><header>");
    expect(injectFirst("<p>x</p>", "!")).toBe("!<p>x</p>");
  });

  it("fills the storage before the page's scripts, without letting a value close the script", () => {
    const framed = frameHtml(page, { storage: { k: "</script><b>" } });
    expect(framed).toContain('<head lang="x"><script>');
    expect(framed.indexOf("</script>")).toBeGreaterThan(framed.indexOf("defineProperty"));
    expect(framed).not.toContain("</script><b>");
  });

  it("adds no storage script without storage", () => {
    expect(frameHtml(page)).not.toContain("localStorage");
  });

  it("reports its scrolling and takes the view's, so before and after can move together", () => {
    const framed = frameHtml(page);
    expect(framed.split(`"${SCROLL_MESSAGE}"`)).toHaveLength(3);
    expect(framed).toContain("event.source !== parent");
  });

  it("forwards ctrl+wheel to the view so it can zoom the frame without reloading it", () => {
    const framed = frameHtml(page);
    expect(framed).toContain(`type: "${ZOOM_MESSAGE}"`);
    expect(framed).toMatch(/addEventListener\("wheel"/);
    expect(framed).toContain("ctrlKey");
    expect(framed).toContain("preventDefault()");
    expect(framed).toContain("passive: false");
  });
});
