/**
 * Appearance, saved per device in localStorage and applied to <html> by an
 * inline script before the first paint (THEME_SCRIPT), then kept in step by
 * components/theme.tsx:
 *
 * - mode (system / light / dark) → data-theme
 * - a light look and a dark look, picked separately → data-light / data-dark;
 *   their colours are in app/globals.css
 * - the colour palette, a preset or the person's own → data-palette and the
 *   variables in VAR_NAMES on <html>; app/globals.css derives everything else
 *   from them, so every palette works in every look.
 */

export const THEMES = ["system", "light", "dark"] as const;
export type ThemePref = (typeof THEMES)[number];

export const LIGHT_LOOKS = ["cream", "white", "tinted"] as const;
export type LightLook = (typeof LIGHT_LOOKS)[number];
export const DARK_LOOKS = ["night", "dim", "black"] as const;
export type DarkLook = (typeof DARK_LOOKS)[number];
export const DEFAULT_LIGHT: LightLook = "cream";
export const DEFAULT_DARK: DarkLook = "night";
/** Every look, in the order of a palette entry's paper colours. */
export const LOOKS = [...LIGHT_LOOKS, ...DARK_LOOKS] as const;

export const THEME_KEY = "emanet-theme";
export const PALETTE_KEY = "emanet-palette";
export const LIGHT_KEY = "emanet-light";
export const DARK_KEY = "emanet-dark";
export const CUSTOM_KEY = "emanet-custom";

/** [lightness %, chroma, hue], as in CSS oklch(). */
type Lch = readonly [number, number, number];

export type PaletteColors = {
  /** Brand hue: the vault, buttons, the tint in text. */
  hue: number;
  /** Hue of the cream paper. */
  tint: number;
  /** Scales every brand-derived chroma: 0 is grey, 1 is normal. */
  sat: number;
  /** The accent (named "gold" after the default marigold), text on it, and a deeper shade for focus rings. */
  gold: Lch;
  goldInk: Lch;
  goldDeep: Lch;
};

/** In picker order: by brand hue, then the near-grey one. */
const PRESETS = {
  pine: { hue: 165, tint: 90, sat: 1, gold: [84, 0.15, 88], goldInk: [26, 0.05, 80], goldDeep: [58, 0.14, 70] },
  lagoon: { hue: 205, tint: 200, sat: 1, gold: [89, 0.15, 105], goldInk: [28, 0.06, 110], goldDeep: [58, 0.12, 105] },
  denim: { hue: 230, tint: 225, sat: 1.1, gold: [80, 0.12, 350], goldInk: [27, 0.06, 350], goldDeep: [57, 0.16, 355] },
  ocean: { hue: 250, tint: 245, sat: 1, gold: [76, 0.14, 38], goldInk: [25, 0.06, 30], goldDeep: [58, 0.16, 33] },
  indigo: { hue: 268, tint: 268, sat: 1.15, gold: [88, 0.17, 128], goldInk: [28, 0.06, 130], goldDeep: [58, 0.14, 135] },
  iris: { hue: 285, tint: 290, sat: 1, gold: [85, 0.12, 168], goldInk: [27, 0.05, 170], goldDeep: [56, 0.11, 170] },
  grape: { hue: 308, tint: 310, sat: 1.1, gold: [85, 0.11, 195], goldInk: [27, 0.045, 200], goldDeep: [56, 0.09, 200] },
  plum: { hue: 330, tint: 340, sat: 1, gold: [84, 0.1, 62], goldInk: [28, 0.06, 50], goldDeep: [60, 0.13, 50] },
  berry: { hue: 355, tint: 5, sat: 1.1, gold: [85, 0.09, 230], goldInk: [27, 0.05, 240], goldDeep: [55, 0.12, 245] },
  rose: { hue: 15, tint: 25, sat: 1, gold: [83, 0.09, 0], goldInk: [28, 0.07, 10], goldDeep: [57, 0.16, 10] },
  clay: { hue: 45, tint: 70, sat: 1, gold: [84, 0.08, 145], goldInk: [27, 0.05, 150], goldDeep: [55, 0.1, 150] },
  bronze: { hue: 75, tint: 80, sat: 1, gold: [82, 0.09, 295], goldInk: [28, 0.06, 295], goldDeep: [56, 0.14, 295] },
  olive: { hue: 115, tint: 100, sat: 1, gold: [78, 0.15, 55], goldInk: [26, 0.06, 45], goldDeep: [60, 0.16, 45] },
  forest: { hue: 145, tint: 120, sat: 1.1, gold: [80, 0.11, 25], goldInk: [27, 0.06, 25], goldDeep: [57, 0.15, 25] },
  graphite: { hue: 260, tint: 260, sat: 0.12, gold: [84, 0.135, 75], goldInk: [27, 0.06, 65], goldDeep: [60, 0.135, 60] },
} satisfies Record<string, PaletteColors>;

export type PresetPalette = keyof typeof PRESETS;
export type Palette = PresetPalette | "custom";
export const PRESET_COLORS: Record<PresetPalette, PaletteColors> = PRESETS;
export const PRESET_PALETTES = Object.keys(PRESETS) as PresetPalette[];
export const DEFAULT_PALETTE: PresetPalette = "pine";

/** The person's own palette: a brand hue, how colourful it is, an accent hue. */
export type CustomColors = { hue: number; sat: number; accent: number };
export const SAT_MAX = 1.3;

// ---- OKLCH → sRGB, to keep accents inside what screens show and to give
// the browser bar (<meta name="theme-color">) a hex colour.

function toLinearRgb([l, c, h]: Lch): [number, number, number] {
  const rad = (h * Math.PI) / 180;
  const a = c * Math.cos(rad);
  const b = c * Math.sin(rad);
  const L = l / 100;
  const lc = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const mc = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const sc = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * lc - 3.3077115913 * mc + 0.2309699292 * sc,
    -1.2684380046 * lc + 2.6097574011 * mc - 0.3413193965 * sc,
    -0.0041960863 * lc - 0.7034186147 * mc + 1.707614701 * sc,
  ];
}

function inGamut(color: Lch) {
  return toLinearRgb(color).every((v) => v >= -1e-4 && v <= 1 + 1e-4);
}

/** The most chroma, up to `cap`, that lightness `l` and hue `h` allow in sRGB. */
function fitChroma(l: number, h: number, cap: number) {
  if (inGamut([l, cap, h])) return cap;
  let lo = 0;
  let hi = cap;
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    if (inGamut([l, mid, h])) lo = mid;
    else hi = mid;
  }
  return Math.floor(lo * 1000) / 1000;
}

function toHex(color: Lch) {
  return `#${toLinearRgb(color)
    .map((v) => {
      const s = v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
      return Math.round(Math.min(1, Math.max(0, s)) * 255)
        .toString(16)
        .padStart(2, "0");
    })
    .join("")}`;
}

const css = ([l, c, h]: Lch) => `oklch(${l}% ${+c.toFixed(3)} ${h})`;

/** Hue colours for the custom palette's sliders and picker. */
export const brandColor = (hue: number, sat: number, l = 32) => css([l, 0.06 * sat, hue]);
export const accentColor = (hue: number) => css([84, fitChroma(84, hue, 0.15), hue]);

export function customPalette({ hue, sat, accent }: CustomColors): PaletteColors {
  return {
    hue,
    tint: hue,
    sat,
    gold: [84, fitChroma(84, accent, 0.15), accent],
    goldInk: [27, fitChroma(27, accent, 0.06), accent],
    goldDeep: [58, fitChroma(58, accent, 0.15), accent],
  };
}

/** Where "Custom" starts: the preset in use. */
export function seedCustom(preset: PresetPalette): CustomColors {
  const p = PRESETS[preset];
  return { hue: p.hue, sat: Math.min(p.sat, SAT_MAX), accent: p.gold[2] };
}

export function parseCustom(raw: string | null): CustomColors | null {
  if (!raw) return null;
  try {
    const { hue, sat, accent } = JSON.parse(raw) as Partial<CustomColors>;
    const ok = (v: unknown, max: number): v is number =>
      typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max;
    return ok(hue, 360) && ok(sat, SAT_MAX) && ok(accent, 360) ? { hue, sat, accent } : null;
  } catch {
    return null;
  }
}

/** Set on <html> by a palette, in this order in PaletteEntry. */
export const VAR_NAMES = ["--hue", "--tint", "--sat", "--gold", "--gold-ink", "--gold-deep"] as const;

/** A palette's VAR_NAMES values, and its paper as hex in each look (LOOKS order). */
export type PaletteEntry = readonly [vars: readonly string[], paper: readonly string[]];

/** Each look's --paper; keep in sync with app/globals.css. */
function paperOf(look: (typeof LOOKS)[number], p: PaletteColors) {
  switch (look) {
    case "cream":
      return toHex([96.8, 0.008 * p.sat, p.tint]);
    case "white":
      return "#ffffff";
    case "tinted":
      return toHex([94.2, 0.024 * p.sat, p.hue]);
    case "night":
      return toHex([15.5, 0.012 * p.sat, p.hue]);
    case "dim":
      return toHex([23, 0.022 * p.sat, p.hue]);
    case "black":
      return "#000000";
  }
}

export function paletteEntry(p: PaletteColors): PaletteEntry {
  return [
    [String(p.hue), String(p.tint), String(p.sat), css(p.gold), css(p.goldInk), css(p.goldDeep)],
    LOOKS.map((look) => paperOf(look, p)),
  ];
}

export const PRESET_ENTRIES = Object.fromEntries(
  PRESET_PALETTES.map((name) => [name, paletteEntry(PRESETS[name])]),
) as Record<PresetPalette, PaletteEntry>;

/** The variables a palette swatch needs to draw itself (style prop). */
export function swatchVars(p: PaletteColors): Record<string, string> {
  return { "--hue": String(p.hue), "--sat": String(p.sat), "--gold": css(p.gold) };
}

const includes = <T extends string>(list: readonly T[], value: unknown): value is T =>
  typeof value === "string" && (list as readonly string[]).includes(value);

export const isThemePref = (value: unknown): value is ThemePref => includes(THEMES, value);
export const isPresetPalette = (value: unknown): value is PresetPalette =>
  includes(PRESET_PALETTES, value);
export const isLightLook = (value: unknown): value is LightLook => includes(LIGHT_LOOKS, value);
export const isDarkLook = (value: unknown): value is DarkLook => includes(DARK_LOOKS, value);

/**
 * Inline <head> script: reads the saved choices and sets data-theme,
 * data-palette, data-light, data-dark, the palette variables and the
 * theme-color meta before anything is painted. A custom palette's entry is
 * saved with it (components/theme.tsx), so this needs no colour maths.
 * Mirrors applyAppearance() in components/theme.tsx.
 */
export const THEME_SCRIPT = `(function(){try{var d=document.documentElement,T=${JSON.stringify(PRESET_ENTRIES)},V=${JSON.stringify(VAR_NAMES)},K=${JSON.stringify(LOOKS)},g=function(k){try{return localStorage.getItem(k)}catch(x){return null}},t=g("${THEME_KEY}"),p=g("${PALETTE_KEY}"),l=g("${LIGHT_KEY}"),n=g("${DARK_KEY}"),e=null,i;if(p==="custom"){try{e=JSON.parse(g("${CUSTOM_KEY}")).e}catch(x){}}else if(p&&Object.prototype.hasOwnProperty.call(T,p))e=T[p];if(!e||!e[0]||!e[1]){p="${DEFAULT_PALETTE}";e=T[p]}if(${JSON.stringify(LIGHT_LOOKS)}.indexOf(l)<0)l="${DEFAULT_LIGHT}";if(${JSON.stringify(DARK_LOOKS)}.indexOf(n)<0)n="${DEFAULT_DARK}";var k=t==="dark"||(t!=="light"&&window.matchMedia("(prefers-color-scheme: dark)").matches)?"dark":"light";d.setAttribute("data-theme",k);d.setAttribute("data-palette",p);d.setAttribute("data-light",l);d.setAttribute("data-dark",n);for(i=0;i<V.length;i++)d.style.setProperty(V[i],e[0][i]);var m=document.querySelector('meta[name="theme-color"]');if(!m){m=document.createElement("meta");m.name="theme-color";document.head.appendChild(m)}m.content=e[1][K.indexOf(k==="dark"?n:l)]}catch(x){}})()`;
