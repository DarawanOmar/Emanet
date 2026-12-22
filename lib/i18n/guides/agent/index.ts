import type { Locale } from "@/lib/i18n/config";
import en, { type AgentText } from "./en";
import ckb from "./ckb";
import ar from "./ar";

const texts: Record<Locale, AgentText> = { en, ckb, ar };

/** The agent guide's words: only its own screen loads them. */
export function agentTextFor(locale: Locale): AgentText {
  return texts[locale];
}

export type { AgentText };
