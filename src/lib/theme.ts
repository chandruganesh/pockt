// Theme engine: every colour in the app comes from two accent colours and a mode.
// Users pick a preset or their own colours; the rest (backgrounds, glass, text, glows) is derived.
import { useSyncExternalStore } from "react";

export type Mode = "dark" | "light" | "auto";
export type ThemeSettings = { preset: string; accent: string; accent2: string; mode: Mode; effects: boolean };
export type Preset = { id: string; name: string; accent: string; accent2: string; mode: Mode; vibe: string };

export const PRESETS: Preset[] = [
  { id: "aurora", name: "Aurora", accent: "#3cf0c0", accent2: "#8b6cff", mode: "dark", vibe: "Mint and violet light" },
  { id: "nebula", name: "Nebula", accent: "#ff4fd8", accent2: "#5b7cff", mode: "dark", vibe: "Magenta deep space" },
  { id: "solar", name: "Solar", accent: "#ffb547", accent2: "#ff5d6c", mode: "dark", vibe: "Warm sunset glow" },
  { id: "glacier", name: "Glacier", accent: "#1aa7ec", accent2: "#7c5cff", mode: "light", vibe: "Crisp, bright and cool" },
  { id: "volt", name: "Volt", accent: "#c8ff3d", accent2: "#3dd9ff", mode: "dark", vibe: "Electric lime on black" },
  { id: "ocean", name: "Deep Ocean", accent: "#2de2e6", accent2: "#3a5bff", mode: "dark", vibe: "Cyan in the deep blue" },
  { id: "cyberpunk", name: "Cyberpunk", accent: "#f9f871", accent2: "#ff2a6d", mode: "dark", vibe: "Neon yellow and hot pink" },
  { id: "holo", name: "Holo", accent: "#7cf7ff", accent2: "#ff7cf5", mode: "dark", vibe: "Iridescent hologram" },
  { id: "royal", name: "Royal", accent: "#ffd166", accent2: "#9d4edd", mode: "dark", vibe: "Gold and purple" },
  { id: "ember", name: "Ember", accent: "#ff6b35", accent2: "#ffd23f", mode: "dark", vibe: "Glowing coals" },
  { id: "forest", name: "Forest Neon", accent: "#4ade80", accent2: "#14b8a6", mode: "dark", vibe: "Bioluminescent green" },
  { id: "rose", name: "Rose Quartz", accent: "#ff8fab", accent2: "#b388ff", mode: "dark", vibe: "Soft pink and lilac" },
  { id: "crimson", name: "Crimson", accent: "#ff3b5c", accent2: "#ff9f1c", mode: "dark", vibe: "Bold red heat" },
  { id: "lavender", name: "Lavender Mist", accent: "#8b7bff", accent2: "#ff8fc8", mode: "light", vibe: "Light and dreamy" },
  { id: "matcha", name: "Matcha", accent: "#5f9f3a", accent2: "#e0a43a", mode: "light", vibe: "Calm green and honey" },
  { id: "terracotta", name: "Terracotta", accent: "#e07a5f", accent2: "#3d5a80", mode: "light", vibe: "Warm clay and slate" },
  { id: "paper", name: "Paper", accent: "#111827", accent2: "#6b7280", mode: "light", vibe: "Minimal black and white" },
];

const KEY = "savestash:theme";
const DEFAULT: ThemeSettings = { preset: "aurora", accent: PRESETS[0].accent, accent2: PRESETS[0].accent2, mode: "dark", effects: true };

let settings: ThemeSettings = load();
const listeners = new Set<() => void>();

function load(): ThemeSettings {
  try { return { ...DEFAULT, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") }; } catch { return DEFAULT; }
}

export function useTheme(): ThemeSettings {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => settings);
}

export function setTheme(patch: Partial<ThemeSettings>) {
  settings = { ...settings, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* private mode */ }
  applyTheme();
  listeners.forEach((l) => l());
}

export function choosePreset(p: Preset) {
  setTheme({ preset: p.id, accent: p.accent, accent2: p.accent2, mode: p.mode });
}

// ---------- colour maths ----------
type HSL = [number, number, number];
function hexToHsl(hex: string): HSL {
  const n = parseInt(hex.replace("#", "").padEnd(6, "0").slice(0, 6), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max === min) return [0, 0, l * 100];
  const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s * 100, l * 100];
}
const hsl = ([h, s, l]: HSL, a = 1) => `hsl(${h.toFixed(1)} ${s.toFixed(1)}% ${l.toFixed(1)}% / ${a})`;
function luminance(hex: string) {
  const n = parseInt(hex.replace("#", ""), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

export function resolvedMode(s: ThemeSettings = settings): "dark" | "light" {
  if (s.mode !== "auto") return s.mode;
  return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

/** All CSS variables for a theme. Text colours are fixed per mode so contrast always holds. */
export function themeVars(s: ThemeSettings): Record<string, string> {
  const mode = resolvedMode(s);
  const a = hexToHsl(s.accent), b = hexToHsl(s.accent2);
  const h = a[0];
  const dark = mode === "dark";
  // Accent as readable text on the background: lighter on dark, deeper on light.
  const accentText: HSL = dark ? [a[0], Math.min(a[1], 95), Math.max(a[2], 68)] : [a[0], Math.min(a[1], 85), Math.min(a[2], 34)];
  const ink = luminance(s.accent) > 0.36 ? "#05070b" : "#ffffff";
  return {
    "--accent": s.accent,
    "--accent-2": s.accent2,
    "--accent-ink": ink,
    "--accent-text": hsl(accentText),
    "--glow": hsl(a, dark ? 0.45 : 0.3),
    "--glow-2": hsl(b, dark ? 0.4 : 0.25),
    "--bg": dark ? hsl([h, 30, 4.5]) : hsl([h, 35, 96.5]),
    "--bg-2": dark ? hsl([b[0], 35, 8]) : hsl([b[0], 40, 93]),
    "--surface": dark ? "rgba(255,255,255,0.055)" : "rgba(255,255,255,0.72)",
    "--surface-strong": dark ? hsl([h, 22, 9], 0.97) : "rgba(255,255,255,0.97)",
    "--surface-2": dark ? "rgba(255,255,255,0.09)" : hsl([h, 30, 90], 0.9),
    "--line": dark ? "rgba(255,255,255,0.11)" : hsl([h, 25, 20], 0.12),
    "--line-strong": dark ? "rgba(255,255,255,0.2)" : hsl([h, 25, 20], 0.22),
    "--text": dark ? "#f2f4f8" : "#0c1018",
    "--muted": dark ? "rgba(236,240,248,0.66)" : "rgba(14,20,32,0.64)",
    "--focus": dark ? "#ffffff" : "#0c1018",
    "--danger": dark ? "#ff8c8c" : "#b4232f",
    "--scheme": mode,
  };
}

export function applyTheme() {
  const vars = themeVars(settings);
  const root = document.documentElement;
  for (const [k, v] of Object.entries(vars)) if (k !== "--scheme") root.style.setProperty(k, v);
  root.style.colorScheme = vars["--scheme"];
  root.dataset.mode = vars["--scheme"];
  root.dataset.effects = settings.effects ? "on" : "off";
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute("content", vars["--bg"]));
  // Saved so index.html can paint the right background before the app loads (no white flash).
  try { localStorage.setItem("savestash:theme-bg", vars["--bg"]); } catch { /* ignore */ }
}

window.matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => { if (settings.mode === "auto") applyTheme(); });
