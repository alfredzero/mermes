import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig, saveConfig, setConfigValue, getConfigValue } from "../config.js";

function tmp(): string {
  return mkdtempSync(join(tmpdir(), "mermes-config-"));
}

describe("config", () => {
  it("round-trips provider/model", async () => {
    const dir = tmp();
    const path = join(dir, "config.json");
    await saveConfig({ providerId: "p", modelId: "m" }, path);
    const cfg = await loadConfig(path);
    assert.equal(cfg.providerId, "p");
    assert.equal(cfg.modelId, "m");
  });

  it("sets and gets keys", async () => {
    const dir = tmp();
    const path = join(dir, "config.json");
    await setConfigValue("model", "m2", path);
    assert.equal(await getConfigValue("model", path), "m2");
    await setConfigValue("provider", "p2", path);
    assert.equal(await getConfigValue("provider", path), "p2");
  });

  it("defaults when missing", async () => {
    const cfg = await loadConfig(join(tmp(), "nope.json"));
    assert.equal(cfg.approvalMode, "normal");
  });
});
