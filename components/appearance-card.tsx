"use client";

import type { CSSProperties } from "react";
import { Check, MonitorSmartphone, Moon, Palette, Sun, type LucideIcon } from "lucide-react";
import {
  DARK_LOOKS,
  LIGHT_LOOKS,
  PRESET_COLORS,
  PRESET_PALETTES,
  SAT_MAX,
  accentColor,
  brandColor,
  customPalette,
  swatchVars,
  type CustomColors,
  type DarkLook,
  type LightLook,
  type ThemePref,
} from "@/lib/appearance";
import { useI18n } from "@/lib/i18n/client";
import { haptic } from "@/components/app-events";
import {
  setCustomColors,
  setDarkLook,
  setLightLook,
  setPalette,
  setThemePref,
  useCustomColors,
  useDarkLook,
  useLightLook,
  usePalette,
  useThemePref,
} from "@/components/theme";
import { Card, CardHeader, cx } from "@/components/ui";

const MODES: Array<{ value: ThemePref; icon: LucideIcon }> = [
  { value: "system", icon: MonitorSmartphone },
  { value: "light", icon: Sun },
  { value: "dark", icon: Moon },
];

/** Every 30° round the wheel, for gradients that show all hues. */
const HUE_STEPS = Array.from({ length: 13 }, (_, i) => i * 30);
const RAINBOW = `conic-gradient(${HUE_STEPS.map((h) => `oklch(64% 0.14 ${h})`).join(", ")})`;
const ACCENT_TRACK = `linear-gradient(to right, ${HUE_STEPS.map(accentColor).join(", ")})`;

const vars = (values: Record<string, string>) => values as CSSProperties;

function Label({ id, children }: { id: string; children: string }) {
  return (
    <p id={id} className="mb-2.5 text-sm font-medium text-ink-2">
      {children}
    </p>
  );
}

/** Light/dark mode, the look of each, and the colour palette; saved on this device. */
export function AppearanceCard({ className }: { className?: string }) {
  const { t } = useI18n();
  const theme = useThemePref();
  const palette = usePalette();
  const lightLook = useLightLook();
  const darkLook = useDarkLook();
  const custom = useCustomColors();

  return (
    // A container: the light and dark looks sit side by side once there's room.
    <Card className={cx("@container", className)}>
      <CardHeader icon={Palette} title={t.appearance.title} />

      <div className="mt-5 grid grid-cols-1 gap-x-5 gap-y-5 @md:grid-cols-2">
        <div className="@md:col-span-2">
          <Label id="appearance-mode">{t.appearance.mode}</Label>
          <div role="radiogroup" aria-labelledby="appearance-mode" className="grid grid-cols-3 gap-2">
            {MODES.map(({ value, icon: Icon }) => {
              const active = value === theme;
              return (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => {
                    if (active) return;
                    haptic();
                    setThemePref(value);
                  }}
                  className={cx(
                    "press flex min-h-14 flex-col items-center justify-center gap-1 rounded-2xl px-2 text-sm font-semibold",
                    active ? "bg-btn text-btn-ink" : "bg-surface-2 text-ink-2",
                  )}
                >
                  <Icon aria-hidden className="size-5" strokeWidth={active ? 2.1 : 1.75} />
                  {t.appearance[value]}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <Label id="appearance-light">{t.appearance.lightLook}</Label>
          <LookPicker
            labelledBy="appearance-light"
            looks={LIGHT_LOOKS}
            value={lightLook}
            onPick={(look: LightLook) => setLightLook(look)}
          />
        </div>

        <div>
          <Label id="appearance-dark">{t.appearance.darkLook}</Label>
          <LookPicker
            labelledBy="appearance-dark"
            looks={DARK_LOOKS}
            value={darkLook}
            onPick={(look: DarkLook) => setDarkLook(look)}
          />
        </div>

        <div className="@md:col-span-2">
          <Label id="appearance-color">{t.appearance.color}</Label>
          <div
            role="radiogroup"
            aria-labelledby="appearance-color"
            // As many as fit: four on a phone, more on a wide card.
            className="grid grid-cols-[repeat(auto-fill,minmax(4.25rem,1fr))] gap-x-2 gap-y-4"
          >
            {PRESET_PALETTES.map((value) => (
              <Swatch
                key={value}
                active={value === palette}
                label={t.appearance.palettes[value]}
                // The palette's own --hue, --sat and --gold, for this button only.
                style={vars(swatchVars(PRESET_COLORS[value]))}
                fill="oklch(32% calc(0.06 * var(--sat)) var(--hue))"
                onPick={() => setPalette(value)}
              />
            ))}
            <Swatch
              active={palette === "custom"}
              label={t.appearance.palettes.custom}
              style={custom ? vars(swatchVars(customPalette(custom))) : undefined}
              fill={RAINBOW}
              accent={custom !== null}
              onPick={() => setPalette("custom")}
            />
          </div>
        </div>
      </div>

      {palette === "custom" && custom && <CustomEditor value={custom} />}
    </Card>
  );
}

function Swatch({
  active,
  label,
  style,
  fill,
  accent = true,
  onPick,
}: {
  active: boolean;
  label: string;
  style?: CSSProperties;
  /** Background of the circle. */
  fill: string;
  /** Show the accent dot (from --gold). */
  accent?: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      style={style}
      onClick={() => {
        if (active) return;
        haptic();
        onPick();
      }}
      className="press flex min-h-11 min-w-0 flex-col items-center gap-1.5 rounded-2xl"
    >
      <span
        className={cx(
          "relative grid size-12 place-items-center rounded-full ring-offset-2 ring-offset-surface transition-shadow duration-200",
          // Transparent, or the ring shows as a hairline round the offset.
          active ? "ring-2 ring-ink" : "ring-0 ring-transparent",
        )}
        style={{ background: fill }}
      >
        {active ? (
          <Check aria-hidden className="size-5 text-white drop-shadow-sm" strokeWidth={2.75} />
        ) : null}
        {accent ? (
          <span
            aria-hidden
            className="absolute -end-0.5 -bottom-0.5 size-4 rounded-full bg-gold ring-2 ring-surface"
          />
        ) : null}
      </span>
      <span
        className={cx(
          "max-w-full truncate text-xs",
          active ? "font-semibold text-ink" : "font-medium text-ink-2",
        )}
      >
        {label}
      </span>
    </button>
  );
}

/** A row of looks, each drawn in its own colours with the current palette. */
function LookPicker<T extends LightLook | DarkLook>({
  labelledBy,
  looks,
  value,
  onPick,
}: {
  labelledBy: string;
  looks: readonly T[];
  value: T;
  onPick: (look: T) => void;
}) {
  const { t } = useI18n();
  return (
    <div role="radiogroup" aria-labelledby={labelledBy} className="grid grid-cols-3 gap-2">
      {looks.map((look) => {
        const active = look === value;
        return (
          <button
            key={look}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => {
              if (active) return;
              haptic();
              onPick(look);
            }}
            className="press flex min-w-0 flex-col items-center gap-1.5 rounded-2xl"
          >
            <span
              className={cx(
                "block w-full rounded-2xl ring-offset-2 ring-offset-surface transition-shadow duration-200",
                active ? "ring-2 ring-ink" : "ring-0 ring-transparent",
              )}
            >
              {/* globals.css gives this span the look's own colours. */}
              <span
                data-preview={look}
                aria-hidden
                className="block rounded-2xl border border-line bg-paper p-2"
              >
                <span className="block h-5 rounded-lg bg-pine" />
                <span className="mt-1.5 flex h-6 items-center gap-1.5 rounded-lg bg-surface px-2 shadow-card">
                  <span className="h-1.5 min-w-0 flex-1 rounded-full bg-ink-3" />
                  <span className="size-2.5 shrink-0 rounded-full bg-gold" />
                </span>
              </span>
            </span>
            <span
              className={cx(
                "max-w-full truncate text-xs",
                active ? "font-semibold text-ink" : "font-medium text-ink-2",
              )}
            >
              {t.appearance.looks[look]}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** Custom palette: brand hue, how colourful, accent hue. Changes apply as the thumb moves. */
function CustomEditor({ value }: { value: CustomColors }) {
  const { t } = useI18n();
  const brandTrack = `linear-gradient(to right, ${HUE_STEPS.map((h) => brandColor(h, Math.max(value.sat, 0.6), 45)).join(", ")})`;
  const satTrack = `linear-gradient(to right, ${brandColor(value.hue, 0, 45)}, ${brandColor(value.hue, SAT_MAX, 45)})`;

  return (
    <div className="mt-5 animate-fade rounded-2xl bg-surface-2 px-4 pt-3 pb-2">
      <ColorSlider
        id="custom-hue"
        label={t.appearance.customMain}
        min={0}
        max={360}
        step={1}
        value={value.hue}
        track={brandTrack}
        thumb={brandColor(value.hue, value.sat)}
        onChange={(hue) => setCustomColors({ ...value, hue })}
      />
      <ColorSlider
        id="custom-sat"
        label={t.appearance.customStrength}
        min={0}
        max={SAT_MAX}
        step={0.05}
        value={value.sat}
        track={satTrack}
        thumb={brandColor(value.hue, value.sat)}
        onChange={(sat) => setCustomColors({ ...value, sat })}
      />
      <ColorSlider
        id="custom-accent"
        label={t.appearance.customAccent}
        min={0}
        max={360}
        step={1}
        value={value.accent}
        track={ACCENT_TRACK}
        thumb={accentColor(value.accent)}
        onChange={(accent) => setCustomColors({ ...value, accent })}
      />
    </div>
  );
}

function ColorSlider({
  id,
  label,
  track,
  thumb,
  onChange,
  ...range
}: {
  id: string;
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  /** CSS background of the track. */
  track: string;
  /** Colour of the thumb. */
  thumb: string;
  onChange: (value: number) => void;
}) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-ink-2">
        {label}
      </label>
      <input
        id={id}
        type="range"
        // The gradient runs left to right in every language.
        dir="ltr"
        className="range"
        style={vars({ "--track": track, "--thumb": thumb })}
        onChange={(event) => onChange(Number(event.target.value))}
        {...range}
      />
    </div>
  );
}
