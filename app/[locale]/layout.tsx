import type { Metadata, Viewport } from "next";
import { Toaster } from "sonner";
import { ThemeSync } from "@/components/theme";
import { THEME_SCRIPT } from "@/lib/appearance";
import { fontOutfit, fontKufi } from "@/lib/fonts";
import { I18nProvider } from "@/lib/i18n/client";
import { LOCALES, dirOf } from "@/lib/i18n/config";
import { getI18n } from "@/lib/i18n/server";
import "../globals.css";

export function generateStaticParams() {
  return LOCALES.map((locale) => ({ locale }));
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return {
    title: { default: t.common.appName, template: `%s · ${t.common.shortName}` },
    description: t.common.tagline,
    applicationName: t.common.shortName,
    appleWebApp: { capable: true, title: t.common.shortName, statusBarStyle: "default" },
    formatDetection: { telephone: false },
    // A private dashboard: keep it out of search engines.
    robots: { index: false, follow: false },
  };
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
  // theme-color follows the chosen mode and palette, so THEME_SCRIPT sets it.
};

export default async function RootLayout({ children }: LayoutProps<"/[locale]">) {
  const { locale, t } = await getI18n();
  const dir = dirOf(locale);

  return (
    <html
      lang={locale}
      dir={dir}
      className={`${fontOutfit.variable} ${fontKufi.variable}`}
      // THEME_SCRIPT adds data-theme, data-palette, data-light, data-dark and the
      // palette's colour variables (style) before React hydrates.
      suppressHydrationWarning
    >
      <head>
        {/* Runs before first paint, so a saved dark mode or palette never flashes. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        {/* The installed desktop window is dragged by this (globals.css, "title bar"). */}
        <div aria-hidden className="titlebar" />
        <ThemeSync />
        <I18nProvider locale={locale} dict={t}>
          {children}
          <Toaster
            position="top-center"
            dir={dir}
            duration={3200}
            offset={{ top: "calc(var(--safe-top) + 12px)" }}
            mobileOffset={{ top: "calc(var(--safe-top) + 12px)" }}
            toastOptions={{
              classNames: {
                // Sonner colours these for a white toast; ours is inverted.
                description: "!text-btn-ink/75",
                actionButton: "!bg-gold !text-gold-ink !font-semibold !rounded-lg",
              },
              style: {
                fontFamily: "var(--font-sans)",
                background: "var(--btn)",
                color: "var(--btn-ink)",
                border: "none",
                borderRadius: "1rem",
                boxShadow: "var(--shadow-float)",
              },
            }}
          />
        </I18nProvider>
      </body>
    </html>
  );
}
