import { execFile } from "node:child_process";
import { join } from "node:path";
import { Engine } from "./engine.js";
import { Memory } from "./memory.js";
import type { MermesConfig } from "./config.js";
import { TaskStore, type Task } from "./tasks.js";

export interface LaneOptions {
  museBin?: string;
  maxAttempts?: number;
}

function workspaceOf(cfg: MermesConfig): string {
  return cfg.workspaceRoot ?? process.cwd();
}

function verifyCommand(cfg: MermesConfig): string {
  return cfg.verify ?? "npm test";
}

async function runVerify(workspace: string, command: string): Promise<{ ok: boolean; output: string }> {
  const output = await new Promise<string>((resolve) => {
    execFile("sh", ["-c", command], { cwd: workspace, timeout: 600_000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      const text = `${stdout ?? ""}${stderr ?? ""}`.trim();
      resolve(`${err !== null ? `exit: ${String(err.message)}\n` : ""}${text}`.trim());
    });
  });
  return { ok: !output.startsWith("exit:"), output: output.slice(-3000) };
}

function buildPrompt(title: string, note: string, workspace: string): string {
  return [
    `Implement the following task in ${workspace}. Keep the change minimal and safe.`,
    `Task: ${title}`,
    ...(note ? [`Context: ${note}`] : []),
    "When done, reply with: files changed, how you verified, and any test evidence.",
  ].join("\n");
}

function reviewPrompt(title: string, workspace: string): string {
  return [
    `Review the changes made for this task in ${workspace}.`,
    `Task: ${title}`,
    "List any blocking issues (bugs, unmet acceptance criteria, security problems).",
    "If there are none, reply with exactly: APPROVED",
  ].join("\n");
}

/** Run one card through the lanes until it lands in Done, Blocked, or back in Ready. */
export async function advanceCard(
  home: string,
  cfg: MermesConfig,
  id: string,
  opts: LaneOptions = {},
): Promise<Task> {
  const store = new TaskStore(home);
  const maxAttempts = opts.maxAttempts ?? 3;
  let task = await store.resolve(id);
  if (task.attempts >= maxAttempts) {
    return store.update(task.id, {
      status: "blocked",
      note: `needs human: ${String(maxAttempts)} failed attempts. ${task.note}`,
    });
  }
  if (task.status === "done" || task.status === "blocked") return task;

  const engine = new Engine({
    config: cfg,
    memory: new Memory(join(home, "memory")),
    ...(opts.museBin === undefined ? {} : { museBin: opts.museBin }),
  });
  await engine.start();
  try {
    for (;;) {
      if (task.status === "backlog") {
        task = await store.setStatus(task.id, "ready");
      }
      if (task.status === "ready") {
        task = await store.setStatus(task.id, task.labels.includes("qa") ? "qa" : "building");
        continue;
      }
      if (task.status === "building") {
        const report = await engine.ask(buildPrompt(task.title, task.note, workspaceOf(cfg)));
        task = await store.update(task.id, { status: "qa", note: report.slice(0, 2000) });
        continue;
      }
      if (task.status === "qa") {
        const result = await runVerify(workspaceOf(cfg), verifyCommand(cfg));
        if (result.ok) {
          task = await store.update(task.id, { status: "review", note: result.output });
        } else {
          return store.bounce(task.id, `qa failed (${verifyCommand(cfg)}): ${result.output}`);
        }
        continue;
      }
      if (task.status === "review") {
        const verdict = await engine.ask(reviewPrompt(task.title, workspaceOf(cfg)));
        if (/APPROVED/.test(verdict)) {
          return store.update(task.id, { status: "done", note: "reviewed ok" });
        }
        return store.bounce(task.id, `review findings: ${verdict.slice(0, 2000)}`);
      }
      return task;
    }
  } finally {
    await engine.close();
  }
}

/** Run every Ready card through the lanes, like `/super-board run`. */
export async function runWave(
  home: string,
  cfg: MermesConfig,
  opts: LaneOptions & { limit?: number } = {},
): Promise<Task[]> {
  const store = new TaskStore(home);
  const ready = (await store.list()).filter((t) => t.status === "ready");
  const maxAttempts = opts.maxAttempts ?? 3;
  const selected = ready.filter((t) => t.attempts < maxAttempts).slice(0, opts.limit ?? ready.length);
  const done: Task[] = [];
  for (const t of selected) {
    done.push(await advanceCard(home, cfg, t.id, opts));
  }
  return done;
}
