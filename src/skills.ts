import { promises as fs } from "node:fs";
import { join } from "node:path";

export interface Skill {
  name: string;
  description: string;
  body: string;
  version: number;
  updatedAt: string;
}

/**
 * Autonomous skill loop (hermes closed learning loop, agentskills.io shape):
 * create skills from experience, improve them during use.
 */
export class SkillStore {
  readonly #dir: string;

  constructor(dir: string) {
    this.#dir = dir;
  }

  file(name: string): string {
    return join(this.#dir, `${name}.md`);
  }

  async create(name: string, description: string, body: string): Promise<Skill> {
    const skill: Skill = {
      name,
      description,
      body,
      version: 1,
      updatedAt: new Date().toISOString(),
    };
    await fs.mkdir(this.#dir, { recursive: true });
    await fs.writeFile(this.file(name), this.render(skill), "utf8");
    return skill;
  }

  async improve(name: string, note: string): Promise<Skill> {
    const cur = await this.read(name);
    if (cur === undefined) throw new Error(`unknown skill: ${name}`);
    const next: Skill = {
      ...cur,
      body: `${cur.body}\n\n## Lesson\n${note}`,
      version: cur.version + 1,
      updatedAt: new Date().toISOString(),
    };
    await fs.writeFile(this.file(name), this.render(next), "utf8");
    return next;
  }

  async read(name: string): Promise<Skill | undefined> {
    try {
      const raw = await fs.readFile(this.file(name), "utf8");
      return this.parse(name, raw);
    } catch {
      return undefined;
    }
  }

  async list(): Promise<string[]> {
    try {
      const files = await fs.readdir(this.#dir);
      return files.filter((f) => f.endsWith(".md")).map((f) => f.slice(0, -3));
    } catch {
      return [];
    }
  }

  render(skill: Skill): string {
    return [
      "---",
      `name: ${skill.name}`,
      `description: ${skill.description}`,
      `version: ${String(skill.version)}`,
      `updated-at: ${skill.updatedAt}`,
      "---",
      "",
      skill.body,
      "",
    ].join("\n");
  }

  parse(name: string, raw: string): Skill {
    const body = raw.replace(/^---[\s\S]*?---\s*/, "");
    const version = Number(/version:\s*(\d+)/.exec(raw)?.[1] ?? "1");
    const description = /description:\s*(.+)/.exec(raw)?.[1]?.trim() ?? "";
    const updatedAt = /updated-at:\s*(.+)/.exec(raw)?.[1]?.trim() ?? new Date(0).toISOString();
    return { name, description, body: body.trim(), version, updatedAt };
  }
}
