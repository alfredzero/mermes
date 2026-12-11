import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Memory } from "../memory.js";

describe("memory", () => {
  it("records and searches turns", async () => {
    const mem = new Memory(mkdtempSync(join(tmpdir(), "mermes-mem-")));
    await mem.record({ sessionId: "s1", turnId: "t1", text: "Q: deploy?\nA: use docker", at: new Date().toISOString() });
    await mem.record({ sessionId: "s1", turnId: "t2", text: "Q: lunch?\nA: tacos", at: new Date().toISOString() });
    const hits = await mem.search("docker deploy");
    assert.equal(hits.length, 1);
    assert.equal(hits[0]?.turnId, "t1");
  });

  it("summarizes past sessions latest-first", async () => {
    const mem = new Memory(mkdtempSync(join(tmpdir(), "mermes-mem-")));
    await mem.record({ sessionId: "s1", turnId: "t1", text: "first", at: "2024-01-01T00:00:00.000Z" });
    await mem.record({ sessionId: "s2", turnId: "t1", text: "second", at: "2024-02-01T00:00:00.000Z" });
    await mem.record({ sessionId: "s1", turnId: "t2", text: "third", at: "2024-03-01T00:00:00.000Z" });
    const sessions = await mem.sessions();
    assert.equal(sessions.length, 2);
    assert.equal(sessions[0]?.sessionId, "s1");
    assert.equal(sessions[0]?.turns, 2);
    assert.equal(sessions[1]?.sessionId, "s2");
  });

  it("stores user facts and builds nudge context", async () => {
    const mem = new Memory(mkdtempSync(join(tmpdir(), "mermes-mem-")));
    await mem.setFact("editor", "vim");
    const facts = await mem.readFacts();
    assert.equal(facts["editor"]?.value, "vim");
    const ctx = await mem.nudgeContext();
    assert.match(ctx, /vim/);
  });
});
