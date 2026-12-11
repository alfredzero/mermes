export type Platform = "console" | "telegram" | "discord" | "slack" | "whatsapp" | "signal";

export interface InboundMessage {
  platform: Platform;
  from: string;
  text: string;
}

export interface Transport {
  readonly platform: Platform;
  send(to: string, text: string): Promise<void>;
  onMessage(handler: (msg: InboundMessage) => void): void;
}

/** Console transport: stdin/stdout; the default gateway. */
export class ConsoleTransport implements Transport {
  readonly platform: Platform = "console";
  #handler: ((msg: InboundMessage) => void) | undefined;

  onMessage(handler: (msg: InboundMessage) => void): void {
    this.#handler = handler;
  }

  receive(text: string, from = "local"): void {
    this.#handler?.({ platform: "console", from, text });
  }

  async send(to: string, text: string): Promise<void> {
    process.stdout.write(`[${to}] ${text}\n`);
  }
}

/** Stubs for external platforms: configured but bridged by the operator. */
export class StubTransport implements Transport {
  readonly platform: Platform;
  #handler: ((msg: InboundMessage) => void) | undefined;

  constructor(platform: Platform) {
    this.platform = platform;
  }

  onMessage(handler: (msg: InboundMessage) => void): void {
    this.#handler = handler;
  }

  inject(from: string, text: string): void {
    this.#handler?.({ platform: this.platform, from, text });
  }

  async send(to: string, text: string): Promise<void> {
    process.stdout.write(`(${this.platform} -> ${to}) ${text}\n`);
  }
}

/** Single gateway: one conversation continued across every platform. */
export class Gateway {
  readonly #transports = new Map<Platform, Transport>();
  #handler: ((msg: InboundMessage) => void) | undefined;

  add(t: Transport): void {
    this.#transports.set(t.platform, t);
    t.onMessage((msg) => this.#handler?.(msg));
  }

  onMessage(handler: (msg: InboundMessage) => void): void {
    this.#handler = handler;
  }

  async send(platform: Platform, to: string, text: string): Promise<void> {
    const t = this.#transports.get(platform);
    if (t === undefined) throw new Error(`no transport for ${platform}`);
    await t.send(to, text);
  }

  platforms(): Platform[] {
    return [...this.#transports.keys()];
  }
}
