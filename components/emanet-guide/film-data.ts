/**
 * The guide's film in each language (GuideFilm in film.tsx): files in
 * public/guide, and its parts: when each starts, in seconds, and the section
 * of the guide it shows. Written by the film project's tools/publish.mjs.
 */
export type FilmLang = "ckb" | "en";

export type Film = {
  label: string;
  src: string;
  poster: string;
  captions: string;
  chapters: Array<{ at: number; section: string; title: string }>;
};

export const FILMS: Record<FilmLang, Film> = {
  ckb: {
    label: "کوردی",
    src: "/guide/emanet-ckb.mp4",
    poster: "/guide/emanet-ckb.jpg",
    captions: "/guide/emanet-ckb.vtt",
    chapters: [
      { at: 0, section: "idea", title: "شەوی لەکارکەوتنی سێرڤەر" },
      { at: 12.6, section: "idea", title: "بیرۆکەکە" },
      { at: 27, section: "parts", title: "سێ بەشەکە" },
      { at: 52.7, section: "install", title: "پەیوەستکردنی سێرڤەر" },
      { at: 77.8, section: "talk", title: "کێ پەیوەندی بە کێوە دەکات" },
      { at: 106.2, section: "backup", title: "باکئەپێک، لە سەرەتاوە تا کۆتایی" },
      { at: 167.4, section: "problems", title: "کاتێک کێشەیەک ڕوودەدات" },
      { at: 182.9, section: "checks", title: "پاراستنی کۆپییەکان" },
      { at: 200.6, section: "secrets", title: "دەستەواژە نهێنییەکە هی خۆتە" },
      { at: 214, section: "restore", title: "گەڕاندنەوەی داتا" },
    ],
  },
  en: {
    label: "English",
    src: "/guide/emanet-en.mp4",
    poster: "/guide/emanet-en.jpg",
    captions: "/guide/emanet-en.vtt",
    chapters: [
      { at: 0, section: "idea", title: "The night the server dies" },
      { at: 12.7, section: "idea", title: "The idea" },
      { at: 27, section: "parts", title: "The three parts" },
      { at: 49.3, section: "install", title: "Connect a server" },
      { at: 70, section: "talk", title: "Who calls whom" },
      { at: 95.2, section: "backup", title: "One backup, start to finish" },
      { at: 150.4, section: "problems", title: "When something goes wrong" },
      { at: 164.2, section: "checks", title: "Keeping copies healthy" },
      { at: 178.4, section: "secrets", title: "The passphrase is yours" },
      { at: 189.9, section: "restore", title: "Getting the data back" },
    ],
  },
};
