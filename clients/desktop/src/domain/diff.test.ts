import { describe, expect, it } from "vitest";
import { diffRows } from "./diff";

describe("diffRows", () => {
  it("numbers each side of a hunk and drops git's header", () => {
    const diff = [
      "diff --git a/a.ts b/a.ts",
      "index 3f2c9a1..8d4e0b7 100644",
      "--- a/a.ts",
      "+++ b/a.ts",
      "@@ -12,4 +12,5 @@ export function refresh() {",
      "   const now = Date.now();",
      "-  if (expired) {",
      "+  // Refresh early.",
      "+  if (soon) {",
      "     return session;",
      "",
    ].join("\n");
    expect(diffRows(diff)).toEqual([
      { kind: "hunk", text: "export function refresh() {" },
      { kind: "context", old: 12, new: 12, text: "  const now = Date.now();" },
      { kind: "removed", old: 13, text: "  if (expired) {" },
      { kind: "added", new: 13, text: "  // Refresh early." },
      { kind: "added", new: 14, text: "  if (soon) {" },
      { kind: "context", old: 14, new: 15, text: "    return session;" },
    ]);
  });

  it("starts each hunk at its own lines", () => {
    const rows = diffRows("@@ -1 +1 @@\n-a\n+b\n@@ -40,2 +40,3 @@\n x\n+y\n");
    expect(rows.at(-1)).toEqual({ kind: "added", new: 41, text: "y" });
    expect(rows.filter((row) => row.kind === "hunk")).toHaveLength(2);
  });

  it("keeps what git says in words", () => {
    expect(
      diffRows(
        "diff --git a/x.png b/x.png\nnew file mode 100644\nBinary files /dev/null and b/x.png differ\n",
      ),
    ).toEqual([{ kind: "note", text: "Binary file" }]);
    expect(diffRows("@@ -1 +1 @@\n-a\n+b\n\\ No newline at end of file\n").at(-1)).toEqual({
      kind: "note",
      text: "No newline at end of file",
    });
  });

  it("keeps an empty line of the file, and gives nothing for no diff", () => {
    expect(diffRows("@@ -1,2 +1,2 @@\n \n-a\n+b\n")[1]).toEqual({
      kind: "context",
      old: 1,
      new: 1,
      text: "",
    });
    expect(diffRows("")).toEqual([]);
  });
});
