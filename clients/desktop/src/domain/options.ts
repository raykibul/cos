// The choices a message ends on. When the chief (or an agent's Claude) lists
// numbered options and asks which one, the page offers them as buttons, so
// answering is one click instead of typing "1".

import type { ConversationItem } from "./transcript";

/** One numbered choice of a message. */
export interface Option {
  n: number;
  /** A few words naming it: its bold lead, or its first clause. */
  title: string;
}

/** The longest a button's title gets. */
const TITLE_CHARS = 44;

const ITEM = /^ {0,3}(\d{1,2})[.)]\s+(\S.*)$/;

/** Markdown marks off, links as their text. */
function plain(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function titleOf(item: string): string {
  const bold = /^\*\*(.+?)\*\*/.exec(item);
  const lead = bold ? bold[1]! : (/^(.+?)(?::\s|\.\s| - | — |$)/.exec(item)?.[1] ?? item);
  const text = plain(lead).replace(/[:.,;]+$/, "");
  if (text.length <= TITLE_CHARS) return text;
  const cut = text.slice(0, TITLE_CHARS);
  const space = cut.lastIndexOf(" ");
  return `${(space > TITLE_CHARS * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** A question that asks you to choose: "Which should I start?", "Do you prefer…?". */
const CHOICE = /\b(which|pick|choose|prefer|options?)\b[^.?!\n]*\?/i;

/**
 * The options a message offers: its last numbered list, counting from 1,
 * with two to six items, when it asks which one, after the list or in the
 * line that leads into it. A list of steps is a plan, and "want me to start?"
 * under a list is a yes or no, so those give null.
 */
export function replyOptions(text: string): Option[] | null {
  const lines = text.split("\n");
  let options: Option[] = [];
  let first = 0;
  let begun = 0;
  let end = -1;
  let current: Option[] = [];
  let fenced = false;
  lines.forEach((line, index) => {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    if (fenced) return;
    const match = ITEM.exec(line);
    if (!match) return;
    const n = Number(match[1]);
    if (n === 1) {
      current = [];
      begun = index;
    } else if (n !== current.length + 1) {
      current = [];
      return;
    }
    current.push({ n, title: titleOf(match[2]!) });
    if (current.length >= 2) {
      options = current;
      first = begun;
      end = index;
    }
  });
  if (options.length < 2 || options.length > 6) return null;
  if (options.some((option) => option.title === "")) return null;
  // What follows the list, past the last item's own wrapped lines.
  let start = end + 1;
  while (start < lines.length && /^\s{2,}\S/.test(lines[start]!)) start++;
  if (CHOICE.test(lines.slice(start).join("\n"))) return options;
  const lead = lines
    .slice(0, first)
    .reverse()
    .find((line) => line.trim() !== "");
  return lead !== undefined && CHOICE.test(lead) ? options : null;
}

/** What a click on an option sends. */
export function optionMessage(option: Option): string {
  return `Go with ${option.n}: ${option.title}`;
}

/**
 * The options to offer under a conversation: those of its last message, when
 * that is the other side's text and nothing of yours is on its way.
 */
export function offeredOptions(items: ConversationItem[]): Option[] | null {
  const last = items[items.length - 1];
  if (!last || last.type !== "turn") return null;
  const message = last.messages[last.messages.length - 1];
  if (!message || message.kind === "tool") return null;
  return replyOptions(message.text);
}
