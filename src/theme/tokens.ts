import type { Tokens, ViewStyle } from "nsh";
import { colorScheme, token } from "nsh";
import finishes from "./finishes.json";

/** Reactive dark mode predicate matching NSH's active color scheme. */
export const isDark = () => colorScheme() !== "light";

function themed<T extends object>(dark: T, light: T): T {
  const out = {} as T;
  for (const key of Object.keys(dark) as (keyof T)[]) {
    Object.defineProperty(out, key, {
      enumerable: true,
      get: () => (isDark() ? dark : light)[key],
    });
  }
  return out;
}

function makeTokens<K extends string>(names: Record<K, keyof Tokens>): Record<K, string> {
  const out = {} as Record<K, string>;
  for (const key of Object.keys(names) as K[]) {
    Object.defineProperty(out, key, {
      enumerable: true,
      get: () => token(names[key]),
    });
  }
  return out;
}

/** Semantic color roles read directly from `theme.json`. */
export interface Palette {
  background: string;
  surface: string;
  inset: string;
  raised: string;
  field: string;
  fieldBorder: string;
  border: string;
  line: string;
  text: string;
  muted: string;
  faint: string;
  accent: string;
  accentFill: string;
  onAccent: string;
  primary: string;
  onPrimary: string;
  sidebar: string;
  sidebarSelected: string;
  sidebarBorder: string;
  track: string;
  knob: string;
  code: string;
  info: string;
  warn: string;
  danger: string;
  up: string;
  down: string;
  scrim: string;
}

export const colors: Palette = makeTokens<keyof Palette>({
  background: "background",
  surface: "card",
  inset: "inset",
  raised: "raised",
  field: "field",
  fieldBorder: "input",
  border: "border",
  line: "line",
  text: "foreground",
  muted: "muted-foreground",
  faint: "faint",
  accent: "brand",
  accentFill: "brand-fill",
  onAccent: "on-brand",
  primary: "primary",
  onPrimary: "primary-foreground",
  sidebar: "sidebar",
  sidebarSelected: "sidebar-accent",
  sidebarBorder: "sidebar-border",
  track: "track",
  knob: "knob",
  code: "code",
  info: "info",
  warn: "warn",
  danger: "destructive",
  up: "up",
  down: "down",
  scrim: "scrim",
});

export const tints = makeTokens({
  accent: "brand-tint",
  info: "info-tint",
  warn: "warn-tint",
  danger: "destructive-tint",
  up: "up-tint",
  down: "down-tint",
});

export type Tone = "neutral" | "accent" | "info" | "warn" | "danger" | "up" | "down";

export const toneColor = (tone: Tone) => (tone === "neutral" ? colors.muted : colors[tone]);
export const toneTint = (tone: Tone) => (tone === "neutral" ? colors.raised : tints[tone]);

/** Applies alpha opacity over any theme token color cleanly. */
export function alpha(color: string, a: number): string {
  return `color-mix(in srgb, ${color} ${Math.round(a * 100)}%, transparent)`;
}

export interface Finish {
  backgroundColor?: string;
  backgroundImage?: string;
  boxShadow: string;
  borderColor?: string;
  backdropFilter?: string;
}

export const finish = themed<
  Record<
    | "card"
    | "inset"
    | "field"
    | "raised"
    | "hover"
    | "pressed"
    | "primary"
    | "danger"
    | "track"
    | "fill"
    | "knob"
    | "knobOn"
    | "thumb"
    | "on"
    | "menu"
    | "glass",
    Finish
  >
>(finishes.dark, finishes.light);

export const radius = {
  get card() {
    return token("radius-card");
  },
  get inset() {
    return token("radius");
  },
  get control() {
    return token("radius-control");
  },
};

export const hovered = (): ViewStyle => ({
  backgroundColor: alpha(colors.text, 0.05),
});

export const focusRing = (offset = 0): ViewStyle => ({
  borderColor: token("ring"),
  outlineStyle: "solid",
  outlineWidth: 3,
  outlineColor: alpha(token("ring"), 0.2),
  outlineOffset: offset,
});

export const backdrop = (): ViewStyle => ({
  backgroundColor: colors.scrim,
});
