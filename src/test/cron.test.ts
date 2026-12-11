import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CronStore, parseEvery } from "../cron.js";

describe("cron", () => {
  it("parses intervals", () => {
    assert.equal(parseEvery("45s"), 45000);
    assert.equal(parseEvery("30m"), 1800000);
    assert.equal(parseEvery("2h"), 7200000);
    assert.equal(parseEvery("1d"), 86400000);
    assert.throws(() => parseEvery("weekly"), /bad interval/);
  });

  it("adds, lists, removes jobs", async () => {
    const store = new CronStore(mkdtempSync(join(tmpdir(), "mermes-cron-")));
    const job = await store.add(60000, "summarize inbox", "console");
    assert.equal((await store.list()).length, 1);
    assert.equal(await store.remove(job.id), true);
    assert.equal(await store.remove(job.id), false);
  });
});
