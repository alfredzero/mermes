import { Memory } from "./memory.js";
import type { MermesConfig } from "./config.js";
import { Engine } from "./engine.js";
import type { TaskStore } from "./tasks.js";

export interface SubagentTask {
  prompt: string;
  workspaceRoot?: string;
}

/** Isolated parallel subagents: one engine (client+session) per task. */
export async function runSubagents(
  base: MermesConfig,
  memoryDir: string,
  tasks: SubagentTask[],
  opts: { museBin?: string; limit?: number; tasks?: TaskStore } = {},
): Promise<string[]> {
  const limit = Math.max(1, opts.limit ?? tasks.length);
  const out: string[] = new Array(tasks.length).fill("");
  let next = 0;

  async function worker(): Promise<void> {
    while (next < tasks.length) {
      const i = next++;
      const task = tasks[i];
      if (task === undefined) return;
      const record =
        opts.tasks === undefined
          ? undefined
          : await opts.tasks.add(task.prompt.slice(0, 120), { source: "fanout" });
      if (record !== undefined) await opts.tasks?.setStatus(record.id, "building");
      const engine = new Engine({
        config: {
          ...base,
          ...(task.workspaceRoot === undefined ? {} : { workspaceRoot: task.workspaceRoot }),
        },
        memory: new Memory(memoryDir),
        ...(opts.museBin === undefined ? {} : { museBin: opts.museBin }),
        clientInfo: { name: "mermes_subagent", version: "0.1.0" },
      });
      await engine.start();
      try {
        out[i] = await engine.ask(task.prompt);
        if (record !== undefined) await opts.tasks?.setStatus(record.id, "done");
      } catch (err) {
        if (record !== undefined) await opts.tasks?.setStatus(record.id, "ready");
        throw err;
      } finally {
        await engine.close();
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, () => worker()));
  return out;
}
