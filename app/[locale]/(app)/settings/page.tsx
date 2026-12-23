import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { BookOpen, Check, ChevronRight, Compass, Globe, LogOut, ScrollText, UserRound, type LucideIcon } from "lucide-react";
import { AgentsCard } from "@/components/agents-card";
import { AlertsCard } from "@/components/alerts-card";
import { AppearanceCard } from "@/components/appearance-card";
import { SlackCard, TelegramCard } from "@/components/chat-cards";
import { PushCard, SignOutForm } from "@/components/push-card";
import { ChangePasswordButton, TwoFactorCard } from "@/components/security-card";
import { TimezoneField } from "@/components/timezone-field";
import { chatStatus } from "@/lib/server/chat";
import { getNotificationSettings, mailConfigured } from "@/lib/server/notifications";
import { getPushPublicKey } from "@/lib/server/push";
import { getAgentAutoUpdate, getTimezone } from "@/lib/server/settings";
import { agentRelease } from "@/lib/server/agent-release";
import { twoFactorStatus } from "@/lib/server/two-factor";
import { formatDateTime } from "@/lib/format";
import { Column } from "@/components/parts";
import { Button, Card, CardHeader, PageHeader, ScreenSkeleton, cx } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { LOCALES, LOCALE_NAMES } from "@/lib/i18n/config";
import { getI18n } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t.settings.title };
}

export default function SettingsPage() {
  return (
    <Column>
      <Suspense fallback={<ScreenSkeleton />}>
        <Settings />
      </Suspense>
    </Column>
  );
}

async function Settings() {
  const { locale, t } = await getI18n();
  const user = await requireUser(locale);
  const [timezone, alerts, twoFactor, autoUpdate, release, chats] = await Promise.all([
    getTimezone(),
    getNotificationSettings(),
    twoFactorStatus(user.id),
    getAgentAutoUpdate(),
    agentRelease(),
    chatStatus(),
  ]);
  const zones = Intl.supportedValuesOf("timeZone");
  // Null until the VAPID keys are in .env: then the card isn't shown.
  const pushKey = getPushPublicKey();
  const initial = Array.from(user.name.trim() || user.email)[0]?.toUpperCase() ?? "?";

  return (
    <>
      <PageHeader title={t.settings.title} />
      {/*
        A bento in two stacks that don't share heights, so a tall tile on one
        side never stretches the other. Measured against the screen's own
        width (the rail takes part of the window).
          wide:   account · two-factor     │ language & time zone
                  email alerts             │ notifications on this device
                  Slack · Telegram         │
                                           │ appearance
                  agents                   │
                  Emanet guide             │
                  guides · audit log       │
        Below that the stacks dissolve (display: contents) into one list —
        two columns on a tablet, one on a phone — in the order-* order.
      */}
      <div className="@container animate-rise">
        <div className="grid grid-cols-1 gap-4 @3xl:grid-cols-2 @6xl:grid-cols-12 @6xl:items-start @6xl:gap-5">
          <div className="contents @6xl:col-span-8 @6xl:grid @6xl:grid-cols-2 @6xl:gap-5">
            <Card className="order-1 flex flex-col @6xl:order-none">
              <CardHeader icon={UserRound} title={t.settings.account} />
              <div className="mt-5 flex items-center gap-3 rounded-2xl bg-surface-2 p-3">
                <span
                  aria-hidden
                  className="grid size-11 shrink-0 place-items-center rounded-full bg-pine text-lg font-semibold text-pine-ink"
                >
                  {initial}
                </span>
                <div className="min-w-0">
                  <p className="truncate font-semibold">{user.name}</p>
                  <p className="truncate text-sm text-ink-2">
                    <bdi dir="ltr">{user.email}</bdi>
                  </p>
                </div>
              </div>
              <div className="mt-auto flex flex-wrap gap-2 pt-5">
                <ChangePasswordButton twoFactor={twoFactor.enabled} />
                <SignOutForm locale={locale}>
                  <Button type="submit" variant="danger" size="sm">
                    <LogOut aria-hidden className="size-4 rtl:rotate-180" />
                    {t.auth.signOut}
                  </Button>
                </SignOutForm>
              </div>
            </Card>

            <TwoFactorCard
              className="order-2 @6xl:order-none"
              enabled={twoFactor.enabled}
              since={twoFactor.since ? formatDateTime(t, twoFactor.since, timezone) : null}
              recoveryLeft={twoFactor.recoveryLeft}
            />
            <AlertsCard
              className="order-4 @3xl:col-span-2 @6xl:order-none"
              initial={{ ...alerts, to: alerts.to.join(", ") }}
              mailReady={mailConfigured()}
            />
            <SlackCard className="order-4 @6xl:order-none" connected={chats.slack} />
            <TelegramCard className="order-4 @6xl:order-none" connected={chats.telegram} />
            <AgentsCard
              className="order-6 @3xl:col-span-2 @6xl:order-none"
              autoUpdate={autoUpdate}
              version={release?.version ?? null}
            />
            <LinkTile
              className="order-7 @3xl:col-span-2 @6xl:order-none"
              href={`/${locale}/settings/emanet-guide`}
              icon={Compass}
              title={t.settings.emanetGuide}
              hint={t.settings.emanetGuideHint}
            />
            <LinkTile
              className="order-8 @6xl:order-none"
              href={`/${locale}/settings/guides`}
              icon={BookOpen}
              title={t.settings.guides}
              hint={t.settings.guidesHint}
            />
            <LinkTile
              className="order-9 @6xl:order-none"
              href={`/${locale}/settings/audit`}
              icon={ScrollText}
              title={t.settings.auditLog}
              hint={t.settings.auditHint}
            />
          </div>

          <div className="contents @6xl:col-span-4 @6xl:grid @6xl:gap-5">
            {/* A container too: language and time zone side by side when the tile is wide. */}
            <Card className="@container order-3 @3xl:col-span-2 @6xl:order-none @6xl:col-span-1">
              <CardHeader icon={Globe} title={t.settings.region} />
              <div className="mt-5 grid grid-cols-1 items-start gap-5 @xl:grid-cols-2">
                <div>
                  <p id="settings-language" className="mb-1.5 px-1 text-sm font-medium text-ink-2">
                    {t.settings.language}
                  </p>
                  <ul aria-labelledby="settings-language" className="grid grid-cols-3 gap-2">
                    {LOCALES.map((value) => {
                      const active = value === locale;
                      return (
                        <li key={value}>
                          <Link
                            href={`/${value}/settings`}
                            lang={value}
                            aria-current={active ? "true" : undefined}
                            className={cx(
                              "press flex min-h-14 items-center justify-center gap-1.5 rounded-2xl px-2 text-sm font-semibold",
                              active ? "bg-btn text-btn-ink" : "bg-surface-2 text-ink-2 hover:text-ink",
                            )}
                          >
                            {active && <Check aria-hidden className="size-4" strokeWidth={2.5} />}
                            {LOCALE_NAMES[value]}
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </div>
                <TimezoneField value={timezone} timezones={zones.includes(timezone) ? zones : [timezone, ...zones]} />
              </div>
            </Card>

            {pushKey && (
              <PushCard publicKey={pushKey} className="order-4 @3xl:col-span-2 @6xl:order-none @6xl:col-span-1" />
            )}

            <AppearanceCard className="order-5 @3xl:col-span-2 @6xl:order-none @6xl:col-span-1" />
          </div>
        </div>
      </div>
    </>
  );
}

/** A tile that opens another settings screen. */
function LinkTile({
  href,
  icon: Icon,
  title,
  hint,
  className,
}: {
  href: string;
  icon: LucideIcon;
  title: string;
  hint: string;
  className?: string;
}) {
  return (
    <Link
      href={href}
      className={cx("press hover-surface flex flex-col gap-5 rounded-3xl bg-surface p-5 shadow-card", className)}
    >
      <span className="flex items-start justify-between gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-surface-2 text-ink-2">
          <Icon aria-hidden className="size-5" strokeWidth={1.75} />
        </span>
        <ChevronRight aria-hidden className="size-5 shrink-0 text-ink-3 rtl:rotate-180" />
      </span>
      {/* At the bottom, level with the tiles beside it. */}
      <span className="mt-auto block">
        <span className="block text-lg font-semibold">{title}</span>
        <span className="mt-0.5 block text-sm text-ink-2">{hint}</span>
      </span>
    </Link>
  );
}
