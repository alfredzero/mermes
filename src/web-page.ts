/** Single-file kanban board page (no dependencies, no build step). */
export const KANBAN_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>mermes kanban</title>
<style>
:root { color-scheme: dark; }
body { margin: 0; background: #0a1628; color: #fff; font: 14px/1.45 system-ui, sans-serif; }
header { padding: 16px 20px; border-bottom: 1px solid #1971c2; display: flex; gap: 10px; align-items: baseline; }
header h1 { margin: 0; font-size: 18px; color: #4dabf7; }
header span { color: #8ea6c1; font-size: 12px; }
main { display: grid; grid-template-columns: repeat(7, minmax(220px, 1fr)); gap: 12px; padding: 16px 20px; overflow-x: auto; }
section { background: #101d33; border: 1px solid #1971c2; border-radius: 10px; padding: 10px 12px; min-height: 120px; }
section h2 { margin: 0 0 8px; font-size: 13px; text-transform: uppercase; letter-spacing: 0.06em; color: #74c0fc; }
section h2 .n { color: #8ea6c1; }
article { background: #182a47; border-radius: 6px; padding: 8px 10px; margin: 0 0 8px; }
article .t { overflow-wrap: anywhere; }
article .m { color: #8ea6c1; font-size: 12px; margin-top: 4px; }
.empty { color: #8ea6c1; font-style: italic; }
#error { display: none; margin: 12px 20px 0; color: #ff6b6b; }
</style>
</head>
<body>
<header><h1>&#10022; mermes kanban</h1><span id="meta"></span></header>
<p id="error"></p>
<p id="hint" style="display: none; margin: 12px 20px 0; color: #8ea6c1;">No cards yet — add one: <code>mermes tasks add "&lt;title&gt;"</code> (add <code>--project &lt;dir&gt;</code> for a project board).</p>
<main id="board"></main>
<script>
const COLS = [["backlog", "Backlog"], ["ready", "Ready"], ["building", "Building"], ["qa", "QA"], ["review", "Review"], ["blocked", "Blocked"], ["done", "Done"]];
const board = document.getElementById("board");
for (const [id, label] of COLS) {
  const s = document.createElement("section");
  s.id = "col-" + id;
  const h = document.createElement("h2");
  h.textContent = label + " ";
  const n = document.createElement("span");
  n.className = "n";
  h.appendChild(n);
  s.appendChild(h);
  board.appendChild(s);
}
async function load() {
  try {
    const res = await fetch("/api/tasks", { cache: "no-store" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const tasks = await res.json();
    document.getElementById("error").style.display = "none";
    const by = {};
    for (const [id] of COLS) by[id] = [];
    for (const t of tasks) (by[t.status] || by["ready"]).push(t);
    for (const [id] of COLS) {
      const el = document.getElementById("col-" + id);
      el.querySelector("h2 .n").textContent = "(" + by[id].length + ")";
      el.querySelectorAll("article, .empty").forEach((n) => n.remove());
      if (by[id].length === 0) {
        const p = document.createElement("p");
        p.className = "empty";
        p.textContent = "nothing here";
        el.appendChild(p);
      }
      for (const t of by[id]) {
        const a = document.createElement("article");
        const d = document.createElement("div");
        d.className = "t";
        d.textContent = t.title;
        const m = document.createElement("div");
        m.className = "m";
        m.textContent = t.id + (t.source ? " · " + t.source : "") + (t.labels && t.labels.length ? " · " + t.labels.join(",") : "") + (t.note ? " · " + String(t.note).slice(0, 80) : "");
        a.appendChild(d);
        a.appendChild(m);
        el.appendChild(a);
      }
    }
    document.getElementById("meta").textContent = tasks.length + " tasks · refreshes every 3s";
    document.getElementById("hint").style.display = tasks.length === 0 ? "block" : "none";
  } catch (err) {
    const e = document.getElementById("error");
    e.style.display = "block";
    e.textContent = "cannot load tasks: " + err.message;
  }
}
void load();
setInterval(load, 3000);
</script>
</body>
</html>
`;
