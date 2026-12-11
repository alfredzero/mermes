import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { TaskStore } from "../tasks.js";
import { createKanbanHandler } from "../web.js";
import { KANBAN_PAGE } from "../web-page.js";

function call(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
  url: string,
): Promise<{ status: number; type: string; body: string }> {
  return new Promise((resolve) => {
    const req = { method: "GET", url } as IncomingMessage;
    let status = 0;
    let type = "";
    const res = {
      headersSent: false,
      writeHead(s: number, headers: Record<string, string>) {
        status = s;
        type = headers["content-type"] ?? "";
      },
      end(body: string) {
        resolve({ status, type, body });
      },
    } as unknown as ServerResponse;
    handler(req, res);
  });
}

describe("web kanban", () => {
  it("serves the board page", () => {
    assert.match(KANBAN_PAGE, /mermes kanban/);
    assert.match(KANBAN_PAGE, /\/api\/tasks/);
  });

  it("routes the board, the task feed, and 404s", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mermes-web-"));
    const tasks = new TaskStore(dir);
    const added = await tasks.add("ship it");
    await tasks.setStatus(added.id, "building");
    const handler = createKanbanHandler(dir);

    const page = await call(handler, "/");
    assert.equal(page.status, 200);
    assert.match(page.type, /text\/html/);

    const feed = await call(handler, "/api/tasks");
    assert.equal(feed.status, 200);
    assert.match(feed.type, /application\/json/);
    const parsed = JSON.parse(feed.body) as Array<{ id: string; status: string }>;
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0]?.status, "building");

    const missing = await call(handler, "/nope");
    assert.equal(missing.status, 404);
  });
});
