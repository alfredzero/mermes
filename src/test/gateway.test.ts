import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ConsoleTransport, Gateway, StubTransport } from "../gateway.js";
import { backendFromEnv } from "../backends.js";

describe("gateway", () => {
  it("routes messages across transports", async () => {
    const gateway = new Gateway();
    const consoleT = new ConsoleTransport();
    const tg = new StubTransport("telegram");
    gateway.add(consoleT);
    gateway.add(tg);
    const seen: string[] = [];
    gateway.onMessage((msg) => seen.push(`${msg.platform}:${msg.text}`));
    tg.inject("alice", "hello");
    assert.deepEqual(seen, ["telegram:hello"]);
    assert.deepEqual(gateway.platforms().sort(), ["console", "telegram"]);
  });
});

describe("backends", () => {
  it("selects local by default", () => {
    assert.equal(backendFromEnv({}).kind, "local");
    assert.equal(backendFromEnv({ MERMES_BACKEND: "docker" }).kind, "docker");
  });
});
