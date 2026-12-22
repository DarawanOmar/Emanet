import type { Locale } from "@/lib/i18n/config";
import en, { type GuidesDict } from "./en";
import ckb from "./ckb";
import ar from "./ar";

/** The guides, in the order Settings → Guides lists them. Matches the storage form's providers. */
export const GUIDE_IDS = ["b2", "s3", "r2", "drive", "other"] as const;
export type GuideId = (typeof GUIDE_IDS)[number];

export function isGuideId(value: string): value is GuideId {
  return (GUIDE_IDS as readonly string[]).includes(value);
}

export type StepText = { title: string; points: string[]; tip?: string; warn?: string };

const guides: Record<Locale, GuidesDict> = { en, ckb, ar };

/** The guides' words: only the guide screens load them, not every page's dictionary. */
export function guidesFor(locale: Locale): GuidesDict {
  return guides[locale];
}

export type { GuidesDict };
