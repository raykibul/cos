// What a workspace changed against its base (docs/daemon.md, "Changes"):
// the files that differ, committed or not, and one file's diff.

import { asObject, bool, list, optNum, optStr, reqStr, str } from "./decode";

/** How a file differs from the base. Open, so a newer daemon's status still shows. */
export type ChangeStatus =
  "added" | "modified" | "deleted" | "renamed" | "untracked" | (string & {});

export interface ChangedFile {
  path: string;
  /** Where a renamed file was. */
  oldPath: string | null;
  status: ChangeStatus;
  /** Lines added and removed; null for a binary file. */
  added: number | null;
  removed: number | null;
}

export interface WorkspaceChanges {
  /** The commit the changes are measured from. */
  base: string;
  /** What that commit is the fork point with: "origin/main", say. */
  baseRef: string;
  branch: string;
  files: ChangedFile[];
  added: number;
  removed: number;
  /** The list was cut: there are more files than it holds. */
  truncated: boolean;
}

export interface FileDiff extends ChangedFile {
  /** The file's unified diff, as git prints it. */
  diff: string;
  /** The diff was cut at the daemon's size cap. */
  truncated: boolean;
}

export function decodeChangedFile(value: unknown): ChangedFile {
  const o = asObject(value, "changed file");
  return {
    path: reqStr(o, "path", "changed file"),
    oldPath: optStr(o.old_path),
    status: str(o.status, "modified"),
    added: optNum(o.added),
    removed: optNum(o.removed),
  };
}

export function decodeChanges(value: unknown): WorkspaceChanges {
  const o = asObject(value, "changes");
  const files = list(o.files, decodeChangedFile);
  const sum = (key: "added" | "removed") => files.reduce((n, file) => n + (file[key] ?? 0), 0);
  return {
    base: str(o.base),
    baseRef: str(o.base_ref),
    branch: str(o.branch),
    files,
    added: optNum(o.added) ?? sum("added"),
    removed: optNum(o.removed) ?? sum("removed"),
    truncated: bool(o.truncated, false),
  };
}

export function decodeFileDiff(value: unknown): FileDiff {
  const o = asObject(value, "diff");
  return { ...decodeChangedFile(o), diff: str(o.diff), truncated: bool(o.truncated, false) };
}
