import { promises as fs } from "node:fs";
import { join } from "node:path";

export interface MemoryEntry {
  sessionId: string;
  turnId: string;
  text: string;
  at: string;
}

export interface UserFact {
  key: string;
  value: string;
  updatedAt: string;
}

export interface SessionSummary {
  sessionId: string;
  turns: number;
  lastAt: string;
  preview: string;
}

/** File-backed memory: past-turn log with full-text search plus user facts. */
export class Memory {
  readonly #dir: string;

  constructor(dir: string) {
    this.#dir = dir;
  }

  get dir(): string {
    return this.#dir;
  }

  entriesPath(): string {
    return join(this.#dir, "entries.jsonl");
  }

  factsPath(): string {
    return join(this.#dir, "user.json");
  }

  async record(entry: MemoryEntry): Promise<void> {
    await fs.mkdir(this.#dir, { recursive: true });
    await fs.appendFile(this.entriesPath(), `${JSON.stringify(entry)}\n`, "utf8");
  }

  async readAll(): Promise<MemoryEntry[]> {
    try {
      const raw = await fs.readFile(this.entriesPath(), "utf8");
      return raw
        .split("\n")
        .filter((line) => line.trim().length > 0)
        .map((line) => JSON.parse(line) as MemoryEntry);
    } catch {
      return [];
    }
  }

  /** Past sessions, latest activity first. */
  async sessions(limit = 20): Promise<SessionSummary[]> {
    const groups = new Map<string, MemoryEntry[]>();
    for (const e of await this.readAll()) {
      const list = groups.get(e.sessionId) ?? [];
      list.push(e);
      groups.set(e.sessionId, list);
    }
    return [...groups.entries()]
      .map(([sessionId, entries]) => {
        const last = entries[entries.length - 1];
        return {
          sessionId,
          turns: entries.length,
          lastAt: last?.at ?? "",
          preview: (last?.text ?? "").replace(/\s+/g, " ").slice(0, 120),
        };
      })
      .sort((a, b) => (a.lastAt < b.lastAt ? 1 : -1))
      .slice(0, limit);
  }

  /** Case-insensitive substring search over past turns (hermes FTS5 equivalent). */
  async search(query: string, limit = 5): Promise<MemoryEntry[]> {
    const q = query.toLowerCase();
    const all = await this.readAll();
    const terms = q.split(/\s+/).filter(Boolean);
    const scored = all
      .map((e) => ({ e, s: score(e.text.toLowerCase(), terms) }))
      .filter((r) => r.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, limit)
      .map((r) => r.e);
    return scored;
  }

  async setFact(key: string, value: string): Promise<void> {
    const facts = await this.readFacts();
    facts[key] = { key, value, updatedAt: new Date().toISOString() };
    await fs.mkdir(this.#dir, { recursive: true });
    await fs.writeFile(this.factsPath(), `${JSON.stringify(facts, null, 2)}\n`, "utf8");
  }

  async readFacts(): Promise<Record<string, UserFact>> {
    try {
      const raw = await fs.readFile(this.factsPath(), "utf8");
      return JSON.parse(raw) as Record<string, UserFact>;
    } catch {
      return {};
    }
  }

  /** Periodic-nudge context: latest turns plus user facts, capped to a budget. */
  async nudgeContext(budgetChars = 2000): Promise<string> {
    const [entries, facts] = [await this.readAll(), await this.readFacts()];
    const tail = entries.slice(-5).map((e) => `- ${e.text.slice(0, 280)}`);
    const factLines = Object.values(facts).map((f) => `- ${f.key}: ${f.value}`);
    const out = [
      factLines.length > 0 ? `User model:\n${factLines.join("\n")}` : "User model: (empty)",
      tail.length > 0 ? `Recent:\n${tail.join("\n")}` : "Recent: (none)",
    ].join("\n");
    return out.slice(0, budgetChars);
  }
}

function score(haystack: string, terms: string[]): number {
  let s = 0;
  for (const t of terms) if (haystack.includes(t)) s += t.length;
  return s;
}
