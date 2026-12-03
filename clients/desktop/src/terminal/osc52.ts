// OSC 52: how a program in a terminal sets the clipboard of the machine
// showing it (`ESC ] 52 ; c ; <base64> BEL`, or ending in `ESC \\`). Claude
// Code, tmux, vim and others send it, and it's the only copy that reaches
// this Mac when the agent runs on another machine. ghostty-web 0.4.0 drops
// it, so the session scans the stream for it. Only writes: a program asking
// to read the clipboard (`?`) gets no answer.

import { fromBase64 } from "../api/client";

const ESC = 0x1b;
const BEL = 0x07;
const CAN = 0x18;
const SUB = 0x1a;
const OSC = 0x5d; // ]
const ST = 0x5c; // \ after ESC
const PREFIX = "52;";

/** Longest base64 payload kept; a longer one is dropped whole. */
export const MAX_COPY_BYTES = 1024 * 1024;

/** ground, after ESC, inside an OSC that may be a 52, inside one that isn't. */
type State = "ground" | "escape" | "osc" | "skip";

/** Finds clipboard writes in a PTY stream, split anywhere. */
export class ClipboardScanner {
  private state: State = "ground";
  /** Inside an OSC, the last byte was ESC: `\\` then ends the OSC. */
  private escaped = false;
  /** The OSC so far, one char per byte. */
  private payload = "";

  /** The texts that programs copied in `bytes`, in order. */
  push(bytes: Uint8Array): string[] {
    const copied: string[] = [];
    for (const byte of bytes) {
      if (this.state === "ground") {
        if (byte === ESC) this.state = "escape";
      } else if (this.state === "escape") {
        if (byte === OSC) this.begin();
        else if (byte !== ESC) this.state = "ground";
      } else if (this.escaped) {
        this.escaped = false;
        if (byte === ST) this.end(copied);
        // ESC and anything else abandons the OSC for a new sequence.
        else if (byte === OSC) this.begin();
        else this.state = byte === ESC ? "escape" : "ground";
      } else if (byte === ESC) {
        this.escaped = true;
      } else if (byte === BEL) {
        this.end(copied);
      } else if (byte === CAN || byte === SUB) {
        this.state = "ground";
      } else if (this.state === "osc") {
        const at = this.payload.length;
        const other = at < PREFIX.length && byte !== PREFIX.charCodeAt(at);
        if (other || at > MAX_COPY_BYTES + 64) {
          this.state = "skip";
          this.payload = "";
        } else {
          this.payload += String.fromCharCode(byte);
        }
      }
    }
    return copied;
  }

  private begin(): void {
    this.state = "osc";
    this.escaped = false;
    this.payload = "";
  }

  private end(copied: string[]): void {
    const text = this.state === "osc" ? decode(this.payload) : null;
    if (text) copied.push(text);
    this.state = "ground";
    this.payload = "";
  }
}

/** The text of `52;<selection>;<base64>`, or null for a query, a clear or junk. */
function decode(payload: string): string | null {
  const split = payload.indexOf(";", PREFIX.length);
  if (!payload.startsWith(PREFIX) || split < 0) return null;
  const data = payload.slice(split + 1);
  if (data === "" || data === "?" || data.length > MAX_COPY_BYTES) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(fromBase64(data)) || null;
  } catch {
    return null;
  }
}
