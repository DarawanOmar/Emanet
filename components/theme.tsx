"use client";

import { useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import {
  CUSTOM_KEY,
  DARK_KEY,
  DEFAULT_DARK,
  DEFAULT_LIGHT,
  DEFAULT_PALETTE,
  LIGHT_KEY,
  LOOKS,
  PALETTE_KEY,
  PRESET_ENTRIES,
  SAT_MAX,
  THEME_KEY,
  VAR_NAMES,
  customPalette,
  isDarkLook,
  isLightLook,
  isPresetPalette,
  isThemePref,
  paletteEntry,
  parseCustom,
  seedCustom,
  type CustomColors,
  type DarkLook,
  type LightLook,
  type Palette,
  type ThemePref,
} from "@/lib/appearance";

const DARK_QUERY = "(prefers-color-scheme: dark)";
const KEYS = [THEME_KEY, PALETTE_KEY, LIGHT_KEY, DARK_KEY, CUSTOM_KEY];

function read(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* private mode or storage blocked: the change still applies to this page */
  }
}

function readTheme(): ThemePref {
  const value = read(THEME_KEY);
  return isThemePref(value) ? value : "system";
}

function readLight(): LightLook {
  const value = read(LIGHT_KEY);
  return isLightLook(value) ? value : DEFAULT_LIGHT;
}

function readDark(): DarkLook {
  const value = read(DARK_KEY);
  return isDarkLook(value) ? value : DEFAULT_DARK;
}

const readCustom = () => parseCustom(read(CUSTOM_KEY));

function readPalette(): Palette {
  const value = read(PALETTE_KEY);
  if (value === "custom") return readCustom() ? "custom" : DEFAULT_PALETTE;
  return isPresetPalette(value) ? value : DEFAULT_PALETTE;
}

/** Same work as THEME_SCRIPT in lib/appearance.ts, for changes after load. */
function applyAppearance() {
  const theme = readTheme();
  const palette = readPalette();
  const light = readLight();
  const dark = readDark();
  const custom = palette === "custom" ? readCustom() : null;
  const entry = custom
    ? paletteEntry(customPalette(custom))
    : PRESET_ENTRIES[palette === "custom" ? DEFAULT_PALETTE : palette];
  const mode =
    theme === "dark" || (theme === "system" && window.matchMedia(DARK_QUERY).matches)
      ? "dark"
      : "light";

  const root = document.documentElement;
  root.setAttribute("data-theme", mode);
  root.setAttribute("data-palette", palette);
  root.setAttribute("data-light", light);
  root.setAttribute("data-dark", dark);
  VAR_NAMES.forEach((name, i) => root.style.setProperty(name, entry[0][i]));

  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = "theme-color";
    document.head.appendChild(meta);
  }
  meta.content = entry[1][LOOKS.indexOf(mode === "dark" ? dark : light)];
}

/** Cross-fades the whole screen into the new colours where supported. */
function withTransition(update: () => void) {
  const doc = document as Document & { startViewTransition?: (callback: () => void) => unknown };
  if (!doc.startViewTransition || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    update();
    return;
  }
  doc.startViewTransition(update);
}

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

/** The saved mode; "system" on the server and before hydration finishes. */
export function useThemePref() {
  return useSyncExternalStore(subscribe, readTheme, () => "system" as const);
}

export function usePalette() {
  return useSyncExternalStore(subscribe, readPalette, (): Palette => DEFAULT_PALETTE);
}

export function useLightLook() {
  return useSyncExternalStore(subscribe, readLight, () => DEFAULT_LIGHT);
}

export function useDarkLook() {
  return useSyncExternalStore(subscribe, readDark, () => DEFAULT_DARK);
}

/** The saved custom palette, or null if they never made one. */
export function useCustomColors() {
  const raw = useSyncExternalStore(subscribe, () => read(CUSTOM_KEY), () => null);
  return useMemo(() => parseCustom(raw), [raw]);
}

/** Saves the custom palette with its entry, which THEME_SCRIPT applies on the next load. */
function saveCustom(colors: CustomColors) {
  const clean: CustomColors = {
    hue: Math.round(colors.hue),
    sat: Math.min(SAT_MAX, Math.max(0, Math.round(colors.sat * 100) / 100)),
    accent: Math.round(colors.accent),
  };
  write(CUSTOM_KEY, JSON.stringify({ ...clean, e: paletteEntry(customPalette(clean)) }));
}

export function setThemePref(value: ThemePref) {
  write(THEME_KEY, value === "system" ? null : value);
  withTransition(applyAppearance);
  emit();
}

export function setPalette(value: Palette) {
  if (value === "custom" && !readCustom()) {
    // Start from the colours they're looking at.
    const current = readPalette();
    saveCustom(seedCustom(current === "custom" ? DEFAULT_PALETTE : current));
  }
  write(PALETTE_KEY, value === DEFAULT_PALETTE ? null : value);
  withTransition(applyAppearance);
  emit();
}

/** While a slider moves: applies at once, no cross-fade. */
export function setCustomColors(colors: CustomColors) {
  saveCustom(colors);
  write(PALETTE_KEY, "custom");
  applyAppearance();
  emit();
}

export function setLightLook(value: LightLook) {
  write(LIGHT_KEY, value === DEFAULT_LIGHT ? null : value);
  withTransition(applyAppearance);
  emit();
}

export function setDarkLook(value: DarkLook) {
  write(DARK_KEY, value === DEFAULT_DARK ? null : value);
  withTransition(applyAppearance);
  emit();
}

/**
 * Keeps <html> in step after the first paint: follows the system setting
 * while on "system", picks up changes made in another tab, and re-applies
 * after React's development remount resets <html> attributes.
 */
export function ThemeSync() {
  useLayoutEffect(() => {
    applyAppearance();
    const media = window.matchMedia(DARK_QUERY);
    const onSystemChange = () => {
      if (readTheme() === "system") applyAppearance();
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || KEYS.includes(event.key)) applyAppearance();
    };
    media.addEventListener("change", onSystemChange);
    window.addEventListener("storage", onStorage);
    return () => {
      media.removeEventListener("change", onSystemChange);
      window.removeEventListener("storage", onStorage);
    };
  }, []);
  return null;
}
