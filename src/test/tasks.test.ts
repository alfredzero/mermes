import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TaskStore } from "../tasks.js";

function dir(): string {
  return mkdtempSync(join(tmpdir(), "mermes-tasks-"));
}

describe("tasks", () => {
  it("adds, moves, and removes cards", async () => {
    const store = new TaskStore(dir());
    const a = await store.add("write docs");
    assert.equal(a.status, "ready");
    assert.deepEqual(a.labels, []);
    const moved = await store.setStatus(a.id, "building");
    assert.equal(moved.status, "building");
    assert.equal((await store.list()).length, 1);
    assert.equal(await store.remove(a.id), true);
    assert.equal((await store.list()).length, 0);
  });

  it("resolves unambiguous prefixes and rejects the rest", async () => {
    const store = new TaskStore(dir());
    const a = await store.add("one");
    await assert.rejects(() => store.resolve("nope"), /unknown task/);
    const found = await store.resolve(a.id.slice(0, 6));
    assert.equal(found.id, a.id);
    await assert.rejects(() => store.setStatus(a.id, "bogus" as never), /bad status/);
  });

  it("routes by label and bounces back to ready", async () => {
    const store = new TaskStore(dir());
    const a = await store.add("test login", { labels: ["qa"] });
    assert.deepEqual(a.labels, ["qa"]);
    const labeled = await store.update(a.id, { labels: ["bug"] });
    assert.deepEqual(labeled.labels, ["bug"]);
    const bounced = await store.bounce(a.id, "qa failed: 1 test red");
    assert.equal(bounced.status, "ready");
    assert.equal(bounced.attempts, 1);
    assert.match(bounced.note, /1 test red/);
  });

  it("migrates the legacy three-status model", async () => {
    const d = dir();
    const store = new TaskStore(d);
    writeFileSync(
      store.file(),
      JSON.stringify([
        { id: "t-1", title: "old queued", status: "queued" },
        { id: "t-2", title: "old doing", status: "doing" },
        { id: "t-3", title: "old done", status: "done" },
      ]),
    );
    const tasks = await store.list();
    assert.deepEqual(
      tasks.map((t) => t.status),
      ["ready", "building", "done"],
    );
  });

  it("clears done cards", async () => {
    const store = new TaskStore(dir());
    const a = await store.add("one");
    await store.add("two");
    await store.setStatus(a.id, "done");
    assert.equal(await store.clearDone(), 1);
    assert.equal((await store.list()).length, 1);
  });
});
