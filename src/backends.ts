export type BackendKind = "local" | "docker" | "ssh" | "modal" | "daytona" | "vercel";

/** Terminal-backend mapping: where a session's workspaceRoot lives. */
export interface Backend {
  readonly kind: BackendKind;
  workspaceRoot(cwd: string): string;
  describe(): string;
}

export class LocalBackend implements Backend {
  readonly kind: BackendKind = "local";
  workspaceRoot(cwd: string): string {
    return cwd;
  }
  describe(): string {
    return "local checkout";
  }
}

export class ContainerBackend implements Backend {
  readonly kind: BackendKind;
  readonly container: string;

  constructor(kind: BackendKind, container: string) {
    this.kind = kind;
    this.container = container;
  }

  workspaceRoot(cwd: string): string {
    return cwd;
  }

  describe(): string {
    return `${this.kind} container ${this.container}`;
  }
}

export function backendFromEnv(env: NodeJS.ProcessEnv = process.env): Backend {
  const kind = (env["MERMES_BACKEND"] ?? "local") as BackendKind;
  if (kind === "local") return new LocalBackend();
  return new ContainerBackend(kind, env["MERMES_CONTAINER"] ?? "mermes");
}
