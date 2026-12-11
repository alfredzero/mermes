import { promises as fs } from "node:fs";
import { join } from "node:path";

export interface CronJob {
  id: string;
  everyMs: number;
  prompt: string;
  deliverTo: string;
  createdAt: string;
}

export type Deliver = (job: CronJob, output: string) => Promise<void> | void;

function uid(): string {
  return `${Date.now().toString(36)}-${Math.floor(Math.random() * 0xffffff).toString(36)}`;
}

export class CronStore {
  readonly #dir: string;
  readonly #timers = new Map<string, NodeJS.Timeout>();

  constructor(dir: string) {
    this.#dir = dir;
  }

  file(): string {
    return join(this.#dir, "jobs.json");
  }

  async list(): Promise<CronJob[]> {
    try {
      return JSON.parse(await fs.readFile(this.file(), "utf8")) as CronJob[];
    } catch {
      return [];
    }
  }

  async save(jobs: CronJob[]): Promise<void> {
    await fs.mkdir(this.#dir, { recursive: true });
    await fs.writeFile(this.file(), `${JSON.stringify(jobs, null, 2)}\n`, "utf8");
  }

  async add(everyMs: number, prompt: string, deliverTo: string): Promise<CronJob> {
    const jobs = await this.list();
    const job: CronJob = {
      id: uid(),
      everyMs,
      prompt,
      deliverTo,
      createdAt: new Date().toISOString(),
    };
    jobs.push(job);
    await this.save(jobs);
    return job;
  }

  async remove(id: string): Promise<boolean> {
    const jobs = await this.list();
    const next = jobs.filter((j) => j.id !== id);
    if (next.length === jobs.length) return false;
    await this.save(next);
    this.stop(id);
    return true;
  }

  /** Start all stored jobs; `run` executes one prompt, `deliver` routes output. */
  async startAll(run: (prompt: string) => Promise<string>, deliver: Deliver): Promise<void> {
    for (const job of await this.list()) this.start(job, run, deliver);
  }

  start(job: CronJob, run: (prompt: string) => Promise<string>, deliver: Deliver): void {
    this.stop(job.id);
    const timer = setInterval(() => {
      run(job.prompt)
        .then((out) => deliver(job, out))
        .catch(() => undefined);
    }, job.everyMs);
    timer.unref?.();
    this.#timers.set(job.id, timer);
  }

  stop(id: string): void {
    const t = this.#timers.get(id);
    if (t !== undefined) clearInterval(t);
    this.#timers.delete(id);
  }

  stopAll(): void {
    for (const id of [...this.#timers.keys()]) this.stop(id);
  }
}

/** Parse "every 30m|2h|1d|45s <prompt> ..." shorthand used by the CLI. */
export function parseEvery(spec: string): number {
  const m = /^(\d+)\s*([smhd])$/.exec(spec.trim());
  if (m === null) throw new Error(`bad interval ${JSON.stringify(spec)}; want like 30m, 2h, 1d, 45s`);
  const n = Number(m[1]);
  const unit = m[2] === "s" ? 1000 : m[2] === "m" ? 60000 : m[2] === "h" ? 3600000 : 86400000;
  return n * unit;
}
