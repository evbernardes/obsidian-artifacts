// Line changes between two versions of a page.
import { structuredPatch } from "diff";

export interface DiffLine {
  /** "@" starts a hunk, then " " same, "+" added, "-" removed. */
  kind: " " | "+" | "-" | "@";
  text: string;
}

export interface LineDiff {
  lines: DiffLine[];
  added: number;
  removed: number;
}

export function lineDiff(before: string, after: string, context = 3): LineDiff {
  const patch = structuredPatch("before", "after", before, after, "", "", { context });
  const result: LineDiff = { lines: [], added: 0, removed: 0 };
  for (const hunk of patch.hunks) {
    result.lines.push({ kind: "@", text: `Lines ${hunk.oldStart}–${hunk.oldStart + Math.max(hunk.oldLines - 1, 0)} → ${hunk.newStart}–${hunk.newStart + Math.max(hunk.newLines - 1, 0)}` });
    for (const line of hunk.lines) {
      const kind = line[0] as DiffLine["kind"];
      if (kind !== " " && kind !== "+" && kind !== "-") continue; // "\ No newline at end of file"
      if (kind === "+") result.added++;
      if (kind === "-") result.removed++;
      result.lines.push({ kind, text: line.slice(1) });
    }
  }
  return result;
}
