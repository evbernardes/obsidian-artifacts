// What an artifact's note records, and the naming rules for its files.
import type { FormValues } from "./template";

export interface ArtifactVersion {
  version: number;
  file: string;
  created: string;
  /** What was asked: "Generated", "Imported", or the chat request. */
  request: string;
  /** The version the change was made from. */
  base?: number;
  connection?: string;
  model?: string;
  seconds?: number;
}

export interface ArtifactMeta {
  /** Path of the artifact's note. */
  path: string;
  folder: string;
  name: string;
  /** The folder the side pane groups the artifact under, "a/b" for nested; absent means the root. */
  group?: string;
  template: string;
  source: string;
  created: string;
  versions: ArtifactVersion[];
  /** The version the artifact opens at; absent means the latest. */
  head?: number;
  /** Listed by the local network server. */
  shared: boolean;
}

export interface NewArtifact {
  name: string;
  template: string;
  source: string;
  html: string;
  request: string;
  values?: FormValues;
  prompt?: string;
  connection?: string;
  model?: string;
  seconds?: number;
}

/** A file or folder name Obsidian and every OS accept. */
export function safeName(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "");
  return cleaned.slice(0, 120).trim() || "Artifact";
}

export function uniqueName(name: string, taken: (candidate: string) => boolean): string {
  const base = safeName(name);
  if (!taken(base)) return base;
  for (let i = 2; ; i++) {
    const candidate = `${base} ${i}`;
    if (!taken(candidate)) return candidate;
  }
}

export function versionFile(version: number): string {
  return `v${version}.html`;
}

/** The version a version is compared with: the one it was made from, else the one before; a deleted base falls back to the one before. */
export function baseOf(versions: ArtifactVersion[], version: ArtifactVersion): ArtifactVersion | null {
  const before = versions.filter((v) => v.version < version.version);
  const fallback = before[before.length - 1] ?? null;
  if (version.base === undefined) return fallback;
  return versions.find((v) => v.version === version.base) ?? fallback;
}

/** The version the artifact opens at: the recorded head when it still exists, else the latest. */
export function headOf(versions: ArtifactVersion[], head?: number): ArtifactVersion | null {
  const found = head === undefined ? undefined : versions.find((v) => v.version === head);
  return found ?? versions[versions.length - 1] ?? null;
}

export function nextVersion(versions: ArtifactVersion[]): number {
  return versions.reduce((max, v) => Math.max(max, v.version), 0) + 1;
}

/** The versions as the note's frontmatter holds them, cleaned and in order. */
export function readVersions(raw: unknown): ArtifactVersion[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((v): v is Record<string, unknown> => typeof v === "object" && v !== null && Number.isInteger(Number(v.version)))
    .map((v) => {
      const version = Number(v.version);
      const out: ArtifactVersion = {
        version,
        file: String(v.file ?? versionFile(version)),
        created: String(v.created ?? ""),
        request: String(v.request ?? ""),
      };
      if (Number.isInteger(Number(v.base)) && v.base !== null && v.base !== undefined) out.base = Number(v.base);
      if (v.connection) out.connection = String(v.connection);
      if (v.model) out.model = String(v.model);
      if (v.seconds !== undefined) out.seconds = Number(v.seconds);
      return out;
    })
    .sort((a, b) => a.version - b.version);
}
