// One file's unified diff, as git prints it, read into rows the Changes view
// draws: hunks with line numbers on both sides. Git's own header ("diff
// --git", "index", "---", "+++") is dropped; what it says about the file
// (binary, a mode change) is kept as a note.

export type DiffRow =
  /** "@@ -12,9 +12,12 @@", with what follows it on that line. */
  | { kind: "hunk"; text: string }
  | { kind: "context"; old: number; new: number; text: string }
  | { kind: "added"; new: number; text: string }
  | { kind: "removed"; old: number; text: string }
  /** Something git says in words: "Binary files differ", "No newline at end of file". */
  | { kind: "note"; text: string };

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/;

/** Header lines that say nothing the file's row doesn't. */
const HEADER =
  /^(diff --git |index |--- |\+\+\+ |new file mode |deleted file mode |similarity index |rename from |rename to )/;

export function diffRows(diff: string): DiffRow[] {
  const rows: DiffRow[] = [];
  let old = 0;
  let next = 0;
  let inHunk = false;
  const lines = diff.split("\n");
  // The text ends with a newline, which isn't a line of the file.
  if (lines[lines.length - 1] === "") lines.pop();
  for (const line of lines) {
    const hunk = HUNK.exec(line);
    if (hunk) {
      old = Number(hunk[1]);
      next = Number(hunk[2]);
      inHunk = true;
      rows.push({ kind: "hunk", text: hunk[3]! });
      continue;
    }
    if (!inHunk) {
      if (!HEADER.test(line) && line.trim() !== "") rows.push({ kind: "note", text: note(line) });
      continue;
    }
    const mark = line[0];
    const text = line.slice(1);
    if (mark === "+") rows.push({ kind: "added", new: next++, text });
    else if (mark === "-") rows.push({ kind: "removed", old: old++, text });
    else if (mark === "\\") rows.push({ kind: "note", text: text.trim() });
    else rows.push({ kind: "context", old: old++, new: next++, text });
  }
  return rows;
}

function note(line: string): string {
  return /^Binary files .* differ$/.test(line) ? "Binary file" : line;
}
