import { describe, expect, it } from "vitest";
import { offeredOptions, optionMessage, replyOptions } from "./options";
import type { ConversationItem } from "./transcript";

const asked = [
  "Thanks. That unblocks a few things:",
  "",
  "1. **OTel:** check that a real prod instance has the `otel_enabled` row.",
  "2. **Deploy flake:** check that prod us-west1 picked up the release from",
  "   [Unseen memory chunks](https://example.com/pr/1).",
  "3. [OPAL-6794](https://example.com/OPAL-6794): confirm the IAM bindings.",
  "",
  "All three would be read-only. Which should I start? My pick is #1.",
].join("\n");

describe("replyOptions", () => {
  it("finds the numbered choices of a message that asks which one", () => {
    expect(replyOptions(asked)).toEqual([
      { n: 1, title: "OTel" },
      { n: 2, title: "Deploy flake" },
      { n: 3, title: "OPAL-6794" },
    ]);
  });

  it("leaves a list of steps alone: no question follows it", () => {
    const plan = [
      "I've asked the lookup agent to get the stack running:",
      "",
      "1. Find which services are missing.",
      "2. Pull fresh images, and run `opal-cli up`.",
      "",
      "I'll report what was down.",
    ].join("\n");
    expect(replyOptions(plan)).toBeNull();
  });

  it("wants a question that asks you to choose", () => {
    expect(replyOptions("Ready?\n\n1. One thing\n2. Another thing")).toBeNull();
    // A yes or no under a list of what's left isn't a choice among its items.
    expect(
      replyOptions("Three things are left:\n\n1. Merge\n2. Trust\n\nWant me to start on 2?"),
    ).toBeNull();
    expect(replyOptions("Which one first?\n\n1. One thing\n2. Another thing")).toEqual([
      { n: 1, title: "One thing" },
      { n: 2, title: "Another thing" },
    ]);
  });

  it("wants two to six items, counted from 1", () => {
    expect(replyOptions("1. Only one\n\nWhich?")).toBeNull();
    expect(replyOptions("3. Three\n4. Four\n\nWhich?")).toBeNull();
    const seven = Array.from({ length: 7 }, (_, i) => `${i + 1}. Item ${i + 1}`).join("\n");
    expect(replyOptions(`${seven}\n\nWhich?`)).toBeNull();
  });

  it("takes the last list, and skips code", () => {
    const text = [
      "1. Old one",
      "2. Old two",
      "",
      "```",
      "1. not a choice",
      "2. nor this",
      "```",
      "",
      "1) Ship it now",
      "2) Wait for the review: it lands tomorrow",
      "",
      "Which do you prefer?",
    ].join("\n");
    expect(replyOptions(text)).toEqual([
      { n: 1, title: "Ship it now" },
      { n: 2, title: "Wait for the review" },
    ]);
  });

  it("cuts a long title at a word", () => {
    const long =
      "1. Rewrite the whole ingestion pipeline around the new queue\n2. Keep it\n\nWhich?";
    expect(replyOptions(long)![0]!.title).toBe("Rewrite the whole ingestion pipeline around…");
  });
});

describe("offeredOptions", () => {
  const turn = (text: string, kind = "text"): ConversationItem => ({
    type: "turn",
    key: "t1",
    tsMs: 0,
    messages: [{ n: 1, role: "assistant", kind, text, tool: null, tsMs: 0, attachments: [] }],
  });

  it("offers the last turn's choices", () => {
    expect(offeredOptions([turn(asked)])).toHaveLength(3);
  });

  it("offers nothing once you've answered, or after a tool call", () => {
    const pending: ConversationItem = {
      type: "pending",
      key: "p1",
      pending: { id: 1, text: "1", sentMs: 0, afterN: 0, state: "sending" },
    };
    expect(offeredOptions([turn(asked), pending])).toBeNull();
    expect(offeredOptions([turn(asked, "tool")])).toBeNull();
    expect(offeredOptions([])).toBeNull();
  });
});

describe("optionMessage", () => {
  it("names the choice by number and title", () => {
    expect(optionMessage({ n: 2, title: "Deploy flake" })).toBe("Go with 2: Deploy flake");
  });
});
