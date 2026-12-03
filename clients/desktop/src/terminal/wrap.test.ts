import { describe, expect, it } from "vitest";
import { type Grid, joinsNext, linksOnRow, selectionText } from "./wrap";

/**
 * A grid `cols` wide from lines of text: a line longer than that wraps, as
 * a terminal would. The first `scrollback` rows are scrollback, which
 * keeps no wrap flags.
 */
function grid(cols: number, lines: string[], scrollback = 0): Grid {
  const rows: { cells: string[]; continues: boolean }[] = [];
  for (const line of lines) {
    const units = [...line];
    for (let from = 0; from === 0 || from < units.length; from += cols) {
      const cells = units.slice(from, from + cols);
      while (cells.length < cols) cells.push(" ");
      rows.push({ cells, continues: from > 0 });
    }
  }
  return {
    rows: rows.length,
    screenStart: scrollback,
    cells: (y) => rows[y]?.cells ?? null,
    continues: (y) => y >= scrollback && (rows[y]?.continues ?? false),
  };
}

const url =
  "https://accounts.example.com/o/oauth2/auth?response_type=code&client_id=325&scope=openid+email";

describe("selectionText", () => {
  it("joins the rows of a wrapped line and breaks between lines", () => {
    const g = grid(20, ["Go to the link:", "", `    ${url}`, "", "Once finished"]);
    const last = g.rows - 1;
    expect(selectionText(g, { x: 0, y: 0 }, { x: 19, y: last })).toBe(
      `Go to the link:\n\n    ${url}\n\nOnce finished`,
    );
  });

  it("takes part of the first and last rows", () => {
    const g = grid(20, [`    ${url}`]);
    expect(selectionText(g, { x: 4, y: 0 }, { x: 3, y: 1 })).toBe(url.slice(0, 20));
    expect(selectionText(g, { x: 4, y: 0 }, { x: 19, y: g.rows - 1 })).toBe(url);
  });

  it("keeps a full-width row of the screen apart from the next line", () => {
    const g = grid(10, ["│ a box  │", "│ again  │"]);
    expect(selectionText(g, { x: 0, y: 0 }, { x: 9, y: 1 })).toBe("│ a box  │\n│ again  │");
  });

  it("skips the second half of a wide character", () => {
    const g: Grid = {
      rows: 1,
      screenStart: 0,
      cells: () => ["日", "", "本", "", " ", " "],
      continues: () => false,
    };
    expect(selectionText(g, { x: 0, y: 0 }, { x: 5, y: 0 })).toBe("日本");
  });
});

describe("joinsNext", () => {
  it("goes by the wrap flag on the screen, and by a filled row in the scrollback", () => {
    // Rows 0 to 2 are scrollback; the URL wraps over rows 1 to 5.
    const g = grid(20, ["short", url, "after"], 3);
    expect(joinsNext(g, 0)).toBe(false);
    expect(joinsNext(g, 1)).toBe(true);
    // The last scrollback row: the screen's first row says it goes on.
    expect(joinsNext(g, 2)).toBe(true);
    expect(joinsNext(g, 3)).toBe(true);
    expect(joinsNext(g, g.rows - 2)).toBe(false);
    expect(joinsNext(g, g.rows - 1)).toBe(false);
  });
});

describe("linksOnRow", () => {
  it("finds a whole URL from any row it wraps over", () => {
    const g = grid(20, ["Go to the link:", `    ${url}`, "Once finished"]);
    const rows = Math.ceil((url.length + 4) / 20);
    for (let y = 1; y <= rows; y++) {
      expect(linksOnRow(g, y)).toEqual([
        { text: url, start: { x: 4, y: 1 }, end: { x: (url.length + 4 - 1) % 20, y: rows } },
      ]);
    }
    expect(linksOnRow(g, 0)).toEqual([]);
    expect(linksOnRow(g, rows + 1)).toEqual([]);
  });

  it("finds each link on a row, without the punctuation after it", () => {
    const g = grid(80, [
      "see https://a.example/x, then (http://b.example/y?z=1). mailto:me@c.example!",
    ]);
    expect(linksOnRow(g, 0).map((link) => link.text)).toEqual([
      "https://a.example/x",
      "http://b.example/y?z=1",
      "mailto:me@c.example",
    ]);
    expect(linksOnRow(g, 0)[0]).toMatchObject({ start: { x: 4, y: 0 }, end: { x: 22, y: 0 } });
  });

  it("doesn't join a URL to the next line, and ignores other schemes", () => {
    const g = grid(20, ["https://a.example/ab", "cdef file:///etc/hosts"]);
    expect(linksOnRow(g, 0).map((link) => link.text)).toEqual(["https://a.example/ab"]);
    expect(linksOnRow(g, 1)).toEqual([]);
  });

  it("places a link after a wide character by its cells", () => {
    const g: Grid = {
      rows: 1,
      screenStart: 0,
      cells: () => ["日", "", " ", ..."https://a.example/"],
      continues: () => false,
    };
    expect(linksOnRow(g, 0)).toEqual([
      { text: "https://a.example/", start: { x: 3, y: 0 }, end: { x: 20, y: 0 } },
    ]);
  });
});
