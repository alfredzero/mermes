import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { FoldedItem } from "@muse-code/sdk";
import { finalAnswerText } from "../engine.js";

function item(kind: string, status: string, text: string, phase?: string): FoldedItem {
  const r: Record<string, unknown> = { kind, status, text };
  if (phase !== undefined) r["messagePhase"] = phase;
  return r as unknown as FoldedItem;
}

describe("finalAnswerText", () => {
  it("picks the last completed non-commentary agent message", () => {
    const items = [
      item("agentMessage", "completed", "thinking out loud", "commentary"),
      item("agentMessage", "completed", "first"),
      item("toolCall", "completed", ""),
      item("agentMessage", "completed", "second"),
    ];
    assert.equal(finalAnswerText(items), "second");
  });

  it("returns undefined with no final answer", () => {
    assert.equal(finalAnswerText([item("agentMessage", "completed", "narr", "commentary")]), undefined);
    assert.equal(finalAnswerText([]), undefined);
  });
});
