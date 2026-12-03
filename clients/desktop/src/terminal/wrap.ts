// Lines the terminal wrapped. A long line (an OAuth URL, say) fills several
// rows, and ghostty-web 0.4.0 treats each row alone: copying puts a line
// break at every row's end, and a URL is only a link up to the edge. These
// read the rows as the lines they are, for copying and for links.

/** The terminal's rows: the scrollback first, then the screen. */
export interface Grid {
  readonly rows: number;
  /** The screen's first row; the rows before it are scrollback. */
  readonly screenStart: number;
  /**
   * A row's text, one string per column: " " for a blank, "" for the second
   * half of a wide character. null when there's no such row.
   */
  cells(y: number): string[] | null;
  /** Whether a row of the screen goes on from the row above. Scrollback rows don't know. */
  continues(y: number): boolean;
}

export interface Cell {
  x: number;
  y: number;
}

/**
 * Whether row `y` and the next are one wrapped line. The screen knows; in
 * the scrollback, a row filled to its last column is taken to go on.
 */
export function joinsNext(grid: Grid, y: number): boolean {
  const next = y + 1;
  if (y < 0 || next >= grid.rows) return false;
  if (next >= grid.screenStart) return grid.continues(next);
  const cells = grid.cells(y);
  return cells !== null && cells.length > 0 && cells[cells.length - 1] !== " ";
}

/**
 * The text from `start` to `end` (both included, in order). Rows of one
 * wrapped line join with nothing between; other rows lose their trailing
 * blanks and end in a line break.
 */
export function selectionText(grid: Grid, start: Cell, end: Cell): string {
  let text = "";
  for (let y = start.y; y <= end.y; y++) {
    const cells = grid.cells(y) ?? [];
    const from = y === start.y ? start.x : 0;
    const to = y === end.y ? end.x : cells.length - 1;
    const row = cells.slice(from, to + 1).join("");
    const joined = y < end.y && joinsNext(grid, y);
    text += joined ? row : row.trimEnd();
    if (y < end.y && !joined) text += "\n";
  }
  return text;
}

export interface FoundLink {
  text: string;
  /** Its first and last cell; they can be on different rows. */
  start: Cell;
  end: Cell;
}

/** Web and mail links: what the app opens. */
const LINK = /(?:https?:\/\/|mailto:)[\w\-.~:/?#@!$&*+,;=%]+/gi;
const TRAILING = /[.,;:!?]+$/;
/** How many rows above and below `y` one wrapped line is followed. */
const MAX_SPAN = 40;

/** The links on row `y`, each whole, however many rows it wraps over. */
export function linksOnRow(grid: Grid, y: number): FoundLink[] {
  if (y < 0 || y >= grid.rows) return [];
  let first = y;
  while (first > 0 && y - first < MAX_SPAN && joinsNext(grid, first - 1)) first--;
  let last = y;
  while (last - y < MAX_SPAN && joinsNext(grid, last)) last++;

  // The line's text, and the cell each UTF-16 unit of it sits in.
  let line = "";
  const at: Cell[] = [];
  for (let row = first; row <= last; row++) {
    (grid.cells(row) ?? []).forEach((cell, x) => {
      line += cell;
      for (let unit = 0; unit < cell.length; unit++) at.push({ x, y: row });
    });
  }

  const links: FoundLink[] = [];
  for (const match of line.matchAll(LINK)) {
    const text = match[0].replace(TRAILING, "");
    const start = at[match.index];
    const end = at[match.index + text.length - 1];
    if (text.length <= 8 || !start || !end) continue;
    if (start.y <= y && y <= end.y) links.push({ text, start, end });
  }
  return links;
}
