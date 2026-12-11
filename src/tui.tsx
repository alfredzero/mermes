import React, { useEffect, useState } from "react";
import { Box, Text, render, useApp, useInput } from "ink";
import { join } from "node:path";
import { Engine, type QuestionAnswer } from "./engine.js";
import { Memory } from "./memory.js";
import { SkillStore } from "./skills.js";
import { loadConfig, saveConfig, type MermesConfig } from "./config.js";
import { heroArt, museBrand, museTheme, spinnerFrames } from "./theme.js";
import { LANES, TaskStore, type Task, type TaskStatus } from "./tasks.js";

export interface TuiOptions {
  config: MermesConfig;
  home: string;
  museBin?: string;
  resumeId?: string;
}

interface Line {
  key: number;
  role: "user" | "agent" | "tool" | "notice" | "thought";
  text: string;
}

interface ApprovalModal {
  subject: string;
  toolName: string;
  choices: Array<{ id: string; label: string }>;
  index: number;
  resolve: (choiceId: string) => void;
}

interface UiQuestion {
  id: string;
  header: string;
  question: string;
  options: string[];
  multiple: boolean;
}

interface QuestionModal {
  userInputId: string;
  questions: UiQuestion[];
  qi: number;
  index: number;
  picked: string[][];
}

const COMMANDS = ["/model", "/recall", "/skills", "/tasks", "/run", "/wave", "/sessions", "/resume", "/clear", "/help", "/quit", "/exit"];
const NO_ARG_COMMANDS = new Set(["/quit", "/exit", "/clear", "/help", "/skills"]);
const MAX_LINES = 300;

let lineKeys = 1;
function toLine(role: Line["role"], text: string): Line {
  return { key: lineKeys++, role, text };
}

function readStr(r: Record<string, unknown>, ...keys: string[]): string {
  for (const k of keys) if (typeof r[k] === "string") return r[k] as string;
  return "";
}

function toolSummary(item: unknown): string | undefined {
  const r = item as Record<string, unknown>;
  if (r["kind"] !== "toolCall") return undefined;
  const name = readStr(r, "toolName", "name") || "tool";
  const status = readStr(r, "status", "state");
  return `[tool] ${name}${status ? ` (${status})` : ""}`;
}

function roleColor(role: Line["role"]): string {
  if (role === "user") return museTheme.primary;
  if (role === "agent") return museTheme.text;
  if (role === "tool") return museTheme.tool;
  if (role === "thought") return museTheme.muted;
  return museTheme.warn;
}

function roleLabel(role: Line["role"]): string {
  if (role === "user") return museBrand.prompt;
  if (role === "agent") return "";
  if (role === "tool") return museBrand.tool;
  if (role === "thought") return "~";
  return "!";
}

function ComposerView({ buffer, cursor }: { buffer: string; cursor: number }): React.ReactNode {
  const lines = buffer.split("\n");
  let rest = Math.max(0, Math.min(cursor, buffer.length));
  const out: React.ReactNode[] = [];
  lines.forEach((line, i) => {
    const pad = i === 0 ? `${museBrand.prompt} ` : "  ";
    if (rest <= line.length && (i === lines.length - 1 || rest < line.length || line.length === 0)) {
      const at = line[rest] ?? " ";
      out.push(
        <Text key={i}>
          <Text color={museTheme.prompt} bold={i === 0}>
            {pad}
          </Text>
          {line.slice(0, rest)}
          <Text inverse>{at}</Text>
          {line.slice(rest + 1)}
        </Text>,
      );
      rest = -1;
    } else {
      out.push(
        <Text key={i}>
          <Text color={museTheme.prompt} bold={i === 0}>
            {pad}
          </Text>
          {line}
        </Text>,
      );
      rest -= line.length + 1;
    }
  });
  return <>{out}</>;
}

function Banner({ sessionId }: { sessionId: string }): React.ReactNode {
  return (
    <Box marginBottom={1}>
      <Text bold color={museTheme.primary}>
        {museBrand.icon} {museBrand.name}
      </Text>
      <Text color={museTheme.muted}> · session {sessionId.slice(0, 8)}</Text>
    </Box>
  );
}

export interface FrontStats {
  workspace: string;
  skills: number;
  turns: number;
}

function FrontPage({ stats }: { stats: FrontStats }): React.ReactNode {
  return (
    <Box flexDirection="column" marginBottom={1}>
      {heroArt.map((row, i) => (
        <Text key={i} color={museTheme.primary}>
          {row}
        </Text>
      ))}
      <Text bold color={museTheme.text}>
        Your Muse-powered agent.
      </Text>
      <Text color={museTheme.muted}>{museBrand.welcome}</Text>
      <Box
        borderStyle="round"
        borderColor={museTheme.border}
        flexDirection="column"
        marginTop={1}
        paddingX={2}
        paddingY={1}
      >
        <Box justifyContent="center" marginBottom={1}>
          <Text bold color={museTheme.primary}>
            session
          </Text>
        </Box>
        <Text>
          <Text color={museTheme.accent}>workspace </Text>
          <Text color={museTheme.text}>{stats.workspace}</Text>
        </Text>
        <Text>
          <Text color={museTheme.accent}>memory </Text>
          <Text color={museTheme.text}>
            {stats.turns} turns · {stats.skills} skills
          </Text>
        </Text>
      </Box>
    </Box>
  );
}

function Activity({ start, now, working }: { start: number; now: number; working: boolean }): React.ReactNode {
  const frame = spinnerFrames[Math.floor(now / 100) % spinnerFrames.length] ?? "⠋";
  const secs = ((now - start) / 1000).toFixed(1);
  return (
    <Text color={museTheme.accent}>
      {frame} {working ? "Working" : "Thinking"}… {secs}s
    </Text>
  );
}

export function App(props: {
  engine: Engine;
  memory: Memory;
  skills: SkillStore;
  tasks: TaskStore;
  home: string;
  config: MermesConfig;
  stats: FrontStats;
  sessionId: string;
  onRestart: (engine: Engine, sessionId: string) => void;
}): React.ReactNode {
  const { exit } = useApp();
  const [engine, setEngine] = useState(props.engine);
  const [sessionId, setSessionId] = useState(props.sessionId);
  const [promptsSent, setPromptsSent] = useState(0);
  const [turnStart, setTurnStart] = useState(0);
  const [now, setNow] = useState(0);
  const [taskList, setTaskList] = useState<Task[]>([]);

  const refreshTasks = (): void => {
    void props.tasks
      .list()
      .then((tasks) => setTaskList(tasks))
      .catch(() => undefined);
  };

  useEffect(() => {
    refreshTasks();
    const t = setInterval(refreshTasks, 3000);
    return () => clearInterval(t);
  }, []);
  const [route, setRoute] = useState({
    provider: props.config.providerId ?? "(default)",
    model: props.config.modelId ?? "(default)",
  });
  const [lines, setLines] = useState<Line[]>([
    toLine("notice", `${museBrand.welcome} — Enter sends, Ctrl+J newline.`),
  ]);
  const [drafts, setDrafts] = useState<Array<{ itemId: string; text: string }>>([]);
  const [buffer, setBuffer] = useState("");
  const [cursor, setCursor] = useState(0);
  const [history, setHistory] = useState<string[]>([]);
  const [hIndex, setHIndex] = useState(-1);
  const [popupIndex, setPopupIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [approval, setApproval] = useState<ApprovalModal | undefined>(undefined);
  const [question, setQuestion] = useState<QuestionModal | undefined>(undefined);

  useEffect(() => {
    if (!busy) return undefined;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(t);
  }, [busy]);

  const push = (line: Line): void => {
    setLines((prev) => [...prev.slice(-MAX_LINES), line]);
  };

  useEffect(() => {
    engine.setApprovalHandler(async (request) => {
      const r = request as unknown as Record<string, unknown>;
      const rawChoices = Array.isArray(r["availableChoices"]) ? r["availableChoices"] : [];
      const choices = (rawChoices as Array<Record<string, unknown>>).map((c, i) => ({
        id: typeof c["id"] === "string" ? (c["id"] as string) : String(i),
        label: typeof c["label"] === "string" ? (c["label"] as string) : String(c["id"] ?? i),
      }));
      if (choices.length === 0) throw new Error("approval has no choices");
      const choiceId = await new Promise<string>((resolve) => {
        setApproval({
          subject: typeof r["subject"] === "string" ? (r["subject"] as string) : "",
          toolName: typeof r["toolName"] === "string" ? (r["toolName"] as string) : "",
          choices,
          index: 0,
          resolve,
        });
      });
      setApproval(undefined);
      return { choiceId };
    });
    const off = engine.onNotification((n) => {
      const full = n as unknown as { method?: unknown; params?: unknown };
      if (full.method !== "userInput/requested") return;
      const p = (full.params ?? {}) as Record<string, unknown>;
      if (typeof p["userInputId"] !== "string" || !Array.isArray(p["questions"])) return;
      const questions: UiQuestion[] = (p["questions"] as Array<Record<string, unknown>>).map((q) => ({
        id: typeof q["id"] === "string" ? (q["id"] as string) : "",
        header: typeof q["header"] === "string" ? (q["header"] as string) : "input",
        question: typeof q["question"] === "string" ? (q["question"] as string) : "",
        options: Array.isArray(q["options"])
          ? (q["options"] as Array<Record<string, unknown>>).map((o) =>
              typeof o["label"] === "string" ? (o["label"] as string) : "",
            )
          : [],
        multiple:
          (q["selection"] as Record<string, unknown> | undefined)?.["mode"] === "multiple",
      }));
      setQuestion({
        userInputId: p["userInputId"] as string,
        questions,
        qi: 0,
        index: 0,
        picked: questions.map(() => []),
      });
    });
    return off;
  }, [engine]);

  const submitPrompt = (prompt: string): void => {
    push(toLine("user", prompt));
    setPromptsSent((n) => n + 1);
    setTurnStart(Date.now());
    setBusy(true);
    setDrafts([]);
    void engine
      .stream(prompt, {
        onDelta: (itemId, text) => {
          setDrafts((prev) => {
            const at = prev.findIndex((d) => d.itemId === itemId);
            if (at === -1) return [...prev, { itemId, text }];
            return prev.map((d, i) => (i === at ? { ...d, text: d.text + text } : d));
          });
        },
      })
      .then((result) => {
        setDrafts([]);
        const thoughts = result.items.flatMap((item) => {
          const r = item as unknown as Record<string, unknown>;
          if (r["kind"] !== "reasoning" || typeof r["text"] !== "string") return [];
          return [(r["text"] as string).split("\n").filter((l) => l.trim().length > 0).slice(-3)];
        });
        const thoughtLines = thoughts.length > 0 ? (thoughts[thoughts.length - 1] ?? []) : [];
        const tools = result.items.flatMap((item) => {
          const s = toolSummary(item);
          return s === undefined ? [] : [toLine("tool", s)];
        });
        setLines((prev) =>
          [
            ...prev,
            ...thoughtLines.map((t) => toLine("thought", t)),
            ...tools,
            toLine("agent", result.finalText ?? "(no answer)"),
          ].slice(-MAX_LINES),
        );
        if (result.outcome.kind !== "completed") {
          push(toLine("notice", `turn ended: ${String(result.outcome.kind)}`));
        }
      })
      .catch((err: unknown) => {
        setDrafts([]);
        push(toLine("notice", `error: ${String((err as Error).message ?? err)}`));
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const finishQuestion = (q: QuestionModal): void => {
    const answers: QuestionAnswer[] = q.questions.map((quest, i) => {
      const picked = q.picked[i] ?? [];
      if (quest.multiple) return { questionId: quest.id, selectedLabels: picked };
      return { questionId: quest.id, selectedLabel: picked[0] ?? quest.options[0] ?? "" };
    });
    const id = q.userInputId;
    setQuestion(undefined);
    void engine
      .answerUserInput(id, answers)
      .catch((err: unknown) =>
        push(toLine("notice", `answer failed: ${String((err as Error).message ?? err)}`)),
      );
  };

  const runSlash = (text: string): void => {
    const [cmd, ...args] = text.split(/\s+/).filter((s) => s.length > 0);
    if (cmd === "/quit" || cmd === "/exit") {
      exit();
      return;
    }
    if (cmd === "/clear") {
      setLines([]);
      return;
    }
    if (cmd === "/tasks") {
      void (async () => {
        const store = props.tasks;
        const [op, ...a] = args;
        const show = (all: Task[]): void => {
          push(
            toLine(
              "notice",
              all.length === 0
                ? "no tasks"
                : all.map((t) => `[${t.status}] ${t.id} ${t.title}`).join("\n"),
            ),
          );
        };
        if (op === undefined || op === "list") {
          show(await store.list());
        } else if (op === "add" && a.length > 0) {
          const t = await store.add(a.join(" "));
          push(toLine("notice", `added ${t.id}`));
        } else if (op === "label" && a[0] !== undefined) {
          try {
            const t = await store.update(a[0], { labels: a.slice(1) });
            push(toLine("notice", `[${t.labels.join(",")}] ${t.id} ${t.title}`));
          } catch (err: unknown) {
            push(toLine("notice", String((err as Error).message ?? err)));
          }
        } else if (op === "retitle" && a[0] !== undefined && a.length > 1) {
          try {
            const t = await store.update(a[0], { title: a.slice(1).join(" ") });
            push(toLine("notice", `${t.id} ${t.title}`));
          } catch (err: unknown) {
            push(toLine("notice", String((err as Error).message ?? err)));
          }
        } else if ((op === "done" || op === "move") && a[0] !== undefined) {
          const status = (op === "done" ? "done" : a[1]) as TaskStatus;
          if (!(LANES as readonly string[]).includes(status)) {
            push(toLine("notice", `status must be one of: ${LANES.join(", ")}`));
          } else {
            try {
              const t = await store.setStatus(a[0], status);
              push(toLine("notice", `[${t.status}] ${t.id} ${t.title}`));
            } catch (err: unknown) {
              push(toLine("notice", String((err as Error).message ?? err)));
            }
          }
        } else if (op === "rm" && a[0] !== undefined) {
          push(toLine("notice", (await store.remove(a[0])) ? "removed" : "not found"));
        } else if (op === "clear") {
          push(toLine("notice", `cleared ${String(await store.clearDone())} done`));
        } else {
          push(toLine("notice", `usage: /tasks [add <title> | list | move <id> <${LANES.join("|")}> | done <id> | label <id> <labels...> | rm <id> | clear]`));
        }
        refreshTasks();
      })().catch((err: unknown) => {
        push(toLine("notice", `tasks failed: ${String((err as Error).message ?? err)}`));
      });
      return;
    }
    if (cmd === "/run" && args[0] !== undefined) {
      void (async () => {
        const id = args[0] as string;
        push(toLine("notice", `running ${id}…`));
        try {
          const { advanceCard } = await import("./lanes.js");
          const fileCfg = await loadConfig();
          const cfg = {
            ...fileCfg,
            ...(props.config.workspaceRoot === undefined
              ? {}
              : { workspaceRoot: props.config.workspaceRoot }),
          };
          const t = await advanceCard(props.home, cfg, id);
          push(
            toLine(
              "notice",
              `[${t.status}] ${t.id} ${t.title}${t.note ? ` — ${t.note.slice(0, 200)}` : ""}`,
            ),
          );
        } catch (err: unknown) {
          push(toLine("notice", `run failed: ${String((err as Error).message ?? err)}`));
        }
        refreshTasks();
      })().catch((err: unknown) => {
        push(toLine("notice", `run failed: ${String((err as Error).message ?? err)}`));
      });
      return;
    }
    if (cmd === "/wave") {
      void (async () => {
        push(toLine("notice", "wave started…"));
        try {
          const { runWave } = await import("./lanes.js");
          const fileCfg = await loadConfig();
          const cfg = {
            ...fileCfg,
            ...(props.config.workspaceRoot === undefined
              ? {}
              : { workspaceRoot: props.config.workspaceRoot }),
          };
          const limitArg = args.find((a) => a.startsWith("--limit="));
          const limit = limitArg === undefined ? undefined : Number(limitArg.slice(8));
          const doneCards = await runWave(props.home, cfg, { limit });
          push(
            toLine(
              "notice",
              doneCards.length === 0
                ? "no ready cards"
                : doneCards.map((t) => `[${t.status}] ${t.id} ${t.title}`).join("\n"),
            ),
          );
        } catch (err: unknown) {
          push(toLine("notice", `wave failed: ${String((err as Error).message ?? err)}`));
        }
        refreshTasks();
      })().catch((err: unknown) => {
        push(toLine("notice", `wave failed: ${String((err as Error).message ?? err)}`));
      });
      return;
    }
    if (cmd === "/sessions") {
      void props.memory
        .sessions()
        .then((list) => {
          push(
            toLine(
              "notice",
              list.length === 0
                ? "no past sessions"
                : list
                    .map((s) => `${s.sessionId} turns:${String(s.turns)} ${s.lastAt}\n  ${s.preview}`)
                    .join("\n"),
            ),
          );
        })
        .catch((err: unknown) => {
          push(toLine("notice", String((err as Error).message ?? err)));
        });
      return;
    }
    if (cmd === "/resume" && args[0] !== undefined) {
      const id = args[0] as string;
      void (async () => {
        push(toLine("notice", `resuming ${id}…`));
        try {
          await engine.close();
          const fresh = new Engine({ config: props.config, memory: props.memory });
          const sid = await fresh.resume(id);
          setEngine(fresh);
          setSessionId(sid);
          props.onRestart(fresh, sid);
          push(toLine("notice", `resumed ${sid}`));
        } catch (err: unknown) {
          push(toLine("notice", `resume failed: ${String((err as Error).message ?? err)}`));
        }
      })().catch((err: unknown) => {
        push(toLine("notice", `resume failed: ${String((err as Error).message ?? err)}`));
      });
      return;
    }
    if (cmd === "/help") {
      push(
        toLine(
          "notice",
          "commands: /model [provider model] · /recall <query> · /skills · /tasks · /run <id> · /wave · /sessions · /resume <id> · /clear · /quit",
        ),
      );
      return;
    }
    if (cmd === "/skills") {
      void props.skills.list().then((names) => {
        push(toLine("notice", names.length === 0 ? "no skills yet" : names.join("\n")));
      });
      return;
    }
    if (cmd === "/recall") {
      const q = args.join(" ");
      void props.memory.search(q, 5).then((hits) => {
        push(
          toLine(
            "notice",
            hits.length === 0 ? "(no matches)" : hits.map((h) => `- ${h.text.slice(0, 220)}`).join("\n"),
          ),
        );
      });
      return;
    }
    if (cmd === "/model") {
      void (async () => {
        if (args.length === 0) {
          const cfg = await loadConfig();
          push(
            toLine(
              "notice",
              `provider=${cfg.providerId ?? "(default)"} model=${cfg.modelId ?? "(default)"}`,
            ),
          );
          return;
        }
        const [providerId, modelId] = args;
        const next = await loadConfig().then((cfg) => ({
          ...cfg,
          providerId,
          modelId,
          ...(props.config.workspaceRoot === undefined
            ? {}
            : { workspaceRoot: props.config.workspaceRoot }),
        }));
        await saveConfig(next);
        await engine.close();
        const fresh = new Engine({ config: next, memory: props.memory });
        const id = await fresh.start();
        setEngine(fresh);
        setSessionId(id);
        setRoute({ provider: providerId ?? "(default)", model: modelId ?? "(default)" });
        props.onRestart(fresh, id);
        push(toLine("notice", `switched to provider=${providerId} model=${modelId} (session ${id})`));
      })().catch((err: unknown) => {
        push(toLine("notice", `model switch failed: ${String((err as Error).message ?? err)}`));
      });
      return;
    }
    push(toLine("notice", `unknown command ${cmd ?? ""} — /help`));
  };

  const submitBuffer = (): void => {
    const text = buffer;
    if (text.trim().length === 0) return;
    setHistory((prev) => [...prev, text]);
    setHIndex(-1);
    setBuffer("");
    setCursor(0);
    if (text.startsWith("/")) runSlash(text);
    else if (busy) push(toLine("notice", "a turn is already running (Ctrl+C to stop it)"));
    else submitPrompt(text);
  };

  const popup =
    buffer.startsWith("/") && !buffer.includes(" ") && approval === undefined && question === undefined
      ? COMMANDS.filter((c) => c.startsWith(buffer))
      : [];

  const popupSelected = popup.length > 0 ? (popup[((popupIndex % popup.length) + popup.length) % popup.length] ?? "") : "";

  /** Accept the highlighted completion. Enter/Tab pick it; arg-less commands run at once. */
  const acceptCompletion = (): boolean => {
    if (popupSelected === "" || COMMANDS.includes(buffer)) return false;
    setPopupIndex(0);
    setHIndex(-1);
    if (NO_ARG_COMMANDS.has(popupSelected)) {
      setBuffer("");
      setCursor(0);
      setHistory((prev) => [...prev, popupSelected]);
      runSlash(popupSelected);
    } else {
      const next = `${popupSelected} `;
      setBuffer(next);
      setCursor(next.length);
    }
    return true;
  };

  useInput((input, key) => {
    if (approval !== undefined) {
      const n = Number(input);
      if (Number.isInteger(n) && n >= 1 && n <= approval.choices.length) {
        approval.resolve(approval.choices[n - 1]?.id ?? "");
      } else if (key.upArrow) {
        setApproval({ ...approval, index: (approval.index + approval.choices.length - 1) % approval.choices.length });
      } else if (key.downArrow) {
        setApproval({ ...approval, index: (approval.index + 1) % approval.choices.length });
      } else if (key.return) {
        approval.resolve(approval.choices[approval.index]?.id ?? "");
      }
      return;
    }
    if (question !== undefined) {
      const cur = question.questions[question.qi];
      if (cur === undefined) return;
      if (key.upArrow) {
        setQuestion({ ...question, index: (question.index + cur.options.length - 1) % cur.options.length });
      } else if (key.downArrow) {
        setQuestion({ ...question, index: (question.index + 1) % cur.options.length });
      } else if (input === " " && cur.multiple) {
        const label = cur.options[question.index] ?? "";
        const picked = question.picked.map((arr, i) =>
          i === question.qi
            ? arr.includes(label)
              ? arr.filter((l) => l !== label)
              : [...arr, label]
            : arr,
        );
        setQuestion({ ...question, picked });
      } else if (key.return || (!cur.multiple && Number.isInteger(Number(input)))) {
        const n = Number(input);
        const label =
          !cur.multiple && Number.isInteger(n) && n >= 1 && n <= cur.options.length
            ? (cur.options[n - 1] ?? "")
            : (cur.options[question.index] ?? "");
        const picked = question.picked.map((arr, i) => (i === question.qi ? [label] : arr));
        const next = { ...question, picked };
        if (question.qi + 1 < question.questions.length) {
          setQuestion({ ...next, qi: question.qi + 1, index: 0 });
        } else {
          finishQuestion(next);
        }
      }
      return;
    }
    if (key.ctrl && (input === "c" || input === "C")) {
      if (busy) {
        void engine.interruptActive().then(() => {
          push(toLine("notice", "interrupted — type to redirect, or wait for the turn to settle"));
        });
      } else {
        exit();
      }
      return;
    }
    if (key.return) {
      if (acceptCompletion()) return;
      submitBuffer();
      return;
    }
    if (input === "\n") {
      setBuffer(buffer.slice(0, cursor) + "\n" + buffer.slice(cursor));
      setCursor(cursor + 1);
      return;
    }
    if (key.tab) {
      if (acceptCompletion()) return;
      return;
    }
    if (key.upArrow) {
      if (popup.length > 0) {
        setPopupIndex((popupIndex + popup.length - 1) % popup.length);
      } else if (history.length > 0) {
        const next = hIndex === -1 ? history.length - 1 : Math.max(0, hIndex - 1);
        setHIndex(next);
        const h = history[next] ?? "";
        setBuffer(h);
        setCursor(h.length);
      }
      return;
    }
    if (key.downArrow) {
      if (popup.length > 0) {
        setPopupIndex((popupIndex + 1) % popup.length);
      } else if (hIndex !== -1) {
        const next = hIndex + 1;
        if (next >= history.length) {
          setHIndex(-1);
          setBuffer("");
          setCursor(0);
        } else {
          setHIndex(next);
          const h = history[next] ?? "";
          setBuffer(h);
          setCursor(h.length);
        }
      }
      return;
    }
    if (key.leftArrow) {
      setCursor(Math.max(0, cursor - 1));
      return;
    }
    if (key.rightArrow) {
      setCursor(Math.min(buffer.length, cursor + 1));
      return;
    }
    if (key.backspace) {
      if (cursor > 0) {
        setBuffer(buffer.slice(0, cursor - 1) + buffer.slice(cursor));
        setCursor(cursor - 1);
      }
      return;
    }
    if (key.delete) {
      if (cursor < buffer.length) setBuffer(buffer.slice(0, cursor) + buffer.slice(cursor + 1));
      return;
    }
    if (key.escape) {
      setPopupIndex(0);
      return;
    }
    if (input.length > 0 && !key.ctrl && !key.meta) {
      setBuffer(buffer.slice(0, cursor) + input + buffer.slice(cursor));
      setCursor(cursor + input.length);
      setHIndex(-1);
      setPopupIndex(0);
    }
  });

  return (
    <Box flexDirection="column">
      <Banner sessionId={sessionId} />
      {promptsSent === 0 && <FrontPage stats={props.stats} />}
      {lines.map((line) => {
        const label = roleLabel(line.role);
        return (
          <Box key={line.key}>
            {label !== "" && <Text color={roleColor(line.role)}>{label} </Text>}
            <Text
              color={line.role === "tool" || line.role === "thought" ? museTheme.muted : undefined}
            >
              {line.text}
            </Text>
          </Box>
        );
      })}
      {busy && <Activity start={turnStart} now={now} working={drafts.length > 0} />}
      {taskList.length > 0 &&
        (() => {
          const count = (s: Task["status"]): number => taskList.filter((t) => t.status === s).length;
          const blocked = count("blocked");
          const open = taskList.filter((t) => t.status !== "done").slice(0, 4);
          const marker = (s: Task["status"]): string =>
            s === "blocked" ? "! " : s === "ready" || s === "backlog" ? "○ " : "▸ ";
          return (
            <Box
              flexDirection="column"
              borderStyle="round"
              borderColor={blocked > 0 ? museTheme.warn : museTheme.border}
              marginTop={1}
              paddingX={1}
            >
              <Text bold color={museTheme.primary}>
                tasks
              </Text>
              {open.map((t) => (
                <Text key={t.id}>
                  <Text color={t.status === "blocked" ? museTheme.warn : museTheme.accent}>
                    {marker(t.status)}
                  </Text>
                  {t.title} <Text color={museTheme.muted}>{t.id}</Text>
                </Text>
              ))}
              <Text color={museTheme.muted}>
                ready {count("ready")} · building {count("building")} · qa {count("qa")} · review{" "}
                {count("review")} · blocked {blocked} · done {count("done")} · /tasks to manage
              </Text>
            </Box>
          );
        })()}
      {drafts.map((d) => (
        <Box key={d.itemId}>
          <Text>{d.text}▍</Text>
        </Box>
      ))}
      {approval !== undefined && (
        <Box flexDirection="column" borderStyle="round" borderColor={museTheme.warn}>
          <Text bold>
            approval{approval.toolName ? ` · ${approval.toolName}` : ""}
            {approval.subject ? ` — ${approval.subject}` : ""}
          </Text>
          {approval.choices.map((c, i) => (
            <Text key={c.id} color={i === approval.index ? museTheme.accent : undefined}>
              {i === approval.index ? "❯ " : "  "}[{i + 1}] {c.label}
            </Text>
          ))}
          <Text color={museTheme.muted}>number or ↑↓ + Enter</Text>
        </Box>
      )}
      {question !== undefined &&
        (() => {
          const cur = question.questions[question.qi];
          if (cur === undefined) return undefined;
          return (
            <Box flexDirection="column" borderStyle="round" borderColor={museTheme.accent}>
              <Text bold>
                {cur.header} ({question.qi + 1}/{question.questions.length})
              </Text>
              <Text>{cur.question}</Text>
              {cur.options.map((label, i) => {
                const checked = (question.picked[question.qi] ?? []).includes(label);
                return (
                  <Text key={label} color={i === question.index ? museTheme.accent : undefined}>
                    {i === question.index ? "❯ " : "  "}[{i + 1}] {checked ? "[x] " : ""}
                    {label}
                  </Text>
                );
              })}
              <Text color={museTheme.muted}>
                    {cur.multiple ? "space toggles, Enter confirms" : "number or ↑↓ + Enter"}
                  </Text>
            </Box>
          );
        })()}
      {popup.length > 0 && (
        <Box marginTop={1}>
          {popup.map((c, i) => (
            <Text key={c} color={i === popupIndex % popup.length ? museTheme.accent : museTheme.muted}>
              {c}{" "}
            </Text>
          ))}
        </Box>
      )}
      <Box
        borderStyle="round"
        borderColor={busy ? museTheme.warn : museTheme.border}
        flexDirection="column"
        marginTop={1}
        paddingX={1}
      >
        <ComposerView buffer={buffer} cursor={cursor} />
      </Box>
      <Box marginTop={1} backgroundColor={museTheme.statusBg} paddingX={1}>
        <Text color={museTheme.statusFg}>
          {sessionId.slice(0, 8)} · {route.provider}/{route.model} · {busy ? "working…" : "idle"}
        </Text>
      </Box>
      <Box>
        <Text color={museTheme.muted}>
          {popup.length > 0
            ? "↑↓ select · Enter/Tab accept · Esc close"
            : "Enter send · Ctrl+J newline · ↑↓ history · Tab complete · Ctrl+C stop/exit"}
        </Text>
      </Box>
    </Box>
  );
}

export async function runTui(opts: TuiOptions): Promise<void> {
  const memory = new Memory(join(opts.home, "memory"));
  const skills = new SkillStore(join(opts.home, "skills"));
  const taskStore = new TaskStore(opts.home);
  const [skillNames, entries] = await Promise.all([skills.list(), memory.readAll()]);
  const stats: FrontStats = {
    workspace: opts.config.workspaceRoot ?? process.cwd(),
    skills: skillNames.length,
    turns: entries.length,
  };
  const engine = new Engine({
    config: opts.config,
    memory,
    ...(opts.museBin === undefined ? {} : { museBin: opts.museBin }),
  });
  const sessionId =
    opts.resumeId === undefined ? await engine.start() : await engine.resume(opts.resumeId);
  let current: Engine = engine;
  const app = render(
    <App
      engine={engine}
      memory={memory}
      skills={skills}
      tasks={taskStore}
      home={opts.home}
      config={opts.config}
      stats={stats}
      sessionId={sessionId}
      onRestart={(fresh) => {
        current = fresh;
      }}
    />,
    { exitOnCtrlC: false },
  );
  await app.waitUntilExit();
  await current.close();
  process.stdout.write(`${museBrand.goodbye}\n`);
}
