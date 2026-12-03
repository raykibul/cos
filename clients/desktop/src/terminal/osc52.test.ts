import { describe, expect, it } from "vitest";
import { toBase64 } from "../api/client";
import { ClipboardScanner, MAX_COPY_BYTES } from "./osc52";

const bytes = (s: string) => new TextEncoder().encode(s);
const b64 = (s: string) => toBase64(bytes(s));
const scan = (...chunks: string[]) => {
  const scanner = new ClipboardScanner();
  return chunks.flatMap((chunk) => scanner.push(bytes(chunk)));
};

describe("ClipboardScanner", () => {
  it("finds a copy ended by BEL or by ESC backslash, among other output", () => {
    expect(scan(`hi\x1b[1m\x1b]52;c;${b64("one")}\x07there\x1b]52;;${b64("two")}\x1b\\`)).toEqual([
      "one",
      "two",
    ]);
  });

  it("decodes UTF-8", () => {
    expect(scan(`\x1b]52;c;${b64("naïve ✓ 日本")}\x07`)).toEqual(["naïve ✓ 日本"]);
  });

  it("finds a copy split anywhere across chunks", () => {
    const whole = `a\x1b]52;c;${b64("split me")}\x1b\\b`;
    for (let at = 1; at < whole.length; at++) {
      expect(scan(whole.slice(0, at), whole.slice(at))).toEqual(["split me"]);
    }
  });

  it("ignores other OSCs, queries, clears and junk", () => {
    expect(scan("\x1b]0;a title 52;c;aGk=\x07")).toEqual([]);
    expect(scan("\x1b]8;;https://example.com\x1b\\link\x1b]8;;\x1b\\")).toEqual([]);
    expect(scan("\x1b]52;c;?\x07")).toEqual([]);
    expect(scan("\x1b]52;c;\x07")).toEqual([]);
    expect(scan("\x1b]52;c;not base64!\x07")).toEqual([]);
    expect(scan(`\x1b]52;c;${toBase64(new Uint8Array([0xff, 0xfe]))}\x07`)).toEqual([]);
    expect(scan(`52;c;${b64("no escape")}\x07`)).toEqual([]);
  });

  it("drops a copy that was cut short, and reads the next one", () => {
    expect(scan(`\x1b]52;c;${b64("lost")}\x18\x1b]52;c;${b64("kept")}\x07`)).toEqual(["kept"]);
    expect(scan(`\x1b]52;c;${b64("lost")}\x1b]52;c;${b64("kept")}\x07`)).toEqual(["kept"]);
    expect(scan(`\x1b]52;c;${b64("lost")}\x1b[0m\x07`)).toEqual([]);
  });

  it("drops a copy over the limit without keeping it in memory", () => {
    const huge = "QUFB".repeat(MAX_COPY_BYTES / 4 + 100);
    expect(scan(`\x1b]52;c;${huge}\x07\x1b]52;c;${b64("after")}\x07`)).toEqual(["after"]);
  });
});
