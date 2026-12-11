import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SkillStore } from "../skills.js";

describe("skills", () => {
  it("creates and improves a skill", async () => {
    const store = new SkillStore(mkdtempSync(join(tmpdir(), "mermes-skills-")));
    const created = await store.create("deploy", "how to deploy", "Run the script.");
    assert.equal(created.version, 1);
    const improved = await store.improve("deploy", "Always dry-run first.");
    assert.equal(improved.version, 2);
    assert.match(improved.body, /dry-run/);
    assert.deepEqual(await store.list(), ["deploy"]);
  });

  it("throws on unknown skill", async () => {
    const store = new SkillStore(mkdtempSync(join(tmpdir(), "mermes-skills-")));
    await assert.rejects(() => store.improve("missing", "x"), /unknown skill/);
  });
});
