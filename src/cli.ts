import { createInterface } from "node:readline";
import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { getConfigValue, loadConfig, saveConfig, setConfigValue } from "./config.js";
import { Memory } from "./memory.js";
import { SkillStore } from "./skills.js";
import { Engine } from "./engine.js";
import { CronStore, parseEvery } from "./cron.js";
import { LANES, TaskStore, type Task, type TaskStatus } from "./tasks.js";
import { ConsoleTransport, Gateway, StubTransport } from "./gateway.js";
import { backendFromEnv } from "./backends.js";
import { runSubagents } from "./subagents.js";

function home(): string {
  return join(homedir(), ".mermes");
}

function usage(): string {
  return [
    "mermes — hermes-agent recreated on @muse-code/sdk",
    "",
    "  --project <dir>         scope memory/skills/tasks/cron to <dir>/.mermes",
    "",
    "  mermes                  TUI (TTY) or line chat (piped); chat --repl forces line mode",
    "  mermes model            show provider/model",
    "  mermes model <p> <m>    set provider and model",
    "  mermes tools            show tool policy",
    "  mermes config get <key> / set <key> <value>",
    "  mermes gateway          start the messaging gateway (console)",
    "  mermes cron add <every> <prompt>   e.g. cron add 30m \"summarize inbox\"",
    "  mermes cron list | cron rm <id>",
    "  mermes tasks add <title> | list | move <id> <status> | done <id> | rm <id>",
    "  mermes run <id>         run one card Ready→Done through build/QA/review",
    "  mermes wave [--limit=N] run every Ready card",
    "  mermes web [port]       kanban board (default http://127.0.0.1:3939)",
    "  mermes skills           list learned skills",
    "  mermes sessions         list past sessions (resume with --resume <id>)",
    "  mermes recall <query>   search past sessions",
    "  mermes fanout <p...>    run one subagent per prompt",
    "  mermes setup | doctor",
  ].join("\n");
}

async function chat(
  override?: { workspaceRoot?: string },
  dir = home(),
  resumeId?: string,
): Promise<void> {
  const cfg = { ...(await loadConfig()), ...override };
  const memory = new Memory(join(dir, "memory"));
  let engine = new Engine({ config: cfg, memory });
  const sessionId = resumeId === undefined ? await engine.start() : await engine.resume(resumeId);
  process.stdout.write(
    `mermes ready (${resumeId === undefined ? "session" : "resumed"} ${sessionId}). /quit to exit.\n`,
  );
  const rl = createInterface({ input: process.stdin, output: process.stdout, prompt: "> " });
  rl.prompt();
  for await (const line of rl) {
    const text = line.trim();
    if (text === "/quit" || text === "/exit") break;
    if (text.length === 0) {
      rl.prompt();
      continue;
    }
    if (text.startsWith("/model ")) {
      const [, providerId, modelId] = text.split(/\s+/);
      const next = { ...cfg, providerId, modelId };
      await saveConfig(next);
      process.stdout.write(`provider=${providerId ?? ""} model=${modelId ?? ""} (applies to next session)\n`);
      rl.prompt();
      continue;
    }
    if (text.startsWith("/recall ")) {
      const hits = await memory.search(text.slice(8));
      process.stdout.write(hits.length === 0 ? "(no matches)\n" : `${hits.map((h) => `- ${h.text.slice(0, 200)}`).join("\n")}\n`);
      rl.prompt();
      continue;
    }
    if (text === "/sessions" || text.startsWith("/sessions ")) {
      const list = await memory.sessions();
      process.stdout.write(
        list.length === 0
          ? "no past sessions\n"
          : `${list.map((s) => `${s.sessionId} turns:${s.turns} ${s.lastAt}\n  ${s.preview}`).join("\n")}\n`,
      );
      rl.prompt();
      continue;
    }
    if (text.startsWith("/resume ")) {
      const id = text.slice("/resume ".length).trim();
      if (id) {
        await engine.close();
        engine = new Engine({ config: cfg, memory });
        const sid = await engine.resume(id).catch((err: unknown) => {
          process.stdout.write(`${String((err as Error).message ?? err)}\n`);
          return undefined;
        });
        if (sid !== undefined) process.stdout.write(`resumed ${sid}\n`);
      }
      rl.prompt();
      continue;
    }
    if (text === "/tasks" || text.startsWith("/tasks ")) {
      const tasks = new TaskStore(dir);
      const [op, ...targs] = text.split(/\s+/).slice(1);
      if (op === undefined || op === "list") {
        const all = await tasks.list();
        process.stdout.write(all.length === 0 ? "no tasks\n" : `${all.map((t) => `[${t.status}] ${t.id} ${t.title}`).join("\n")}\n`);
      } else if (op === "add" && targs.length > 0) {
        process.stdout.write(`${(await tasks.add(targs.join(" "))).id}\n`);
      } else if (op === "label" && targs[0] !== undefined) {
        await tasks
          .update(targs[0], { labels: targs.slice(1) })
          .then((t) => process.stdout.write(`[${t.labels.join(",")}] ${t.id} ${t.title}\n`))
          .catch((err: unknown) => process.stdout.write(`${String((err as Error).message ?? err)}\n`));
      } else if (op === "retitle" && targs[0] !== undefined && targs.length > 1) {
        await tasks
          .update(targs[0], { title: targs.slice(1).join(" ") })
          .then((t) => process.stdout.write(`${t.id} ${t.title}\n`))
          .catch((err: unknown) => process.stdout.write(`${String((err as Error).message ?? err)}\n`));
      } else if ((op === "done" || op === "move") && targs[0] !== undefined) {
        const status = op === "done" ? "done" : targs[1];
        if (!(LANES as readonly string[]).includes(status ?? "")) {
          process.stdout.write(`status must be one of: ${LANES.join(", ")}\n`);
        } else {
          await tasks
            .setStatus(targs[0], status as TaskStatus)
            .then((t) => process.stdout.write(`[${t.status}] ${t.id} ${t.title}\n`))
            .catch((err: unknown) => process.stdout.write(`${String((err as Error).message ?? err)}\n`));
        }
      } else if (op === "rm" && targs[0] !== undefined) {
        process.stdout.write((await tasks.remove(targs[0])) ? "removed\n" : "not found\n");
      } else if (op === "clear") {
        process.stdout.write(`cleared ${String(await tasks.clearDone())} done\n`);
      } else {
        process.stdout.write("usage: /tasks [add <title> | list | move <id> <status> | done <id> | rm <id> | clear]\n");
      }
      rl.prompt();
      continue;
    }
    try {
      const answer = await engine.ask(text);
      process.stdout.write(`${answer}\n`);
    } catch (err) {
      process.stdout.write(`error: ${String((err as Error).message ?? err)}\n`);
    }
    rl.prompt();
  }
  await engine.close();
}

const COMMANDS = new Set([
  "chat",
  "model",
  "tools",
  "config",
  "gateway",
  "cron",
  "tasks",
  "run",
  "wave",
  "web",
  "skills",
  "sessions",
  "recall",
  "fanout",
  "setup",
  "doctor",
]);

async function dirArg(value: string | undefined): Promise<string | undefined> {
  if (value === undefined || value.startsWith("-")) return undefined;
  try {
    if ((await stat(resolve(value))).isDirectory()) return resolve(value);
  } catch {
    // not a directory — fall through to normal command handling
  }
  return undefined;
}

function splitGlobalFlags(argv: string[]): { project?: string; resume?: string; args: string[] } {
  const args: string[] = [];
  let project: string | undefined;
  let resume: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? "";
    if ((a === "--project" || a === "-p") && i + 1 < argv.length) {
      project = argv[(i += 1)];
      continue;
    }
    if (a.startsWith("--project=")) {
      project = a.slice("--project=".length);
      continue;
    }
    if (a === "--resume" && i + 1 < argv.length) {
      resume = argv[(i += 1)];
      continue;
    }
    if (a.startsWith("--resume=")) {
      resume = a.slice("--resume=".length);
      continue;
    }
    args.push(a);
  }
  return { project, resume, args };
}

async function main(): Promise<void> {
  const { project, resume, args } = splitGlobalFlags(process.argv.slice(2));
  const [cmd, ...rest] = args;
  const base = project === undefined ? home() : join(resolve(project), ".mermes");
  // `mermes [path]` / `mermes chat [path]`: open the session rooted at path.
  const maybeDir = cmd !== undefined && !COMMANDS.has(cmd) ? cmd : rest.find((a) => !a.startsWith("-"));
  const workspaceRoot = await dirArg(cmd !== undefined && !COMMANDS.has(cmd) ? cmd : maybeDir);
  const runCmd = cmd !== undefined && !COMMANDS.has(cmd) && workspaceRoot !== undefined ? undefined : cmd;
  const override: { workspaceRoot?: string } =
    workspaceRoot === undefined ? {} : { workspaceRoot };
  if (runCmd === undefined || runCmd === "chat") {
    if (project !== undefined && override.workspaceRoot === undefined) {
      override.workspaceRoot = resolve(project);
    }
    if (!process.stdin.isTTY || rest.includes("--repl")) {
      await chat(override, base, resume);
      return;
    }
    const { runTui } = await import("./tui.js");
    await runTui({ config: { ...(await loadConfig()), ...override }, home: base, resumeId: resume });
    return;
  }
  if (cmd === "model") {
    const cfg = await loadConfig();
    if (rest.length === 0) {
      process.stdout.write(`provider=${cfg.providerId ?? "(default)"} model=${cfg.modelId ?? "(default)"}\n`);
      return;
    }
    const [providerId, modelId] = rest;
    await saveConfig({ ...cfg, providerId, modelId });
    process.stdout.write(`set provider=${providerId ?? ""} model=${modelId ?? ""}\n`);
    return;
  }
  if (cmd === "tools") {
    const cfg = await loadConfig();
    process.stdout.write(`${JSON.stringify(cfg.tools ?? {}, null, 2)}\n`);
    return;
  }
  if (cmd === "config") {
    const [op, key, value] = rest;
    if (op === "get" && key !== undefined) {
      process.stdout.write(`${JSON.stringify(await getConfigValue(key))}\n`);
      return;
    }
    if (op === "set" && key !== undefined && value !== undefined) {
      await setConfigValue(key, value);
      process.stdout.write("ok\n");
      return;
    }
    process.stdout.write("usage: mermes config get <key> | set <key> <value>\n");
    process.exitCode = 1;
    return;
  }
  if (cmd === "gateway") {
    const cfg = await loadConfig();
    const memory = new Memory(join(base, "memory"));
    const engine = new Engine({ config: cfg, memory });
    await engine.start();
    const gateway = new Gateway();
    gateway.add(new ConsoleTransport());
    for (const p of ["telegram", "discord", "slack", "whatsapp", "signal"] as const) {
      gateway.add(new StubTransport(p));
    }
    gateway.onMessage((msg) => {
      engine
        .ask(msg.text)
        .then((out) => gateway.send(msg.platform, msg.from, out))
        .catch((err: unknown) => gateway.send(msg.platform, msg.from, `error: ${String(err)}`));
    });
    process.stdout.write(`gateway up: ${gateway.platforms().join(", ")}. type here; Ctrl-C exits.\n`);
    const rl = createInterface({ input: process.stdin, output: process.stdout, prompt: "you> " });
    rl.on("line", (line) => {
      gateway.send("console", "local", line).catch(() => undefined);
      engine
        .ask(line)
        .then((out) => process.stdout.write(`${out}\n`))
        .catch((err: unknown) => process.stdout.write(`error: ${String(err)}\n`));
    });
    const cron = new CronStore(join(base, "cron"));
    await cron.startAll(
      (prompt) => engine.ask(prompt),
      (job, out) => {
        gateway.send("console", job.deliverTo, out).catch(() => undefined);
      },
    );
    return;
  }
  if (cmd === "cron") {
    const cron = new CronStore(join(base, "cron"));
    const [op, ...args] = rest;
    if (op === "add" && args.length >= 2) {
      const job = await cron.add(parseEvery(args[0] as string), args.slice(1).join(" "), "console");
      process.stdout.write(`scheduled ${job.id} every ${args[0]}\n`);
      return;
    }
    if (op === "list") {
      for (const j of await cron.list()) process.stdout.write(`${j.id} every ${String(j.everyMs)}ms: ${j.prompt}\n`);
      return;
    }
    if (op === "rm" && args[0] !== undefined) {
      const removed = await cron.remove(args[0]);
      process.stdout.write(removed ? "removed\n" : "not found\n");
      return;
    }
    process.stdout.write("usage: mermes cron add <every> <prompt> | cron list | cron rm <id>\n");
    process.exitCode = 1;
    return;
  }
  if (cmd === "skills") {
    const store = new SkillStore(join(base, "skills"));
    for (const name of await store.list()) process.stdout.write(`${name}\n`);
    return;
  }
  if (cmd === "sessions") {
    const memory = new Memory(join(base, "memory"));
    const list = await memory.sessions();
    if (list.length === 0) {
      process.stdout.write("no past sessions\n");
      return;
    }
    for (const s of list) {
      process.stdout.write(`${s.sessionId} turns:${String(s.turns)} ${s.lastAt}\n  ${s.preview}\n`);
    }
    return;
  }
  if (cmd === "recall") {
    const memory = new Memory(join(base, "memory"));
    for (const h of await memory.search(rest.join(" "))) {
      process.stdout.write(`- [${h.sessionId}/${h.turnId}] ${h.text.slice(0, 220)}\n`);
    }
    return;
  }
  if (cmd === "fanout") {
    const cfg = await loadConfig();
    if (rest.length === 0) {
      process.stdout.write("usage: mermes fanout <prompt> [prompt...]\n");
      process.exitCode = 1;
      return;
    }
    const tasks = new TaskStore(base);
    const out = await runSubagents(
      cfg,
      join(base, "memory"),
      rest.map((prompt) => ({ prompt })),
      { tasks },
    );
    out.forEach((text, i) => process.stdout.write(`--- subagent ${String(i)} ---\n${text}\n`));
    return;
  }
  if (cmd === "tasks") {
    const tasks = new TaskStore(base);
    const [op, ...args] = rest;
    if (op === "add" && args.length > 0) {
      const task = await tasks.add(args.join(" "));
      process.stdout.write(`${task.id}\n`);
      return;
    }
    if (op === "list" || op === undefined) {
      for (const t of await tasks.list()) {
        process.stdout.write(`[${t.status}] ${t.id} ${t.title}\n`);
      }
      return;
    }
    if (op === "label" && args[0] !== undefined) {
      const task = await tasks.update(args[0], { labels: args.slice(1) }).catch((err: unknown) => {
        process.stdout.write(`${String((err as Error).message ?? err)}\n`);
        process.exitCode = 1;
        return undefined;
      });
      if (task !== undefined) process.stdout.write(`[${task.labels.join(",")}] ${task.id} ${task.title}\n`);
      return;
    }
    if (op === "retitle" && args[0] !== undefined && args.length > 1) {
      const task = await tasks
        .update(args[0], { title: args.slice(1).join(" ") })
        .catch((err: unknown) => {
          process.stdout.write(`${String((err as Error).message ?? err)}\n`);
          process.exitCode = 1;
          return undefined;
        });
      if (task !== undefined) process.stdout.write(`${task.id} ${task.title}\n`);
      return;
    }
    if ((op === "move" || op === "done") && args[0] !== undefined) {
      const status = op === "done" ? "done" : args[1];
      if (!(LANES as readonly string[]).includes(status ?? "")) {
        process.stdout.write(`status must be one of: ${LANES.join(", ")}\n`);
        process.exitCode = 1;
        return;
      }
      const task = await tasks.setStatus(args[0], status as TaskStatus).catch((err: unknown) => {
        process.stdout.write(`${String((err as Error).message ?? err)}\n`);
        process.exitCode = 1;
        return undefined;
      });
      if (task !== undefined) process.stdout.write(`[${task.status}] ${task.id} ${task.title}\n`);
      return;
    }
    if (op === "rm" && args[0] !== undefined) {
      process.stdout.write((await tasks.remove(args[0])) ? "removed\n" : "not found\n");
      return;
    }
    if (op === "clear") {
      process.stdout.write(`cleared ${String(await tasks.clearDone())} done\n`);
      return;
    }
    process.stdout.write(
      `usage: mermes tasks [add <title> | list | move <id> <${LANES.join("|")}> | done <id> | label <id> <labels...> | retitle <id> <title> | rm <id> | clear]\n`,
    );
    process.exitCode = 1;
    return;
  }
  if (cmd === "run" || cmd === "wave") {
    const cfg = await loadConfig();
    const { advanceCard, runWave } = await import("./lanes.js");
    const limitArg = rest.find((a) => a.startsWith("--limit="));
    const limit = limitArg === undefined ? undefined : Number(limitArg.slice("--limit=".length));
    if (cmd === "run") {
      const id = rest.find((a) => !a.startsWith("-"));
      if (id === undefined) {
        process.stdout.write("usage: mermes run <id>\n");
        process.exitCode = 1;
        return;
      }
      const task = await advanceCard(base, cfg, id).catch((err: unknown) => {
        process.stdout.write(`${String((err as Error).message ?? err)}\n`);
        process.exitCode = 1;
        return undefined;
      });
      if (task !== undefined) process.stdout.write(`[${task.status}] ${task.id} ${task.title}\n`);
      return;
    }
    const doneCards = await runWave(base, cfg, { limit }).catch((err: unknown) => {
      process.stdout.write(`${String((err as Error).message ?? err)}\n`);
      process.exitCode = 1;
      return [];
    });
    for (const t of doneCards) process.stdout.write(`[${t.status}] ${t.id} ${t.title}\n`);
    return;
  }
  if (cmd === "web") {
    const port = Number(rest[0] ?? "3939");
    if (!Number.isInteger(port) || port <= 0 || port > 65535) {
      process.stdout.write("usage: mermes web [port]\n");
      process.exitCode = 1;
      return;
    }
    const { startKanbanWeb } = await import("./web.js");
    const server = await startKanbanWeb({ home: base, port }).catch((err: unknown) => {
      process.stdout.write(`cannot serve: ${String((err as Error).message ?? err)}\n`);
      process.exitCode = 1;
      return undefined;
    });
    if (server === undefined) return;
    const store = new TaskStore(base);
    const cards = await store.list().catch((): Task[] => []);
    process.stdout.write(
      `kanban: http://127.0.0.1:${String(server.port)} (${String(cards.length)} cards in ${store.file()})\n`,
    );
    await new Promise(() => undefined);
    return;
  }
  if (cmd === "setup") {
    const cfg = await loadConfig();
    await saveConfig({ ...cfg });
    process.stdout.write(`initialized ${base}\nbackend: ${backendFromEnv().describe()}\n`);
    return;
  }
  if (cmd === "doctor") {
    const problems: string[] = [];
    try {
      await import("@muse-code/sdk");
    } catch {
      problems.push("sdk import failed");
    }
    const { execFileSync } = await import("node:child_process");
    try {
      execFileSync("muse", ["--version"], { stdio: "ignore" });
    } catch {
      problems.push("muse binary not on PATH (sessions cannot spawn)");
    }
    process.stdout.write(problems.length === 0 ? "ok\n" : `${problems.join("\n")}\n`);
    if (problems.length > 0) process.exitCode = 1;
    return;
  }
  process.stdout.write(`${usage()}\n`);
}

await main();
