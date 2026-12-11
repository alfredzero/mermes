import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { TaskStore } from "./tasks.js";
import { KANBAN_PAGE } from "./web-page.js";

export interface KanbanServer {
  readonly port: number;
  close(): Promise<void>;
}

function send(res: ServerResponse, status: number, type: string, body: string): void {
  res.writeHead(status, { "content-type": type, "content-length": Buffer.byteLength(body) });
  res.end(body);
}

/** The board's request handler (socket-free, so tests drive it directly). */
export function createKanbanHandler(home: string): (req: IncomingMessage, res: ServerResponse) => void {
  const tasks = new TaskStore(home);
  return (req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (req.method === "GET" && url.pathname === "/") {
        send(res, 200, "text/html; charset=utf-8", KANBAN_PAGE);
        return;
      }
      if (req.method === "GET" && url.pathname === "/api/tasks") {
        send(res, 200, "application/json; charset=utf-8", JSON.stringify(await tasks.list()));
        return;
      }
      send(res, 404, "text/plain; charset=utf-8", "not found\n");
    })().catch(() => {
      if (!res.headersSent) send(res, 500, "text/plain; charset=utf-8", "error\n");
    });
  };
}

/** Read-only kanban board: HTML page plus a JSON task feed. */
export async function startKanbanWeb(opts: { home: string; port: number }): Promise<KanbanServer> {
  const server: Server = createServer(createKanbanHandler(opts.home));
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : opts.port;
  return {
    port,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err === undefined ? resolve() : reject(err)));
      }),
  };
}
