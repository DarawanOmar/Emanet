"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Play } from "lucide-react";
import { haptic } from "@/components/app-events";
import { cx } from "@/components/ui";
import { useI18n } from "@/lib/i18n/client";
import { FILMS, type FilmLang } from "./film-data";

const LANGS: Array<{ value: FilmLang; label: string }> = [
  { value: "ckb", label: "کوردی" },
  { value: "en", label: "English" },
];

/** "Watch" in a section of the guide asks the film at the top to play that part. */
const WATCH_EVENT = "emanet-film:watch";

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

/**
 * The film at the top of the Emanet guide: the same story as the text, in
 * Kurdish or English, with captions and a list of its parts to jump to.
 */
export function GuideFilm() {
  const { locale, t } = useI18n();
  const [lang, setLang] = useState<FilmLang>(locale === "ckb" ? "ckb" : "en");
  const [started, setStarted] = useState(false);
  const [failed, setFailed] = useState(false);
  const [current, setCurrent] = useState(-1);
  const box = useRef<HTMLElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const film = FILMS[lang];

  const play = (at?: number) => {
    const player = video.current;
    if (!player) return;
    if (at !== undefined) player.currentTime = at;
    setStarted(true);
    // A browser may refuse to start it; its own controls are on screen by then.
    void player.play().catch(() => {});
  };

  // Next keeps a page it navigates away from, hidden: without this the film would go on talking.
  useLayoutEffect(() => {
    const player = video.current;
    return () => player?.pause();
  }, [lang]);

  useEffect(() => {
    const onWatch = (event: Event) => {
      const chapter = film.chapters.findLast((c) => c.section === (event as CustomEvent<string>).detail);
      if (!chapter) return;
      const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      box.current?.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
      play(chapter.at);
    };
    window.addEventListener(WATCH_EVENT, onWatch);
    return () => window.removeEventListener(WATCH_EVENT, onWatch);
  }, [film]);

  return (
    <section
      ref={box}
      aria-label={t.settings.emanetVideo}
      className="@container mb-8 scroll-mt-6 animate-rise rounded-3xl bg-surface p-3 shadow-card sm:p-4"
    >
      <div className="grid gap-4 @5xl:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="min-w-0">
          <div className="relative overflow-hidden rounded-2xl bg-pine">
            <video
              key={lang}
              ref={video}
              width={1920}
              height={1080}
              poster={film.poster}
              controls={started}
              playsInline
              preload="metadata"
              aria-label={t.settings.emanetVideo}
              className="guide-film block aspect-video h-auto w-full"
              onTimeUpdate={(event) => {
                const time = event.currentTarget.currentTime + 0.05;
                setCurrent(film.chapters.findLastIndex((c) => c.at <= time));
              }}
            >
              <source src={film.src} type="video/mp4" onError={() => setFailed(true)} />
              <track kind="captions" src={film.captions} srcLang={lang} label={film.label} default />
            </video>
            {!started && (
              <button
                type="button"
                aria-label={t.settings.emanetVideoPlay}
                onClick={() => play()}
                className="group absolute inset-0 grid place-items-center"
              >
                <span className="press grid size-14 place-items-center rounded-full bg-gold text-gold-ink shadow-card transition-transform duration-200 ease-out group-hover:scale-105 @2xl:size-20">
                  {/* A triangle looks centred a little to the right of centre, in every language. */}
                  <Play aria-hidden className="size-6 translate-x-0.5 fill-current @2xl:size-9" strokeWidth={1.5} />
                </span>
              </button>
            )}
          </div>
          {failed && (
            <p role="alert" className="mt-3 rounded-2xl bg-neg-soft px-4 py-3 text-sm text-neg">
              {t.settings.emanetVideoError}
            </p>
          )}

          <div className="mt-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-1">
            <div className="min-w-0">
              <h2 className="text-lg font-semibold">{t.settings.emanetVideo}</h2>
              <p className="text-sm text-ink-3">{t.settings.emanetVideoHint}</p>
            </div>
            <div
              role="radiogroup"
              aria-label={t.settings.emanetVideoLanguage}
              className="flex gap-1 rounded-2xl bg-surface-2 p-1"
            >
              {LANGS.map((option) => {
                const active = option.value === lang;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    lang={option.value}
                    onClick={() => {
                      if (active) return;
                      haptic();
                      setLang(option.value);
                      setStarted(false);
                      setFailed(false);
                      setCurrent(-1);
                    }}
                    className={cx(
                      "press min-h-11 rounded-xl px-4 text-sm font-semibold",
                      active ? "bg-btn text-btn-ink" : "text-ink-2 hover:text-ink",
                    )}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* The parts: a row to swipe on phones, a list beside the film on wide screens. */}
        <ol
          lang={lang}
          dir={lang === "ckb" ? "rtl" : "ltr"}
          aria-label={t.settings.emanetVideoChapters}
          className="no-scrollbar flex min-w-0 gap-2 overflow-x-auto @2xl:grid @2xl:grid-cols-2 @5xl:flex @5xl:flex-col @5xl:gap-1.5"
        >
          {film.chapters.map((chapter, index) => {
            const active = index === current;
            return (
              <li key={chapter.at} className="shrink-0 @5xl:flex-1">
                <button
                  type="button"
                  aria-current={active || undefined}
                  onClick={() => {
                    haptic();
                    play(chapter.at);
                  }}
                  className={cx(
                    "press flex h-full min-h-11 w-full items-center gap-3 rounded-2xl px-4 py-2 text-start text-sm",
                    active ? "bg-btn text-btn-ink" : "bg-surface-2 text-ink hover:bg-line",
                  )}
                >
                  <span className={cx("num w-7 shrink-0 text-xs", active ? "opacity-80" : "text-ink-3")}>
                    {clock(chapter.at)}
                  </span>
                  <span className="font-semibold">{chapter.title}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}

/** Beside a section's title: plays the part of the film that shows it. */
export function WatchPart({ section, children }: { section: string; children: string }) {
  return (
    <button
      type="button"
      onClick={() => {
        haptic();
        window.dispatchEvent(new CustomEvent(WATCH_EVENT, { detail: section }));
      }}
      className="press inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-xl bg-surface px-3 text-sm font-semibold text-ink-2 shadow-card hover:text-ink"
    >
      <Play aria-hidden className="size-3.5 fill-current" strokeWidth={1.5} />
      {children}
    </button>
  );
}
