import { promises as fs } from "node:fs";
import { join } from "node:path";

/** super-board lane model: Backlog → Ready → Building → QA → Review → Done, plus Blocked. */
export type TaskStatus =
  | "backlog"
  | "ready"
  | "building"
  | "qa"
  | "review"
  | "blocked"
  | "done";

export const LANES: readonly TaskStatus[] = [
  "backlog",
  "ready",
  "building",
  "qa",
  "review",
  "blocked",
  "done",
];

/** Migration from the original three-status model. */
const LEGACY: Record<string, TaskStatus> = {
  queued: "ready",
  doing: "building",
  done: "done",
};

export interface Task {
  id: string;
  title: string;
  status: TaskStatus;
  /** Routing labels: `qa` skips Building; `bug`/`feature` are built first. */
  labels: string[];
  note: string;
  attempts: number;
  source: string;
  sessionId?: string;
  createdAt: string;
  updatedAt: string;
}

function uid(): string {
  return `t-${Date.now().toString(36)}${Math.floor(Math.random() * 0xffff)
    .toString(36)
    .padStart(3, "0")}`;
}

function normalize(raw: Record<string, unknown>): Task {
  const status =
    typeof raw["status"] === "string" && (LANES as readonly string[]).includes(raw["status"])
      ? (raw["status"] as TaskStatus)
      : (LEGACY[raw["status"] as string] ?? "ready");
  const labels = Array.isArray(raw["labels"])
    ? (raw["labels"] as unknown[]).filter((l): l is string => typeof l === "string")
    : [];
  return {
    id: String(raw["id"] ?? uid()),
    title: String(raw["title"] ?? ""),
    status,
    labels,
    note: typeof raw["note"] === "string" ? (raw["note"] as string) : "",
    attempts: typeof raw["attempts"] === "number" ? (raw["attempts"] as number) : 0,
    source: typeof raw["source"] === "string" ? (raw["source"] as string) : "user",
    ...(typeof raw["sessionId"] === "string" ? { sessionId: raw["sessionId"] as string } : {}),
    createdAt: String(raw["createdAt"] ?? new Date().toISOString()),
    updatedAt: String(raw["updatedAt"] ?? new Date().toISOString()),
  };
}

/** Kanban task list in the super-board lane model (file-backed, like memory). */
export class TaskStore {
  readonly #dir: string;

  constructor(dir: string) {
    this.#dir = dir;
  }

  file(): string {
    return join(this.#dir, "tasks.json");
  }

  /** Pre-flattening location (`<dir>/tasks/tasks.json`); read-only fallback. */
  legacyFile(): string {
    return join(this.#dir, "tasks", "tasks.json");
  }

  async list(): Promise<Task[]> {
    for (const file of [this.file(), this.legacyFile()]) {
      try {
        const raw = JSON.parse(await fs.readFile(file, "utf8")) as unknown;
        if (!Array.isArray(raw)) return [];
        return raw.map((t) => normalize((t ?? {}) as Record<string, unknown>));
      } catch {
        continue;
      }
    }
    return [];
  }

  async save(tasks: Task[]): Promise<void> {
    await fs.mkdir(this.#dir, { recursive: true });
    await fs.writeFile(this.file(), `${JSON.stringify(tasks, null, 2)}\n`, "utf8");
  }

  async add(
    title: string,
    opts: { source?: string; sessionId?: string; labels?: string[]; status?: TaskStatus } = {},
  ): Promise<Task> {
    const tasks = await this.list();
    const now = new Date().toISOString();
    const task: Task = {
      id: uid(),
      title,
      status: opts.status ?? "ready",
      labels: opts.labels ?? [],
      note: "",
      attempts: 0,
      source: opts.source ?? "user",
      ...(opts.sessionId === undefined ? {} : { sessionId: opts.sessionId }),
      createdAt: now,
      updatedAt: now,
    };
    tasks.push(task);
    await this.save(tasks);
    return task;
  }

  /** Full id or unambiguous prefix. */
  async resolve(id: string): Promise<Task> {
    const tasks = await this.list();
    const exact = tasks.find((t) => t.id === id);
    if (exact !== undefined) return exact;
    const hits = tasks.filter((t) => t.id.startsWith(id));
    if (hits.length === 1 && hits[0] !== undefined) return hits[0];
    if (hits.length > 1) throw new Error(`ambiguous task id ${JSON.stringify(id)}`);
    throw new Error(`unknown task ${JSON.stringify(id)}`);
  }

  async update(
    id: string,
    patch: Partial<Pick<Task, "title" | "status" | "labels" | "note">>,
  ): Promise<Task> {
    if (patch.status !== undefined && !LANES.includes(patch.status)) {
      throw new Error(`bad status ${JSON.stringify(patch.status)}`);
    }
    const tasks = await this.list();
    const task = await this.resolve(id);
    const next: Task = {
      ...task,
      ...(patch.title === undefined ? {} : { title: patch.title }),
      ...(patch.status === undefined ? {} : { status: patch.status }),
      ...(patch.labels === undefined ? {} : { labels: patch.labels }),
      ...(patch.note === undefined ? {} : { note: patch.note }),
      updatedAt: new Date().toISOString(),
    };
    await this.save(tasks.map((t) => (t.id === task.id ? next : t)));
    return next;
  }

  async setStatus(id: string, status: TaskStatus): Promise<Task> {
    return this.update(id, { status });
  }

  /** A failed lane sends the card back to Ready with the reason kept. */
  async bounce(id: string, reason: string): Promise<Task> {
    const tasks = await this.list();
    const task = await this.resolve(id);
    const next: Task = {
      ...task,
      status: "ready",
      note: reason.slice(0, 2000),
      attempts: task.attempts + 1,
      updatedAt: new Date().toISOString(),
    };
    await this.save(tasks.map((t) => (t.id === task.id ? next : t)));
    return next;
  }

  async remove(id: string): Promise<boolean> {
    const tasks = await this.list();
    const task = await this.resolve(id).catch(() => undefined);
    if (task === undefined) return false;
    await this.save(tasks.filter((t) => t.id !== task.id));
    return true;
  }

  async clearDone(): Promise<number> {
    const tasks = await this.list();
    const keep = tasks.filter((t) => t.status !== "done");
    await this.save(keep);
    return tasks.length - keep.length;
  }
}
