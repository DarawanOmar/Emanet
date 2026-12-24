import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import {
  Check,
  ChevronRight,
  Clock,
  Copy,
  Cpu,
  Database,
  DatabaseZap,
  FileWarning,
  FlaskConical,
  HardDrive,
  MailX,
  Server,
  ShieldAlert,
  TriangleAlert,
  X,
  type LucideIcon,
} from "lucide-react";
import { AutoRefresh } from "@/components/app-events";
import { JobItem, JobList } from "@/components/jobs";
import { Column, Empty, Panel, Stat } from "@/components/parts";
import { RunsChart } from "@/components/runs-chart";
import { ButtonLink, Card, PageHeader, ScreenSkeleton, cx } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { formatBytes, formatCount, formatDateTime, formatRelative, formatRun } from "@/lib/format";
import { fmt, isolate } from "@/lib/i18n/config";
import type { Dict } from "@/lib/i18n/dictionaries/en";
import { getI18n } from "@/lib/i18n/server";
import { activeJobs, recentRuns } from "@/lib/server/jobs";
import { getNotificationSettings, mailConfigured } from "@/lib/server/notifications";
import { pushDeviceCount } from "@/lib/server/push";
import { connectedChats } from "@/lib/server/chat";
import { getAlerts, getOverview, runsByDay, upcomingRuns, type Alert, type Overview } from "@/lib/server/overview";
import { getTimezone } from "@/lib/server/settings";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t.overview.title };
}

export default function OverviewPage() {
  return (
    <Column>
      <Suspense fallback={<ScreenSkeleton />}>
        <OverviewScreen />
      </Suspense>
    </Column>
  );
}

async function OverviewScreen() {
  const { locale, t } = await getI18n();
  await requireUser(locale);
  const timezone = await getTimezone();
  const [o, running, alerts, upcoming, days, recent, alertSettings, pushDevices, chats] = await Promise.all([
    getOverview(),
    activeJobs(),
    getAlerts(),
    upcomingRuns(),
    runsByDay(timezone),
    recentRuns(6),
    getNotificationSettings(),
    pushDeviceCount(),
    connectedChats(),
  ]);
  const base = `/${locale}`;
  const started = o.servers.total > 0 || o.policies.total > 0;
  // Nothing would reach anyone: the switches are off, or there's no email, chat or device with push on.
  const emailOff =
    !(alertSettings.onFailure || alertSettings.onOffline || alertSettings.onStorage || alertSettings.onSize || alertSettings.onDisk) ||
    ((!mailConfigured() || alertSettings.to.length === 0) && pushDevices === 0 && chats.length === 0);
  const linkClass = "font-semibold underline decoration-gold decoration-2 underline-offset-4";

  return (
    <div className="space-y-5">
      {/* Live while runs go; otherwise often enough for alerts to stay current. */}
      <AutoRefresh seconds={running.length > 0 ? 4 : 30} />
      <PageHeader title={t.overview.title} />

      {o.policies.total === 0 && <SetupSteps o={o} />}

      {o.policies.total > 0 && <Health t={t} locale={locale} alerts={alerts} timezone={timezone} emailOff={emailOff} />}

      {started && (
        <div className="grid animate-rise grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat
            label={t.overview.servers}
            value={formatCount(o.servers.total)}
            note={fmt(t.overview.online, { n: o.servers.online })}
            tone={o.servers.online < o.servers.total ? "warn" : undefined}
            href={`${base}/servers`}
          />
          <Stat
            label={t.overview.policies}
            value={formatCount(o.policies.total)}
            note={o.policies.paused > 0 ? fmt(t.overview.paused, { n: o.policies.paused }) : undefined}
            tone={o.policies.paused > 0 ? "warn" : undefined}
            href={`${base}/backups`}
          />
          <Stat
            label={t.overview.last24h}
            value={formatCount(o.runs24.total)}
            note={o.runs24.failed > 0 ? fmt(t.overview.failed24h, { n: o.runs24.failed }) : undefined}
            tone={o.runs24.failed > 0 ? "neg" : undefined}
            href={`${base}/history`}
          />
          <Stat
            label={t.overview.stored}
            value={formatBytes(o.verified.bytes)}
            note={fmt(t.overview.verifiedBackups, { n: o.verified.count })}
            href={`${base}/restore`}
          />
        </div>
      )}

      {running.length > 0 && (
        <Panel title={t.overview.runningNow} className="animate-rise">
          <JobList>
            {running.map((job) => (
              <JobItem key={job.id} t={t} locale={locale} job={job} timezone={timezone} />
            ))}
          </JobList>
        </Panel>
      )}

      {o.policies.total > 0 && (
        <div className="grid animate-rise grid-cols-1 gap-5 lg:grid-cols-3">
          <Panel title={t.overview.chartTitle} className="lg:col-span-2">
            {days.some((d) => d.ok + d.failed > 0) ? <RunsChart data={days} /> : <Empty>{t.overview.chartEmpty}</Empty>}
          </Panel>

          <Panel title={t.overview.nextRunsTitle}>
            {upcoming.length === 0 ? (
              <Empty>{t.overview.noNextRuns}</Empty>
            ) : (
              <ul className="-mx-3">
                {upcoming.map((policy) => (
                  <li key={policy.id}>
                    <Link
                      href={`${base}/backups/${policy.id}`}
                      className="press hover-surface flex items-center gap-3 rounded-2xl px-3 py-1"
                    >
                      <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-xl bg-surface-2 text-ink-2">
                        <Clock className="size-[1.125rem]" strokeWidth={1.75} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold">{policy.name}</span>
                        <span className="block truncate text-sm text-ink-3">
                          {formatRun(t, policy.nextRunAt!, timezone)} · {policy.server.name}
                        </span>
                      </span>
                      <span className="shrink-0 text-sm text-ink-2">{formatRelative(t, policy.nextRunAt!)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      )}

      {recent.length > 0 && (
        <Panel
          title={t.overview.recentTitle}
          className="animate-rise"
          action={
            <Link href={`${base}/history`} className={`text-sm ${linkClass}`}>
              {t.jobs.all}
            </Link>
          }
        >
          <JobList>
            {recent.map((job) => (
              <JobItem key={job.id} t={t} locale={locale} job={job} timezone={timezone} />
            ))}
          </JobList>
        </Panel>
      )}
    </div>
  );
}

const ALERT_ICON: Record<Alert["kind"], LucideIcon> = {
  worker: Cpu,
  storageFailing: HardDrive,
  serverOffline: Server,
  diskLow: Database,
  policyFailed: X,
  testFailed: FlaskConical,
  missing: FileWarning,
  cleanHeld: ShieldAlert,
  databaseGone: DatabaseZap,
  copyMissing: Copy,
  policyStale: Clock,
};

/** Red for what is broken now; amber for what needs a look. */
const ALERT_TONE: Record<Alert["kind"], "neg" | "warn"> = {
  worker: "neg",
  storageFailing: "neg",
  serverOffline: "warn",
  diskLow: "warn",
  policyFailed: "neg",
  testFailed: "neg",
  missing: "neg",
  cleanHeld: "warn",
  databaseGone: "warn",
  copyMissing: "warn",
  policyStale: "warn",
};

function alertText(t: Dict, alert: Alert, timezone: string) {
  const a = t.overview.alerts;
  switch (alert.kind) {
    case "worker":
      return a.worker;
    case "storageFailing":
      return fmt(a.storageFailing, { name: alert.name });
    case "serverOffline":
      return alert.lastSeenAt
        ? fmt(a.serverOffline, { name: alert.name, time: formatRelative(t, alert.lastSeenAt) })
        : fmt(a.serverNeverSeen, { name: alert.name });
    case "diskLow":
      return fmt(a.diskLow, isolate({ name: alert.name, free: formatBytes(alert.free) }));
    case "policyFailed":
      return fmt(a.policyFailed, { name: alert.name });
    case "testFailed":
      return fmt(a.testFailed, { name: alert.name });
    case "missing":
      return fmt(alert.count === 1 ? a.missingOne : a.missing, { name: alert.name, n: alert.count });
    case "cleanHeld":
      return fmt(a.cleanHeld, { name: alert.name });
    case "databaseGone":
      return fmt(a.databaseGone, { name: alert.name });
    case "copyMissing":
      return fmt(a.copyMissing, { name: alert.name, storage: alert.storage });
    case "policyStale":
      return alert.since
        ? fmt(a.policyStale, { name: alert.name, time: formatDateTime(t, alert.since, timezone) })
        : fmt(a.policyNever, { name: alert.name });
  }
}

function alertHref(base: string, alert: Alert) {
  switch (alert.kind) {
    case "worker":
      return null;
    case "storageFailing":
      return `${base}/storage`;
    case "serverOffline":
    case "diskLow":
      return `${base}/servers/${alert.id}`;
    case "policyFailed":
    case "testFailed":
      return `${base}/history/${alert.jobId}`;
    default:
      return `${base}/backups/${alert.id}`;
  }
}

/** The headline: all healthy, or the list of what needs a look, most serious first. */
function Health({
  t,
  locale,
  alerts,
  timezone,
  emailOff,
}: {
  t: Dict;
  locale: string;
  alerts: Alert[];
  timezone: string;
  emailOff: boolean;
}) {
  const base = `/${locale}`;
  const healthy = alerts.length === 0;
  const anyRed = alerts.some((alert) => ALERT_TONE[alert.kind] === "neg");

  return (
    <Card className="animate-rise">
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className={cx(
            "grid size-11 shrink-0 place-items-center rounded-2xl",
            healthy ? "bg-pos-soft text-pos" : anyRed ? "bg-neg-soft text-neg" : "bg-warn-soft text-warn",
          )}
        >
          {healthy ? <Check className="size-6" strokeWidth={2.5} /> : <TriangleAlert className="size-6" strokeWidth={2.25} />}
        </span>
        <div className="min-w-0">
          <h2 className="text-xl font-semibold tracking-tight">
            {healthy
              ? t.overview.healthy
              : alerts.length === 1
                ? t.overview.attentionOne
                : fmt(t.overview.attentionMany, { n: alerts.length })}
          </h2>
          {healthy && <p className="text-sm text-ink-2">{t.overview.healthyBody}</p>}
        </div>
      </div>

      {!healthy && (
        <ul className="-mx-3 mt-3">
          {alerts.map((alert, index) => {
            const Icon = ALERT_ICON[alert.kind];
            const tone = ALERT_TONE[alert.kind];
            const href = alertHref(base, alert);
            const body = (
              <>
                <span
                  aria-hidden
                  className={cx(
                    "grid size-9 shrink-0 place-items-center rounded-xl",
                    tone === "neg" ? "bg-neg-soft text-neg" : "bg-warn-soft text-warn",
                  )}
                >
                  <Icon className="size-[1.125rem]" strokeWidth={2} />
                </span>
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{alertText(t, alert, timezone)}</span>
                {href && <ChevronRight aria-hidden className="size-5 shrink-0 text-ink-3 rtl:rotate-180" />}
              </>
            );
            return (
              <li key={`${alert.kind}-${"id" in alert ? alert.id : index}`}>
                {href ? (
                  <Link href={href} className="press hover-surface flex items-center gap-3 rounded-2xl px-3 py-2.5">
                    {body}
                  </Link>
                ) : (
                  <div className="flex items-center gap-3 px-3 py-2.5">{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {emailOff && (
        <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl bg-surface-2 px-4 py-3 text-sm">
          <MailX aria-hidden className="size-4 shrink-0 text-ink-3" />
          <span className="min-w-0 flex-1 text-ink-2">{t.overview.emailOff}</span>
          <Link href={`${base}/settings#alerts`} className="font-semibold underline decoration-gold decoration-2 underline-offset-4">
            {t.overview.emailSetUp}
          </Link>
        </div>
      )}
    </Card>
  );
}

/** First run: the three things to set up, ticked off as they're done. */
async function SetupSteps({ o }: { o: Overview }) {
  const { locale, t } = await getI18n();
  const base = `/${locale}`;
  const steps = [
    { done: o.storage.total > 0, label: t.overview.stepStorage, href: `${base}/storage` },
    { done: o.servers.total > 0, label: t.overview.stepServer, href: `${base}/servers` },
    { done: o.policies.total > 0, label: t.overview.stepPolicy, href: `${base}/backups` },
  ];
  const next = steps.findIndex((step) => !step.done);

  return (
    <Card className="animate-rise p-6">
      <h2 className="text-xl font-semibold tracking-tight">{t.overview.noServersTitle}</h2>
      <p className="mt-1.5 max-w-2xl text-ink-2">{t.overview.noServersBody}</p>
      <ol className="mt-5 grid gap-3 md:grid-cols-3">
        {steps.map((step, index) => (
          <li
            key={step.href}
            className={cx(
              "flex items-center gap-3 rounded-2xl p-3",
              index === next ? "bg-surface-2" : "bg-transparent",
            )}
          >
            <span
              aria-hidden
              className={cx(
                "num grid size-9 shrink-0 place-items-center rounded-full text-sm font-semibold",
                step.done ? "bg-pos-soft text-pos" : index === next ? "bg-gold text-gold-ink" : "bg-surface-2 text-ink-3",
              )}
            >
              {step.done ? <Check className="size-4" strokeWidth={2.5} /> : index + 1}
            </span>
            <span className={cx("min-w-0 flex-1 font-semibold", step.done && "text-ink-3 line-through")}>
              {step.label}
            </span>
            {index === next && (
              <ButtonLink href={step.href} variant="primary" size="sm">
                {t.common.open}
              </ButtonLink>
            )}
          </li>
        ))}
      </ol>
    </Card>
  );
}
