import { Noto_Kufi_Arabic } from "next/font/google";
import localFont from "next/font/local";

/** Latin text and all numerals. The file and its licence (OFL) live in /public/font. */
export const fontOutfit = localFont({
  src: "../public/font/Outfit-Variable.ttf",
  weight: "100 900",
  variable: "--font-outfit",
  display: "swap",
  // No generated system-font fallback: it would sit ahead of Noto Kufi in the
  // stack and render all Arabic-script text in Arial.
  adjustFontFallback: false,
});

/** Kurdish and Arabic text (Outfit has no Arabic-script glyphs). */
export const fontKufi = Noto_Kufi_Arabic({
  subsets: ["arabic"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-kufi",
  display: "swap",
});
