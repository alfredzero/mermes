# mermes

Hermes-agent recreated on [@muse-code/sdk](https://github.com/meta-models/muse-code-sdk)
(the Muse Session Protocol client).

The original [hermes-agent](https://github.com/nousresearch/hermes-agent) is a
large Python + TypeScript system: interactive TUI, multi-platform gateway,
learning loop (memory, skills, session search, user modeling), cron, isolated
subagents, and pluggable terminal backends. This repo re-implements that shape
with the Muse host as the single agent runtime: every turn goes through
`MuseClient.spawn` → `startSession` → `Session.run`, approvals through
`session.onApproval`, and subagents as parallel isolated sessions. Task
planning follows the [super-board](https://github.com/EricTechPro/super-board)
lane model, adapted to run locally instead of on GitHub Projects.

## Requirements

- Node.js 20+
- The [`muse`](https://github.com/meta-models/muse-code-sdk) binary on `PATH`
  (provides the agent host over `muse serve`)
- Provider credentials for live answers (`muse login`); without them, turns fail
  at the provider step

## Run

```sh
npm install
npm run build
node dist/cli.js doctor   # checks the SDK import and the muse binary
node dist/cli.js          # TUI on a TTY, line chat when piped
node dist/cli.js /path/to/project   # open rooted at that directory
npm test                  # build plus the node:test suite
```

## TUI

`node dist/cli.js` opens the Ink interface (Hermes layout, Muse blue-and-white
theme in `src/theme.ts`): hero banner plus a session front page until the first
message, streaming answers with a spinner/elapsed indicator, dimmed `~`
thought lines and `┊` tool rows when a turn settles, inline approval and
question cards, a tasks panel, a bordered `❯` composer, and a status bar
(session · provider/model · state).

Keys: `Enter` sends, `Ctrl+J` inserts a newline, `↑↓` browses history and moves
in popups/cards, `Tab` completes `/` commands (`Enter` accepts the highlighted
one), `Ctrl+C` interrupts the running turn so you can redirect it, or exits
when idle. Approvals and the agent's questions open as inline cards answered
with number keys; multi-select questions use `space` to toggle and `Enter` to
confirm.

Slash commands: `/model [provider model]` (restarts the session on the new
route), `/recall`, `/skills`, `/tasks`, `/run`, `/wave`, `/clear`, `/help`,
`/quit`. `node dist/cli.js chat --repl` keeps the plain line-chat mode, which
supports `/model`, `/recall`, `/tasks`, `/quit`.

## CLI reference

| Command | What it does |
|---|---|
| `mermes [path]` | TUI (TTY) or line chat, rooted at `path` when given |
| `mermes model [provider model]` | Show or set the provider/model route |
| `mermes tools` | Show the tool policy |
| `mermes config get <key>` / `set <key> <value>` | Read/write `~/.mermes/config.json` |
| `mermes gateway` | Messaging gateway (console live; Telegram/Discord/Slack/WhatsApp/Signal stubs) with cron delivery |
| `mermes cron add <every> <prompt>` / `list` / `rm <id>` | Interval jobs, e.g. `30m`, `2h`, `1d` |
| `mermes tasks [add <title>` / `list` / `move <id> <lane>` / `done <id>` / `label <id> <labels…>` / `rm <id>` / `clear]` | Kanban cards |
| `mermes run <id>` | Drive one card Ready → Done through build/QA/review |
| `mermes wave [--limit=N]` | Drive every Ready card, skipping cards with 3+ failed attempts |
| `mermes web [port]` | Read-only seven-column board + JSON feed, default http://127.0.0.1:3939 |
| `--project <dir>` (any command) | Scope memory/skills/tasks/cron — and the board — to `<dir>/.mermes` instead of the global `~/.mermes` |
| `mermes skills` / `recall <query>` / `fanout <prompts…>` | Learned skills, past-session search, one subagent per prompt (each tracked as a task) |
| past sessions | `mermes sessions` lists them (turns, last activity, preview); `mermes --resume <id>` (or `/resume <id>` in TUI/line chat, `/sessions` to browse) reattaches instead of starting fresh |
| `mermes setup` / `doctor` | Initialize `~/.mermes`, check the install |

## Kanban

Lanes: `backlog → ready → building → qa → review → done`, plus `blocked`.
Cards carry routing `label`s (`qa` skips Building; `bug`/`feature` are built),
a `note` (build reports, QA output, review findings), and an attempt counter.
Legacy `queued/doing/done` cards migrate on load (`queued → ready`,
`doing → building`).

- `mermes run <id>` promotes `backlog → ready`, builds via subagent,
  runs the QA gate (`config set verify "<cmd>"`, default `npm test` —
  failures bounce the card to `ready` with the reason kept), then an
  adversarial review (`APPROVED` → `done`, else bounce). Three failed
  attempts park the card in `blocked` for a human.
- `mermes wave` runs the same journey for every `ready` card.
- The board (`mermes web`) shows all seven lanes with labels and notes,
  refreshing every 3s; `GET /api/tasks` serves the same JSON.

## Configuration

`~/.mermes/` holds `config.json`, `memory/entries.jsonl`,
`memory/user.json`, `skills/*.md`, `cron/jobs.json`, `tasks/tasks.json`.

| Key | Meaning |
|---|---|
| `provider` / `model` | Session route forwarded to `session/start` |
| `approvalMode` | `auto` (allow all), `never` (deny), `on-request`, else ask (`normal`) |
| `permissionProfile` | Host permission profile id |
| `workspaceRoot` | Session working directory (or pass a path argument) |
| `verify` | QA merge-gate command, e.g. `npm test && npm run build` |

`MUSE_BIN` overrides the host binary path; `MERMES_BACKEND` selects the
terminal-backend mapping (`local` by default).

## Layout

| Path | Contents |
|---|---|
| `src/cli.ts` | Command parsing, line chat, gateway/cron wiring |
| `src/tui.tsx` | Ink TUI (theme in `src/theme.ts`) |
| `src/engine.ts` | `MuseClient` lifecycle, `ask`/`stream`, approvals, interrupt |
| `src/tasks.ts` / `src/lanes.ts` | Lane-model store / build-QA-review runners |
| `src/memory.ts` / `src/skills.ts` | Turn log + user facts / skill files |
| `src/cron.ts` / `src/gateway.ts` / `src/backends.ts` | Scheduler / transports / workspace mapping |
| `src/subagents.ts` | Parallel isolated sessions |
| `src/web.ts` / `src/web-page.ts` | Board server / single-file page |

## Feature map

| hermes-agent | mermes |
|---|---|
| `hermes` interactive TUI | Ink TUI above; `chat --repl` keeps line mode |
| `hermes model` provider switching | `mermes model`, forwarded to `session/start` |
| `hermes tools`, `config get/set` | `mermes tools`, `mermes config` |
| gateway: Telegram, Discord, Slack, WhatsApp, Signal, CLI | `mermes gateway`: console live, others as stubs on one shared session |
| learning loop: memory, nudges | `Memory`: JSONL log, user facts, `nudgeContext()` |
| FTS5 session search | `Memory.search()`; `mermes recall` |
| skills, agentskills.io | `SkillStore` with front-matter files |
| cron scheduler | `CronStore` with gateway delivery |
| isolated subagents | `runSubagents()`; `mermes fanout` |
| task planning (super-board) | Lane model + runners + board above |
| terminal backends | `backendFromEnv()` workspace mapping |
| `hermes setup` / `doctor` | `mermes setup` / `doctor` |

Not ported: the GitHub Projects backend (mermes is local-first by design),
voice transcription, and usage/billing views.
