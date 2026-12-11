import {
  MuseClient,
  type ApprovalHandler,
  type FoldedItem,
  type NotificationObserver,
  type Session,
  type StartSessionOptions,
  type Turn,
  type TurnOutcome,
} from "@muse-code/sdk";
import type { MermesConfig } from "./config.js";
import { Memory } from "./memory.js";

type WireApprovalMode = NonNullable<StartSessionOptions["approvalMode"]>;

/** Map the user-facing policy ("auto", "normal", ...) to the wire vocabulary. */
function toWireMode(mode: string | undefined): WireApprovalMode | undefined {
  if (mode === undefined) return undefined;
  if (mode === "auto" || mode === "allowAll") return "allowAll";
  if (mode === "never" || mode === "deny" || mode === "denyUnmatched") return "denyUnmatched";
  if (mode === "on-request" || mode === "onRequest") return "onRequest";
  return "promptUnmatched";
}

export interface EngineOptions {
  config: MermesConfig;
  memory: Memory;
  museBin?: string;
  clientInfo?: { name: string; version: string };
}

function pickChoice(
  request: { availableChoices?: ReadonlyArray<{ id?: string; label?: string }> },
  mode: string | undefined,
): string {
  const choices = request.availableChoices ?? [];
  if (choices.length === 0) throw new Error("approval has no choices");
  if (mode === "auto") return String(choices[0]?.id ?? choices[0]);
  const allow = choices.find((c) => /allow|approve|accept|yes/i.test(String(c.id ?? c.label ?? "")));
  if (mode !== "never" && allow?.id) return String(allow.id);
  const first = choices[0];
  if (typeof first === "string") return first;
  return String(first?.id ?? "");
}

export interface StreamEvents {
  onDelta(itemId: string, text: string): void;
}

export interface StreamResult {
  readonly turnId: string;
  readonly finalText: string | undefined;
  readonly items: readonly FoldedItem[];
  readonly outcome: TurnOutcome;
}

export interface QuestionAnswer {
  readonly questionId: string;
  readonly selectedLabel?: string;
  readonly selectedLabels?: string[];
}

/** Last completed non-commentary agentMessage, mirroring `Session.run`. */
export function finalAnswerText(items: readonly FoldedItem[]): string | undefined {
  let out: string | undefined;
  for (const item of items) {
    const r = item as unknown as Record<string, unknown>;
    if (r["kind"] !== "agentMessage" || r["status"] !== "completed") continue;
    if (r["messagePhase"] === "commentary") continue;
    if (typeof r["text"] === "string") out = r["text"];
  }
  return out;
}

/** One Muse-backed agent session: spawn, approvals, ask, stream, resume. */
export class Engine {
  #client?: MuseClient;
  #session?: Session;
  #activeTurn?: Turn;
  #approvalHandler?: ApprovalHandler;
  readonly #opts: EngineOptions;

  constructor(opts: EngineOptions) {
    this.#opts = opts;
  }

  get sessionId(): string | undefined {
    return this.#session?.sessionId;
  }

  get hasActiveTurn(): boolean {
    return this.#activeTurn !== undefined;
  }

  /** Replace the approval policy; applies to the live session at once. */
  setApprovalHandler(handler: ApprovalHandler): void {
    this.#approvalHandler = handler;
    this.#session?.onApproval(handler);
  }

  onNotification(listener: NotificationObserver): () => void {
    if (this.#client === undefined) throw new Error("engine not started");
    return this.#client.onNotification(listener);
  }

  async #spawn(): Promise<void> {
    const { museBin, clientInfo } = this.#opts;
    const bin = museBin ?? process.env["MUSE_BIN"];
    this.#client = await MuseClient.spawn({
      ...(bin === undefined ? {} : { museBin: bin }),
      // The binary speaks MSP over stdio only behind `serve`; a bare
      // `muse` starts the interactive TUI and exits 0, which the SDK
      // reports as the host dying before initialize.
      args: ["serve"],
      clientInfo: clientInfo ?? { name: "mermes", version: "0.1.0" },
    });
  }

  async start(): Promise<string> {
    const { config } = this.#opts;
    await this.#spawn();
    const session = await this.#client!.startSession({
      ...(config.providerId === undefined ? {} : { providerId: config.providerId }),
      ...(config.modelId === undefined ? {} : { modelId: config.modelId }),
      ...(config.workspaceRoot === undefined ? {} : { workspaceRoot: config.workspaceRoot }),
      ...(config.permissionProfile === undefined
        ? {}
        : { permissionProfile: config.permissionProfile }),
      ...(config.approvalMode === undefined ? {} : { approvalMode: toWireMode(config.approvalMode) }),
    });
    const mode = config.approvalMode;
    session.onApproval(
      this.#approvalHandler ?? ((request) => ({ choiceId: pickChoice(request, mode) })),
    );
    this.#session = session;
    return session.sessionId;
  }

  async resume(sessionId: string): Promise<string> {
    await this.#spawn();
    const mode = this.#opts.config.approvalMode;
    this.#session = await this.#client!.resumeSession({
      sessionId,
      onApproval:
        this.#approvalHandler ?? ((request) => ({ choiceId: pickChoice(request, mode) })),
    });
    return this.#session.sessionId;
  }

  async ask(prompt: string): Promise<string> {
    if (this.#session === undefined) throw new Error("engine not started");
    const t0 = Date.now();
    const result = await this.#session.run(prompt);
    const text = result.finalText ?? "";
    const sessionId = this.#session.sessionId;
    const turnId = result.turnId;
    await this.#opts.memory.record({
      sessionId,
      turnId,
      text: `Q: ${prompt}\nA: ${text.slice(0, 2000)} (${String(Date.now() - t0)}ms)`,
      at: new Date().toISOString(),
    });
    return text;
  }

  /** Stream one turn: live text deltas plus the settled result. */
  async stream(prompt: string, ev: StreamEvents): Promise<StreamResult> {
    if (this.#session === undefined) throw new Error("engine not started");
    const t0 = Date.now();
    const sessionId = this.#session.sessionId;
    const turn = await this.#session.sendUserTurn({ input: [{ type: "text", text: prompt }] });
    this.#activeTurn = turn;
    try {
      const pump = (async () => {
        for await (const d of turn.deltas()) {
          if (d.field === "text" && typeof d.delta === "string" && d.delta.length > 0) {
            ev.onDelta(d.itemId, d.delta);
          }
        }
      })();
      const outcome = await turn.completed;
      await pump;
      const items: FoldedItem[] = [];
      for await (const item of turn.items()) items.push(item);
      const finalText = finalAnswerText(items);
      await this.#opts.memory.record({
        sessionId,
        turnId: turn.turnId,
        text: `Q: ${prompt}\nA: ${(finalText ?? "").slice(0, 2000)} (${String(Date.now() - t0)}ms)`,
        at: new Date().toISOString(),
      });
      return { turnId: turn.turnId, finalText, items, outcome };
    } finally {
      if (this.#activeTurn === turn) this.#activeTurn = undefined;
    }
  }

/** The user's stop gesture: priority-lane interrupt of the live turn. */
  async interruptActive(): Promise<boolean> {
    const turn = this.#activeTurn;
    if (turn === undefined) return false;
    await turn.interrupt();
    return true;
  }

  /** Answer the agent's structured question (userInput). */
  async answerUserInput(userInputId: string, answers: QuestionAnswer[]): Promise<void> {
    if (this.#session === undefined) throw new Error("engine not started");
    await this.#session.answerUserInput(userInputId, answers);
  }

  async close(): Promise<void> {
    await this.#client?.close();
    this.#client = undefined;
    this.#session = undefined;
    this.#activeTurn = undefined;
  }
}
