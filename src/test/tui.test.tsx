import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { render } from "ink-testing-library";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Engine } from "../engine.js";
import { Memory } from "../memory.js";
import { SkillStore } from "../skills.js";
import { TaskStore } from "../tasks.js";
import { App } from "../tui.js";

const delay = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function stubEngine(): Engine {
  return {
    setApprovalHandler: () => undefined,
    onNotification: () => () => undefined,
    stream: async () => ({
      turnId: "t1",
      finalText: "hi",
      items: [],
      outcome: { kind: "completed" },
    }),
    interruptActive: async () => false,
    close: async () => undefined,
  } as unknown as Engine;
}

describe("tui slash completion", () => {
  it("arrows move the highlight and Enter accepts it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mermes-tui-"));
    const { lastFrame, stdin, unmount } = render(
      <App
        engine={stubEngine()}
        memory={new Memory(join(dir, "memory"))}
        skills={new SkillStore(join(dir, "skills"))}
        tasks={new TaskStore(dir)}
        home={dir}
        config={{}}
        stats={{ workspace: dir, skills: 0, turns: 0 }}
        sessionId="test-session"
        onRestart={() => undefined}
      />,
    );
    try {
      await delay(50);
      stdin.write("/");
      await delay(50);
      let frame = lastFrame() ?? "";
      assert.match(frame, /\/model/, "popup lists /model");
      // Two downs from index 0 (/model) lands on /skills (index 2).
      stdin.write("\u001B[B");
      await delay(50);
      stdin.write("\u001B[B");
      await delay(50);
      stdin.write("\r");
      await delay(50);
      frame = lastFrame() ?? "";
      assert.match(frame, /no skills yet/, `Enter runs the arrow-selected command, got:\n${frame}`);
    } finally {
      unmount();
    }
  });

  it("typing /m and pressing Enter completes /model", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mermes-tui-"));
    const { lastFrame, stdin, unmount } = render(
      <App
        engine={stubEngine()}
        memory={new Memory(join(dir, "memory"))}
        skills={new SkillStore(join(dir, "skills"))}
        tasks={new TaskStore(dir)}
        home={dir}
        config={{}}
        stats={{ workspace: dir, skills: 0, turns: 0 }}
        sessionId="test-session"
        onRestart={() => undefined}
      />,
    );
    try {
      await delay(50);
      stdin.write("/m");
      await delay(50);
      stdin.write("\r");
      await delay(50);
      // /model takes args, so it completes into the composer with a space.
      stdin.write("\r");
      await delay(50);
      const frame = lastFrame() ?? "";
      assert.match(frame, /provider=/, `second Enter submits /model, got:\n${frame}`);
    } finally {
      unmount();
    }
  });

  it("/tasks adds a task and shows the panel", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mermes-tui-"));
    const { lastFrame, stdin, unmount } = render(
      <App
        engine={stubEngine()}
        memory={new Memory(join(dir, "memory"))}
        skills={new SkillStore(join(dir, "skills"))}
        tasks={new TaskStore(dir)}
        home={dir}
        config={{}}
        stats={{ workspace: dir, skills: 0, turns: 0 }}
        sessionId="test-session"
        onRestart={() => undefined}
      />,
    );
    try {
      await delay(50);
      for (const ch of "/tasks add write docs\r") {
        stdin.write(ch);
        await delay(10);
      }
      await delay(500);
      const frame = lastFrame() ?? "";
      assert.match(frame, /added t-/, `add confirms, got:\n${frame}`);
      assert.match(frame, /write docs/, `panel lists the task, got:\n${frame}`);
    } finally {
      unmount();
    }
  });
});
