import { promises as fs } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface MermesConfig {
  providerId?: string;
  modelId?: string;
  approvalMode?: string;
  permissionProfile?: string;
  workspaceRoot?: string;
  /** Merge-gate proof command for the QA lane, e.g. "npm test && npm run build". */
  verify?: string;
  gateway?: Record<string, { enabled: boolean; token?: string }>;
  tools?: { enabled: string[]; disabled: string[] };
}

const DEFAULTS: MermesConfig = {
  approvalMode: "normal",
  tools: { enabled: [], disabled: [] },
};

export function configPath(home = homedir()): string {
  return join(home, ".mermes", "config.json");
}

export async function loadConfig(path = configPath()): Promise<MermesConfig> {
  try {
    const raw = await fs.readFile(path, "utf8");
    return { ...DEFAULTS, ...(JSON.parse(raw) as MermesConfig) };
  } catch {
    return { ...DEFAULTS };
  }
}

export async function saveConfig(cfg: MermesConfig, path = configPath()): Promise<void> {
  await fs.mkdir(join(path, ".."), { recursive: true });
  await fs.writeFile(path, `${JSON.stringify(cfg, null, 2)}\n`, "utf8");
}

export async function setConfigValue(
  key: string,
  value: string,
  path = configPath(),
): Promise<MermesConfig> {
  const cfg = await loadConfig(path);
  const next = applyKey(cfg, key, value);
  await saveConfig(next, path);
  return next;
}

export async function getConfigValue(key: string, path = configPath()): Promise<unknown> {
  const cfg = await loadConfig(path);
  return readKey(cfg, key);
}

function applyKey(cfg: MermesConfig, key: string, value: string): MermesConfig {
  const next: MermesConfig & Record<string, unknown> = { ...cfg };
  if (key === "provider") next.providerId = value;
  else if (key === "model") next.modelId = value;
  else if (key === "approvalMode") next.approvalMode = value;
  else if (key === "permissionProfile") next.permissionProfile = value;
  else if (key === "workspaceRoot") next.workspaceRoot = value;
  else next[key] = value;
  return next;
}

function readKey(cfg: MermesConfig, key: string): unknown {
  const bag: MermesConfig & Record<string, unknown> = { ...cfg };
  if (key === "provider") return cfg.providerId;
  if (key === "model") return cfg.modelId;
  return bag[key];
}
