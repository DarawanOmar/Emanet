import "server-only";
import { locale as rootLocale } from "next/root-params";
import { notFound } from "next/navigation";
import { isLocale, type Locale } from "./config";
import en, { type Dict } from "./dictionaries/en";
import ckb from "./dictionaries/ckb";
import ar from "./dictionaries/ar";

const dictionaries: Record<Locale, Dict> = { en, ckb, ar };

export function dictFor(locale: Locale): Dict {
  return dictionaries[locale];
}

/** The locale of the current route (from the /[locale] root segment). */
export async function getLocale(): Promise<Locale> {
  const value = await rootLocale();
  if (!isLocale(value)) notFound();
  return value;
}

/** Locale + dictionary for Server Components. */
export async function getI18n(): Promise<{ locale: Locale; t: Dict }> {
  const locale = await getLocale();
  return { locale, t: dictionaries[locale] };
}
