import { Canvas, Path2D, type CanvasRenderingContext2D } from "nsh";
import { colors } from "../theme";

export type IconName =
  | "cloud"
  | "bucket"
  | "folder"
  | "folder-open"
  | "folder-plus"
  | "file"
  | "image"
  | "code"
  | "markdown"
  | "archive"
  | "upload"
  | "download"
  | "link"
  | "copy"
  | "trash"
  | "rename"
  | "move"
  | "arrow-up"
  | "refresh"
  | "search"
  | "command"
  | "filter"
  | "layers"
  | "sync"
  | "settings"
  | "plus"
  | "close"
  | "check"
  | "chevron-right"
  | "chevron-down"
  | "panel-right"
  | "panel-bottom"
  | "table"
  | "grid"
  | "play"
  | "pause"
  | "retry"
  | "globe"
  | "shield"
  | "clipboard"
  | "external"
  | "info"
  | "warn"
  | "sun"
  | "moon"
  | "key"
  | "switch-account";

type LucideElement =
  | { tag: "path"; d: string }
  | { tag: "circle"; cx: number; cy: number; r: number }
  | { tag: "ellipse"; cx: number; cy: number; rx: number; ry: number }
  | { tag: "rect"; x: number; y: number; width: number; height: number; rx?: number }
  | { tag: "line"; x1: number; y1: number; x2: number; y2: number };

const pathCache = new Map<string, Path2D>();

function getPath2D(d: string): Path2D {
  let cached = pathCache.get(d);
  if (!cached) {
    cached = new Path2D(d);
    pathCache.set(d, cached);
  }
  return cached;
}

function drawElement(cx: CanvasRenderingContext2D, el: LucideElement) {
  switch (el.tag) {
    case "path":
      cx.stroke(getPath2D(el.d));
      return;
    case "circle":
      cx.beginPath();
      cx.arc(el.cx, el.cy, el.r, 0, Math.PI * 2);
      cx.stroke();
      return;
    case "ellipse":
      cx.beginPath();
      cx.ellipse(el.cx, el.cy, el.rx, el.ry, 0, 0, Math.PI * 2);
      cx.stroke();
      return;
    case "rect":
      cx.beginPath();
      cx.roundRect(el.x, el.y, el.width, el.height, el.rx ?? 0);
      cx.stroke();
      return;
    case "line":
      cx.beginPath();
      cx.moveTo(el.x1, el.y1);
      cx.lineTo(el.x2, el.y2);
      cx.stroke();
      return;
  }
}

const glyphs: Record<IconName, LucideElement[]> = {
  cloud: [{ tag: "path", d: "M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" }],
  bucket: [
    { tag: "ellipse", cx: 12, cy: 5, rx: 9, ry: 3 },
    { tag: "path", d: "M3 5V19A9 3 0 0 0 21 19V5" },
    { tag: "path", d: "M3 12A9 3 0 0 0 21 12" },
  ],
  folder: [
    {
      tag: "path",
      d: "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z",
    },
  ],
  "folder-open": [
    {
      tag: "path",
      d: "m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2",
    },
  ],
  "folder-plus": [
    { tag: "path", d: "M12 10v6" },
    { tag: "path", d: "M9 13h6" },
    {
      tag: "path",
      d: "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z",
    },
  ],
  file: [
    {
      tag: "path",
      d: "M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z",
    },
    { tag: "path", d: "M14 2v5a1 1 0 0 0 1 1h5" },
  ],
  image: [
    { tag: "rect", x: 3, y: 3, width: 18, height: 18, rx: 2 },
    { tag: "circle", cx: 9, cy: 9, r: 2 },
    { tag: "path", d: "m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" },
  ],
  code: [
    { tag: "path", d: "m16 18 6-6-6-6" },
    { tag: "path", d: "m8 6-6 6 6 6" },
  ],
  markdown: [
    {
      tag: "path",
      d: "M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z",
    },
    { tag: "path", d: "M14 2v5a1 1 0 0 0 1 1h5" },
    { tag: "path", d: "M10 9H8" },
    { tag: "path", d: "M16 13H8" },
    { tag: "path", d: "M16 17H8" },
  ],
  archive: [
    { tag: "rect", x: 2, y: 3, width: 20, height: 5, rx: 1 },
    { tag: "path", d: "M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8" },
    { tag: "path", d: "M10 12h4" },
  ],
  upload: [
    { tag: "path", d: "M12 3v12" },
    { tag: "path", d: "m17 8-5-5-5 5" },
    { tag: "path", d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" },
  ],
  download: [
    { tag: "path", d: "M12 15V3" },
    { tag: "path", d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" },
    { tag: "path", d: "m7 10 5 5 5-5" },
  ],
  link: [
    { tag: "path", d: "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" },
    { tag: "path", d: "M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" },
  ],
  copy: [
    { tag: "rect", x: 8, y: 8, width: 14, height: 14, rx: 2 },
    { tag: "path", d: "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" },
  ],
  trash: [
    { tag: "path", d: "M10 11v6" },
    { tag: "path", d: "M14 11v6" },
    { tag: "path", d: "M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" },
    { tag: "path", d: "M3 6h18" },
    { tag: "path", d: "M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" },
  ],
  rename: [
    {
      tag: "path",
      d: "M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z",
    },
    { tag: "path", d: "m15 5 4 4" },
  ],
  move: [
    { tag: "path", d: "M5 12h14" },
    { tag: "path", d: "m12 5 7 7-7 7" },
  ],
  "arrow-up": [
    { tag: "path", d: "m5 12 7-7 7 7" },
    { tag: "path", d: "M12 19V5" },
  ],
  refresh: [
    { tag: "path", d: "M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" },
    { tag: "path", d: "M21 3v5h-5" },
  ],
  search: [
    { tag: "path", d: "m21 21-4.34-4.34" },
    { tag: "circle", cx: 11, cy: 11, r: 8 },
  ],
  command: [
    {
      tag: "path",
      d: "M15 6v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3",
    },
  ],
  filter: [
    {
      tag: "path",
      d: "M10 20a1 1 0 0 0 .553.895l2 1A1 1 0 0 0 14 21v-7a2 2 0 0 1 .517-1.341L21.74 4.67A1 1 0 0 0 21 3H3a1 1 0 0 0-.742 1.67l7.225 7.989A2 2 0 0 1 10 14z",
    },
  ],
  layers: [
    {
      tag: "path",
      d: "M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z",
    },
    { tag: "path", d: "M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12" },
    { tag: "path", d: "M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17" },
  ],
  sync: [
    { tag: "path", d: "M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" },
    { tag: "path", d: "M21 3v5h-5" },
    { tag: "path", d: "M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" },
    { tag: "path", d: "M8 16H3v5" },
  ],
  settings: [
    {
      tag: "path",
      d: "M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915",
    },
    { tag: "circle", cx: 12, cy: 12, r: 3 },
  ],
  plus: [
    { tag: "path", d: "M5 12h14" },
    { tag: "path", d: "M12 5v14" },
  ],
  close: [
    { tag: "path", d: "M18 6 6 18" },
    { tag: "path", d: "m6 6 12 12" },
  ],
  check: [{ tag: "path", d: "M20 6 9 17l-5-5" }],
  "chevron-right": [{ tag: "path", d: "m9 18 6-6-6-6" }],
  "chevron-down": [{ tag: "path", d: "m6 9 6 6 6-6" }],
  "panel-right": [
    { tag: "rect", x: 3, y: 3, width: 18, height: 18, rx: 2 },
    { tag: "path", d: "M15 3v18" },
  ],
  "panel-bottom": [
    { tag: "rect", x: 3, y: 3, width: 18, height: 18, rx: 2 },
    { tag: "path", d: "M3 15h18" },
  ],
  table: [
    { tag: "path", d: "M12 3v18" },
    { tag: "rect", x: 3, y: 3, width: 18, height: 18, rx: 2 },
    { tag: "path", d: "M3 9h18" },
    { tag: "path", d: "M3 15h18" },
  ],
  grid: [
    { tag: "rect", x: 3, y: 3, width: 7, height: 7, rx: 1 },
    { tag: "rect", x: 14, y: 3, width: 7, height: 7, rx: 1 },
    { tag: "rect", x: 14, y: 14, width: 7, height: 7, rx: 1 },
    { tag: "rect", x: 3, y: 14, width: 7, height: 7, rx: 1 },
  ],
  play: [
    {
      tag: "path",
      d: "M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z",
    },
  ],
  pause: [
    { tag: "rect", x: 14, y: 3, width: 5, height: 18, rx: 1 },
    { tag: "rect", x: 5, y: 3, width: 5, height: 18, rx: 1 },
  ],
  retry: [
    { tag: "path", d: "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" },
    { tag: "path", d: "M3 3v5h5" },
  ],
  globe: [
    { tag: "circle", cx: 12, cy: 12, r: 10 },
    { tag: "path", d: "M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" },
    { tag: "path", d: "M2 12h20" },
  ],
  shield: [
    {
      tag: "path",
      d: "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",
    },
    { tag: "path", d: "m9 12 2 2 4-4" },
  ],
  clipboard: [
    { tag: "rect", x: 8, y: 2, width: 8, height: 4, rx: 1 },
    { tag: "path", d: "M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" },
  ],
  external: [
    { tag: "path", d: "M15 3h6v6" },
    { tag: "path", d: "M10 14 21 3" },
    { tag: "path", d: "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" },
  ],
  info: [
    { tag: "circle", cx: 12, cy: 12, r: 10 },
    { tag: "path", d: "M12 16v-4" },
    { tag: "path", d: "M12 8h.01" },
  ],
  warn: [
    {
      tag: "path",
      d: "m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3",
    },
    { tag: "path", d: "M12 9v4" },
    { tag: "path", d: "M12 17h.01" },
  ],
  sun: [
    { tag: "circle", cx: 12, cy: 12, r: 4 },
    { tag: "path", d: "M12 2v2" },
    { tag: "path", d: "M12 20v2" },
    { tag: "path", d: "m4.93 4.93 1.41 1.41" },
    { tag: "path", d: "m17.66 17.66 1.41 1.41" },
    { tag: "path", d: "M2 12h2" },
    { tag: "path", d: "M20 12h2" },
    { tag: "path", d: "m6.34 17.66-1.41 1.41" },
    { tag: "path", d: "m19.07 4.93-1.41 1.41" },
  ],
  moon: [
    {
      tag: "path",
      d: "M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401",
    },
  ],
  key: [
    { tag: "path", d: "m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4" },
    { tag: "path", d: "m21 2-9.6 9.6" },
    { tag: "circle", cx: 7.5, cy: 15.5, r: 5.5 },
  ],
  "switch-account": [
    { tag: "path", d: "m16 3 4 4-4 4" },
    { tag: "path", d: "M20 7H4" },
    { tag: "path", d: "m8 21-4-4 4-4" },
    { tag: "path", d: "M4 17h16" },
  ],
};

/** All registered icon names, exposed for visual inspection galleries. */
export const ALL_ICON_NAMES = Object.keys(glyphs) as IconName[];

/** Crisp Lucide icon on a 24 × 24 grid rendered via NSH `<Canvas>` + `Path2D`. */
export function Icon(props: { name: IconName; size?: number; tint?: string; weight?: number }) {
  const size = props.size ?? 16;
  return (
    <Canvas
      style={{ pointerEvents: "none", width: size, height: size, flexShrink: 0 }}
      draw={(cx, { width }) => {
        cx.scale(width / 24, width / 24);
        cx.strokeStyle = props.tint ?? colors.text;
        cx.fillStyle = props.tint ?? colors.text;
        cx.lineWidth = props.weight ?? 1.9;
        cx.lineCap = "round";
        cx.lineJoin = "round";
        for (const el of glyphs[props.name]) drawElement(cx, el);
      }}
    />
  );
}

export function fileIconForKey(key: string, isDir: boolean): IconName {
  if (isDir) return "folder";
  const lower = key.toLowerCase();
  if (/\.(png|jpe?g|gif|webp|bmp|svg|ico|avif)$/.test(lower)) return "image";
  if (/\.(md|markdown|mdx)$/.test(lower)) return "markdown";
  if (/\.(zip|tar|gz|tgz|7z|rar|bz2|xz)$/.test(lower)) return "archive";
  if (/\.(json|ya?ml|toml|ts|tsx|js|jsx|rs|py|go|css|html|xml|txt|log|sql|sh)$/.test(lower)) return "code";
  return "file";
}
