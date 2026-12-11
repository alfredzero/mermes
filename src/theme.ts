/** Muse blue-and-white theme for the mermes TUI (Hermes layout, Muse colors). */
export interface MuseTheme {
  primary: string;
  accent: string;
  border: string;
  text: string;
  muted: string;
  prompt: string;
  ok: string;
  error: string;
  warn: string;
  tool: string;
  statusBg: string;
  statusFg: string;
}

export interface MuseBrand {
  name: string;
  icon: string;
  prompt: string;
  welcome: string;
  goodbye: string;
  tool: string;
  helpHeader: string;
}

export const museTheme: MuseTheme = {
  primary: "#4DABF7",
  accent: "#74C0FC",
  border: "#1971C2",
  text: "#FFFFFF",
  muted: "#8EA6C1",
  prompt: "#FFFFFF",
  ok: "#51CF66",
  error: "#FF6B6B",
  warn: "#FFC94D",
  tool: "#4DABF7",
  statusBg: "#1C4ED8",
  statusFg: "#FFFFFF",
};

export const museBrand: MuseBrand = {
  name: "mermes",
  icon: "✦",
  prompt: "❯",
  welcome: "Type your message or /help for commands.",
  goodbye: "Goodbye! ✦",
  tool: "┊",
  helpHeader: "Commands",
};

/** Braille spinner frames for thinking/working indicators. */
export const spinnerFrames: readonly string[] = [
  "⠋",
  "⠙",
  "⠹",
  "⠸",
  "⠼",
  "⠴",
  "⠦",
  "⠧",
  "⠇",
  "⠏",
];

/** Blue diamond hero mark, Hermes-banner style. */
export const heroArt: readonly string[] = [
  "    ◆    ",
  "   ◆◆◆   ",
  "  ◆◆◆◆◆  ",
  " ◆◆◆◆◆◆◆ ",
  "  ◆◆◆◆◆  ",
  "   ◆◆◆   ",
  "    ◆    ",
];
