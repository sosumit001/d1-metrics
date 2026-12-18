// Your name and accent colour. The accent is adjusted per theme so it stays
// readable (3:1 against the page in light and dark), and becomes the first
// chart colour only if it stays distinguishable from the others, including
// for colour-blind readers; otherwise the charts keep their checked palette.
//
// The checks follow the dataviz validator: OKLab distance ×100, colour-blind
// views simulated with Machado, Oliveira & Fernandes (2009) at full severity.

export const DEFAULT_NAME = "d1-metrics";
export const DEFAULT_ACCENT = "#e2702a";

// The chart palette, the pages it sits on, and spare colours the charts can
// draw on when your accent takes one's place. Each is inside the validator's
// lightness band and reads at 3:1 on its page.
const MODES = {
  light: {
    surface: "#fefefe",
    band: [0.5, 0.7],
    palette: ["#d9651c", "#0f939c", "#6b3f80", "#6f8f47", "#b04a82"], // orange, teal, plum, green, rose
    spare: ["#2f6bd0", "#a07a00"], // blue, gold
    warning: "#b42318",
  },
  dark: {
    surface: "#2e2f32",
    band: [0.58, 0.7],
    palette: ["#e2702a", "#1ea8af", "#946aad", "#86ad4f", "#d0679c"],
    spare: ["#5b8def", "#b8901a"],
    warning: "#ff7a6b",
  },
} as const;
type Mode = keyof typeof MODES;

const CVD_MIN = 8;
const NORMAL_MIN = 15;
const CHROMA_MIN = 0.1;
const SAME = 10;

export interface Brand {
  name: string;
  accent: string; // as chosen, #rrggbb
}

export interface Theme extends Brand {
  light: { accent: string; series: string[] };
  dark: { accent: string; series: string[] };
  charts: boolean; // the accent leads the charts too
  notes: string[]; // plain sentences, for Setup
  css: string; // overrides, empty for the defaults
}

// ------------------------------------------------------------- colour math

export function parseHex(input: string): string | null {
  const v = input.trim().toLowerCase();
  const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/.exec(v);
  if (!m) return null;
  const h = m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join("") : m[1]!;
  return `#${h}`;
}

const toLin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const lin = (hex: string): [number, number, number] => [1, 3, 5].map((i) => toLin(parseInt(hex.slice(i, i + 2), 16) / 255)) as [number, number, number];

function labFromLin([r, g, b]: number[]): [number, number, number] {
  const l = Math.cbrt(0.4122214708 * r! + 0.5363325363 * g! + 0.0514459929 * b!);
  const m = Math.cbrt(0.2119034982 * r! + 0.6806995451 * g! + 0.1073969566 * b!);
  const s = Math.cbrt(0.0883024619 * r! + 0.2817188376 * g! + 0.6299787005 * b!);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function linFromLab(L: number, a: number, b: number): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

export function oklch(hex: string): [number, number, number] {
  const [L, a, b] = labFromLin(lin(hex));
  return [L, Math.hypot(a, b), Math.atan2(b, a)];
}

// The closest colour on screen to an OKLCH lightness, chroma and hue:
// chroma comes down until it fits.
function fromOklch(L: number, C: number, h: number): string {
  for (let c = C; c >= 0; c -= 0.002) {
    const rgb = linFromLab(L, c * Math.cos(h), c * Math.sin(h));
    if (rgb.every((v) => v >= -0.0005 && v <= 1.0005)) {
      return `#${rgb.map((v) => Math.round(Math.min(1, Math.max(0, toSrgb(Math.min(1, Math.max(0, v))))) * 255).toString(16).padStart(2, "0")).join("")}`;
    }
  }
  return "#808080";
}

const luminance = (hex: string) => {
  const [r, g, b] = lin(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
}

const MACHADO = {
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
};
function seen(hex: string, kind?: keyof typeof MACHADO): [number, number, number] {
  const c = lin(hex);
  if (!kind) return labFromLin(c);
  const M = MACHADO[kind];
  return labFromLin(M.map((row) => Math.max(0, Math.min(1, row[0]! * c[0] + row[1]! * c[1] + row[2]! * c[2]))));
}
export function deltaE(a: string, b: string, kind?: keyof typeof MACHADO): number {
  const [p, q] = [seen(a, kind), seen(b, kind)];
  return 100 * Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

// ------------------------------------------------------------- the theme

// The accent for one theme: lightness inside the band, then nudged until it
// reads at 3:1 on the page.
function accentFor(hex: string, mode: Mode): string {
  const { surface, band } = MODES[mode];
  const [L0, C, h] = oklch(hex);
  let L = Math.min(band[1], Math.max(band[0], L0));
  let out = fromOklch(L, C, h);
  for (let i = 0; i < 60 && contrast(out, surface) < 3; i++) {
    L += mode === "light" ? -0.005 : 0.005;
    out = fromOklch(L, C, h);
  }
  return out;
}

const apart = (x: string, y: string) => Math.min(deltaE(x, y, "protan"), deltaE(x, y, "deutan"));

// The chart colours with your accent first: four more from the palette and
// the spares, in the palette's order where possible, so that neighbours stay
// apart for colour-blind readers (8) and for everyone (15), and no two are
// near-twins (10). Light and dark pick the same colours, in the same order,
// so a series keeps its colour when the theme changes. Null when the accent
// can't lead (too grey, or nothing fits around it).
function chartsFor(accents: Record<Mode, string>): Record<Mode, string[]> | null {
  const modes = ["light", "dark"] as const;
  if (modes.some((m) => oklch(accents[m])[1] < CHROMA_MIN)) return null;
  const pool = (m: Mode) => [...MODES[m].palette, ...MODES[m].spare];
  const size = pool("light").length;
  const fits = (m: Mode, chosen: number[], next: number) => {
    const colours = [accents[m], ...chosen.map((i) => pool(m)[i]!)];
    const c = pool(m)[next]!;
    const last = colours.at(-1)!;
    return apart(last, c) >= CVD_MIN && deltaE(last, c) >= NORMAL_MIN && colours.every((p) => deltaE(p, c) >= SAME);
  };
  const chosen: number[] = [];
  const search = (): boolean => {
    if (chosen.length === 4) return true;
    for (let i = 0; i < size; i++) {
      if (chosen.includes(i) || !modes.every((m) => fits(m, chosen, i))) continue;
      chosen.push(i);
      if (search()) return true;
      chosen.pop();
    }
    return false;
  };
  if (!search()) return null;
  return { light: [accents.light, ...chosen.map((i) => pool("light")[i]!)], dark: [accents.dark, ...chosen.map((i) => pool("dark")[i]!)] };
}

export function resolveTheme(brand: Partial<Brand>): Theme {
  const name = cleanName(brand.name) ?? DEFAULT_NAME;
  const accent = (brand.accent && parseHex(brand.accent)) || DEFAULT_ACCENT;
  const base = { light: [...MODES.light.palette], dark: [...MODES.dark.palette] };
  if (accent === DEFAULT_ACCENT) {
    return { name, accent, light: { accent: "#d9651c", series: base.light }, dark: { accent, series: base.dark }, charts: true, notes: [], css: "" };
  }
  const light = accentFor(accent, "light");
  const dark = accentFor(accent, "dark");
  const picked = chartsFor({ light, dark });
  const charts = picked !== null;
  const notes: string[] = [];
  const changed = [light !== accent ? `${light} in light` : "", dark !== accent ? `${dark} in dark` : ""].filter(Boolean);
  if (changed.length) notes.push(`Shown as ${changed.join(" and ")}, so it reads clearly on the page.`);
  notes.push(
    charts
      ? "Charts lead with it, and the other chart colours are rearranged around it so neighbours stay easy to tell apart, including for colour-blind readers."
      : oklch(light)[1] < CHROMA_MIN
        ? "Charts keep their own colours: a colour this close to grey reads as \"other\" in a chart."
        : "Charts keep their own colours: no set of chart colours around it stays easy to tell apart.",
  );
  if (deltaE(light, MODES.light.warning) < NORMAL_MIN || deltaE(dark, MODES.dark.warning) < NORMAL_MIN) {
    notes.push("It's close to the red used for \"Needs fixing\", which keeps its icon and label.");
  }
  const t = {
    light: { accent: light, series: picked?.light ?? base.light },
    dark: { accent: dark, series: picked?.dark ?? base.dark },
  };
  const vars = (m: { accent: string; series: string[] }) => `--accent: ${m.accent}; ${m.series.map((c, i) => `--series-${i + 1}: ${c};`).join(" ")}`;
  const css = `:root { ${vars(t.light)} }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { ${vars(t.dark)} } }
:root[data-theme="dark"] { ${vars(t.dark)} }`;
  return { name, accent, ...t, charts, notes, css };
}

export function cleanName(input: string | null | undefined): string | null {
  const v = (input ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
  return v || null;
}

// Where the brand comes from: what an admin set on Setup, else the
// deployment's config (BRAND_NAME, BRAND_ACCENT), else the defaults.
export function pickBrand(saved: string | null | undefined, env: { BRAND_NAME?: string; BRAND_ACCENT?: string }): Brand & { from: "setup" | "config" | "default" } {
  let fromSetup: Partial<Brand> = {};
  try {
    const v = JSON.parse(saved ?? "") as Partial<Brand>;
    if (v && typeof v === "object") fromSetup = v;
  } catch {
    // nothing saved
  }
  const setupName = cleanName(fromSetup.name);
  const setupAccent = fromSetup.accent ? parseHex(fromSetup.accent) : null;
  if (setupName || setupAccent) {
    return { name: setupName ?? cleanName(env.BRAND_NAME) ?? DEFAULT_NAME, accent: setupAccent ?? parseHex(env.BRAND_ACCENT ?? "") ?? DEFAULT_ACCENT, from: "setup" };
  }
  const name = cleanName(env.BRAND_NAME);
  const accent = parseHex(env.BRAND_ACCENT ?? "");
  return { name: name ?? DEFAULT_NAME, accent: accent ?? DEFAULT_ACCENT, from: name || accent ? "config" : "default" };
}

// Puts the brand into a page d1-metrics drew.
export function applyTheme(page: string, theme: Theme, escape: (s: string) => string): string {
  if (theme.name === DEFAULT_NAME && !theme.css) return page;
  let out = page;
  if (theme.name !== DEFAULT_NAME) {
    out = out.replaceAll(`<span class="brand-name">${DEFAULT_NAME}</span>`, `<span class="brand-name">${escape(theme.name)}</span>`).replace(` | ${DEFAULT_NAME}</title>`, ` | ${escape(theme.name)}</title>`);
  }
  if (theme.css) {
    out = out.replace("<!--brand-->", `<style>${theme.css}</style>`).replace(/%23e2702a/g, `%23${theme.dark.accent.slice(1)}`);
  }
  return out;
}
