import type { NotificationKind } from "@/lib/generated/prisma/client";
import { formatBytes, formatDateTime, formatDuration } from "@/lib/format";
import { dirOf, fmt as fill, isolate, type Locale } from "@/lib/i18n/config";
import ar from "@/lib/i18n/dictionaries/ar";
import ckb from "@/lib/i18n/dictionaries/ckb";
import en, { type Dict } from "@/lib/i18n/dictionaries/en";
import { EMAIL_LOGO } from "@/lib/server/email-logo";

/**
 * The alert emails, made from a notification's data when it is sent: in the
 * language chosen under Settings, with dates in the app's time zone. Plain
 * TypeScript (the worker sends them).
 */

const DICTIONARIES: Record<Locale, Dict> = { en, ckb, ar };

/** A language's texts, for code outside Next (the worker). */
export const dictionary = (locale: Locale): Dict => DICTIONARIES[locale];

/** What each kind of notification stores. Dates are ISO strings (it's JSON). */
export type NotificationData = {
  BACKUP_FAILED: {
    jobId: string;
    policyId: string;
    policyName: string;
    serverName: string;
    error: string;
    attempt: number;
    at: string;
  };
  BACKUP_SUCCEEDED: {
    jobId: string;
    policyName: string;
    serverName: string;
    size: number;
    durationMs: number | null;
    at: string;
  };
  BACKUP_OVERDUE: { policyId: string; policyName: string; serverName: string; lastBackupAt: string | null };
  RESTORE_FAILED: RestoreData;
  RESTORE_SUCCEEDED: RestoreData;
  AGENT_OFFLINE: { serverId: string; serverName: string; lastSeenAt: string | null };
  AGENT_ONLINE: { serverId: string; serverName: string; lastSeenAt: string | null };
  STORAGE_ERROR: {
    storageId: string;
    storageName: string;
    bucket: string;
    problem: "test" | "missing" | "delete";
    error?: string;
    count?: number;
    /** "missing": the policies the lost backups belong to. */
    policies?: string[];
    at: string;
  };
  COPY_FAILED: { jobId: string; policyName: string; serverName: string; storageName: string; attempts: number; error: string; at: string };
  WORKER_DOWN: { lastSeenAt: string | null };
  WORKER_UP: { at: string };
  BACKUP_SIZE: { jobId: string; policyName: string; serverName: string; change: "SHRANK" | "GREW"; size: number; usual: number };
  DISK_LOW: { serverId: string; serverName: string; free: number; total: number | null };
  DATABASE_GONE: { policyId: string; policyName: string; serverName: string; databases: string[] };
  WEEKLY_SUMMARY: {
    succeeded: number;
    failed: number;
    failedPolicies: string[];
    testsPassed: number;
    testsFailed: number;
    /** Verified backups in storage now, and their size with every copy. */
    stored: number;
    storedBytes: number;
    /** How many things the overview lists. */
    attention: number;
  };
};

type RestoreData = {
  jobId: string;
  /** An automatic test restore. */
  auto?: boolean;
  policyName: string;
  serverName: string;
  mode: "NEW_TARGET" | "OVERWRITE" | "TEST";
  target: string;
  safetyCopy: string | null;
  error: string;
  at: string;
};

/** A picture the HTML shows by `cid:`, sent along as an inline attachment. */
export type InlineImage = { cid: string; filename: string; contentType: string; base64: string };

export type Email = { subject: string; text: string; html: string; images: InlineImage[] };

type Context = { locale: Locale; timezone: string; appUrl: string };

/** The parts every email is built from: a title, a few lines, an optional error box, one link. */
export type Content = { subject: string; lines: string[]; details?: string; link?: string };

/** In right-to-left emails every inserted value is isolated, so "4.00 KB" or "web-1" keep their order. */
function content<K extends NotificationKind>(t: Dict, kind: K, raw: NotificationData[K], ctx: Context): Content {
  const rtl = dirOf(ctx.locale) === "rtl";
  const fmt = (template: string, vars: Record<string, string | number>) => fill(template, rtl ? isolate(vars) : vars);
  const at = (iso: string | null | undefined) => (iso ? formatDateTime(t, new Date(iso), ctx.timezone) : t.common.never);
  const base = `${ctx.appUrl}/${ctx.locale}`;

  switch (kind) {
    case "BACKUP_FAILED": {
      const d = raw as NotificationData["BACKUP_FAILED"];
      const vars = { policy: d.policyName, server: d.serverName, time: at(d.at) };
      return {
        subject: fmt(t.emails.failedSubject, vars),
        lines: [fmt(t.emails.failedBody, vars), ...(d.attempt > 1 ? [fmt(t.emails.failedAttempts, { n: d.attempt })] : [])],
        details: d.error,
        link: `${base}/history/${d.jobId}`,
      };
    }
    case "BACKUP_SUCCEEDED": {
      const d = raw as NotificationData["BACKUP_SUCCEEDED"];
      const vars = { policy: d.policyName, server: d.serverName, time: at(d.at) };
      return {
        subject: fmt(t.emails.succeededSubject, vars),
        lines: [
          fmt(t.emails.succeededBody, vars),
          fmt(t.emails.succeededFacts, {
            size: formatBytes(d.size),
            duration: d.durationMs === null ? "—" : formatDuration(t, d.durationMs),
          }),
        ],
        link: `${base}/history/${d.jobId}`,
      };
    }
    case "RESTORE_FAILED":
    case "RESTORE_SUCCEEDED": {
      const d = raw as RestoreData;
      const vars = { policy: d.policyName, server: d.serverName, time: at(d.at), target: d.target };
      const failed = kind === "RESTORE_FAILED";
      if (failed && d.mode === "TEST") {
        return {
          subject: fmt(t.emails.testFailedSubject, vars),
          lines: [fmt(t.emails.testFailedBody, vars), t.emails.testFailedMeaning, ...(d.auto ? [t.emails.testFailedAccount] : [])],
          details: d.error,
          link: `${base}/history/${d.jobId}`,
        };
      }
      const body = failed
        ? t.emails.restoreFailedBody
        : d.mode === "TEST"
          ? t.emails.restoreTestBody
          : d.mode === "OVERWRITE"
            ? t.emails.restoreReplacedBody
            : t.emails.restoreCopyBody;
      return {
        subject: fmt(failed ? t.emails.restoreFailedSubject : t.emails.restoreDoneSubject, vars),
        lines: [fmt(body, vars), ...(d.safetyCopy ? [fmt(t.emails.restoreSafety, { path: d.safetyCopy })] : [])],
        details: failed ? d.error : undefined,
        link: `${base}/history/${d.jobId}`,
      };
    }
    case "AGENT_OFFLINE":
    case "AGENT_ONLINE": {
      const d = raw as NotificationData["AGENT_OFFLINE"];
      const vars = { server: d.serverName, time: at(d.lastSeenAt) };
      const offline = kind === "AGENT_OFFLINE";
      return {
        subject: fmt(offline ? t.emails.offlineSubject : t.emails.onlineSubject, vars),
        lines: [fmt(offline ? t.emails.offlineBody : t.emails.onlineBody, vars)],
        link: `${base}/servers/${d.serverId}`,
      };
    }
    case "BACKUP_OVERDUE": {
      const d = raw as NotificationData["BACKUP_OVERDUE"];
      const vars = { policy: d.policyName, server: d.serverName, time: at(d.lastBackupAt) };
      return {
        subject: fmt(t.emails.overdueSubject, vars),
        lines: [fmt(d.lastBackupAt ? t.emails.overdueBody : t.emails.overdueNeverBody, vars), t.emails.overdueCheck],
        link: `${base}/backups/${d.policyId}`,
      };
    }
    case "COPY_FAILED": {
      const d = raw as NotificationData["COPY_FAILED"];
      const vars = { policy: d.policyName, server: d.serverName, storage: d.storageName, n: d.attempts, time: at(d.at) };
      return {
        subject: fmt(t.emails.copyFailedSubject, vars),
        lines: [fmt(t.emails.copyFailedBody, vars), t.emails.copyFailedNext],
        details: d.error,
        link: `${base}/history/${d.jobId}`,
      };
    }
    case "WORKER_DOWN": {
      const d = raw as NotificationData["WORKER_DOWN"];
      return {
        subject: t.emails.workerDownSubject,
        lines: [
          ...(d.lastSeenAt ? [fmt(t.emails.workerDownBody, { time: at(d.lastSeenAt) })] : []),
          t.emails.workerDownEffect,
          t.emails.workerDownFix,
        ],
        link: base,
      };
    }
    case "WORKER_UP":
      return { subject: t.emails.workerUpSubject, lines: [t.emails.workerUpBody], link: base };
    case "BACKUP_SIZE": {
      const d = raw as NotificationData["BACKUP_SIZE"];
      const vars = { policy: d.policyName, server: d.serverName, size: formatBytes(d.size), usual: formatBytes(d.usual) };
      const shrank = d.change === "SHRANK";
      return {
        subject: fmt(shrank ? t.emails.shrankSubject : t.emails.grewSubject, vars),
        lines: [fmt(t.emails.sizeBody, vars), shrank ? t.emails.shrankCheck : t.emails.grewCheck],
        link: `${base}/history/${d.jobId}`,
      };
    }
    case "DATABASE_GONE": {
      const d = raw as NotificationData["DATABASE_GONE"];
      const names = d.databases.slice(0, 20).join(", ") + (d.databases.length > 20 ? `, +${d.databases.length - 20}` : "");
      const vars = { policy: d.policyName, server: d.serverName, names };
      return {
        subject: fmt(t.emails.goneSubject, vars),
        lines: [fmt(t.emails.goneBody, vars), t.emails.goneKept],
        link: `${base}/backups/${d.policyId}`,
      };
    }
    case "DISK_LOW": {
      const d = raw as NotificationData["DISK_LOW"];
      const vars = { server: d.serverName, free: formatBytes(d.free), total: formatBytes(d.total ?? 0) };
      return {
        subject: fmt(t.emails.diskSubject, vars),
        lines: [fmt(d.total ? t.emails.diskBody : t.emails.diskBodyNoTotal, vars), t.emails.diskEffect],
        link: `${base}/servers/${d.serverId}`,
      };
    }
    case "WEEKLY_SUMMARY": {
      const d = raw as NotificationData["WEEKLY_SUMMARY"];
      const none = d.succeeded + d.failed === 0;
      return {
        subject:
          d.failed > 0
            ? fmt(t.emails.weeklyFailedSubject, { n: d.failed })
            : none
              ? t.emails.weeklyNoneSubject
              : d.attention > 0
                ? t.emails.weeklyLookSubject
                : t.emails.weeklyOkSubject,
        lines: [
          none ? t.emails.weeklyNone : fmt(t.emails.weeklyBackups, { ok: d.succeeded, failed: d.failed }),
          ...(d.failedPolicies.length > 0 ? [fmt(t.emails.weeklyFailed, { names: d.failedPolicies.join(", ") })] : []),
          ...(d.testsPassed + d.testsFailed > 0 ? [fmt(t.emails.weeklyTests, { ok: d.testsPassed, failed: d.testsFailed })] : []),
          fmt(t.emails.weeklyStored, { n: d.stored, size: formatBytes(d.storedBytes) }),
          d.attention > 0 ? fmt(t.emails.weeklyAttention, { n: d.attention }) : t.emails.weeklyHealthy,
        ],
        link: base,
      };
    }
    default: {
      const d = raw as NotificationData["STORAGE_ERROR"];
      const vars = { storage: d.storageName, bucket: d.bucket, time: at(d.at), n: d.count ?? 0 };
      const body =
        d.problem === "missing"
          ? t.emails.storageMissingBody
          : d.problem === "delete"
            ? t.emails.storageDeleteBody
            : t.emails.storageTestBody;
      return {
        subject: fmt(t.emails.storageSubject, vars),
        lines: [fmt(body, vars)],
        details: d.error ?? d.policies?.join(", "),
        link: `${base}/storage`,
      };
    }
  }
}

const escape = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Fills the inbox preview line, so it shows the first sentence and not the header's text. */
const PREVIEW_PAD = "&#847;&zwnj;&nbsp;".repeat(60);

/**
 * Email clients ignore stylesheets and CSS variables, so this is the one
 * place with fixed colours: the mark's pine on white, a warm grey page and
 * hairline borders. Tables for the layout, because Outlook lays out nothing
 * else; the phone padding in <style> is extra (clients without it keep the
 * wider one).
 */
function layout(t: Dict, ctx: Context, c: Content): Email {
  const { locale, appUrl } = ctx;
  const dir = dirOf(locale);
  const rtl = dir === "rtl";
  const align = rtl ? "right" : "left";
  // Kurdish and Arabic use the app's font, Noto Kufi Arabic, from Google Fonts.
  // Apple Mail, iOS Mail, Outlook for Mac, Thunderbird and Samsung Mail load
  // it; Gmail loads no web fonts and takes the next one that has Arabic
  // script (Segoe UI on Windows, Noto Sans Arabic on Android, SF on Apple).
  // Classic Outlook would drop to Times New Roman, so it gets those directly.
  // Kufi letters are taller: more room between lines, and no letter-spacing (it breaks the joins).
  const font = rtl
    ? "'Noto Kufi Arabic','Segoe UI','Noto Sans Arabic',-apple-system,Tahoma,Arial,sans-serif"
    : "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  const webFont = rtl
    ? `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Kufi+Arabic:wght@400;600&display=swap">
<!--[if mso]><style>body,table,td,h1,p,a,span{font-family:'Segoe UI',Tahoma,Arial,sans-serif !important}</style><![endif]-->
`
    : "";
  const lead = rtl ? 1.85 : 1.6;
  const tight = rtl ? 1.55 : 1.3;
  const tracking = rtl ? "" : "letter-spacing:-0.01em;";

  const home = `${appUrl}/${locale}`;
  const settings = `${home}/settings`;
  let host = appUrl;
  try {
    host = new URL(appUrl).host;
  } catch {}
  const year = new Intl.DateTimeFormat("en", { year: "numeric", timeZone: ctx.timezone }).format(new Date());
  const name = t.common.appName;

  const paragraphs = c.lines
    .map((line) => `<p style="margin:0 0 14px;font-size:15px;line-height:${lead};color:#3a4742">${escape(line)}</p>`)
    .join("");
  const details = c.details
    ? `<p style="margin:22px 0 8px;font-size:13px;line-height:1.4;font-weight:600;color:#5f6b66">${escape(t.emails.details)}</p>` +
      `<pre dir="ltr" style="margin:0;padding:14px 16px;border:1px solid #e9e6df;border-radius:6px;background:#faf9f6;color:#9a2b1d;font-size:13px;line-height:1.55;white-space:pre-wrap;word-break:break-word;text-align:left;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace">${escape(c.details)}</pre>`
    : "";
  const button = c.link
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:28px"><tr>` +
      `<td style="border-radius:6px;background:#11352d">` +
      `<a href="${escape(c.link)}" style="display:inline-block;padding:12px 22px;border-radius:6px;font-size:14px;line-height:20px;font-weight:600;color:#ffffff;text-decoration:none">${escape(t.emails.open)}</a>` +
      `</td></tr></table>`
    : "";

  const html = `<!doctype html>
<html lang="${locale}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escape(c.subject)}</title>
${webFont}<style>
@media (max-width:520px){.page{padding:20px 12px 32px !important}.card{padding:28px 22px !important}}
</style>
</head>
<body style="margin:0;padding:0;background:#f4f3ef;-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all">${escape(c.lines[0] ?? "")}${PREVIEW_PAD}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f4f3ef">
<tr><td class="page" align="center" style="padding:36px 16px 44px">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" dir="${dir}" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;font-family:${font};text-align:${align}">
<tr><td style="padding:0 2px 20px">
<table role="presentation" dir="${dir}" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="vertical-align:middle"><img src="cid:${EMAIL_LOGO.cid}" width="32" height="32" alt="" style="display:block;width:32px;height:32px;border:0"></td>
<td style="vertical-align:middle;padding-${align}:10px;font-size:16px;line-height:1.2;font-weight:600;${tracking}color:#11201b">${escape(name)}</td>
</tr></table>
</td></tr>
<tr><td class="card" style="padding:36px 40px;background:#ffffff;border:1px solid #e3e0d8;border-radius:8px">
<h1 style="margin:0 0 16px;font-size:22px;line-height:${tight};font-weight:600;${tracking}color:#11201b">${escape(c.subject)}</h1>
${paragraphs}${details}${button}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:36px"><tr>
<td style="padding-top:22px;border-top:1px solid #ebe8e1;font-size:13px;line-height:${lead};color:#6b7671">
<span style="font-size:14px;font-weight:600;color:#11201b">${escape(name)}</span><br>
${escape(t.emails.tagline)}<br>
<a href="${escape(home)}" style="color:#1f4a3d;text-decoration:none" dir="ltr">${escape(host)}</a>
</td></tr></table>
</td></tr>
<tr><td style="padding:22px 2px 0;font-size:12px;line-height:${lead};color:#868f8a">
${escape(t.emails.why)} <a href="${escape(settings)}" style="color:#5f6b66;text-decoration:underline">${escape(t.emails.manage)}</a><br>
&copy; ${year} ${escape(name)}
</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>`;

  const text = [
    c.subject,
    "",
    ...c.lines,
    ...(c.details ? ["", `${t.emails.details}:`, c.details] : []),
    ...(c.link ? ["", `${t.emails.open}: ${c.link}`] : []),
    "",
    "—",
    name,
    t.emails.tagline,
    home,
    "",
    t.emails.why,
    `${t.emails.manage}: ${settings}`,
  ].join("\n");

  return { subject: c.subject, text, html, images: [EMAIL_LOGO] };
}

export function renderEmail<K extends NotificationKind>(kind: K, data: NotificationData[K], ctx: Context): Email {
  const t = DICTIONARIES[ctx.locale];
  return layout(t, ctx, content(t, kind, data, ctx));
}

/** The same alert for a chat (lib/server/chat.ts), and what its link is called. */
export function renderChat<K extends NotificationKind>(kind: K, data: NotificationData[K], ctx: Context) {
  const t = DICTIONARIES[ctx.locale];
  return { content: content(t, kind, data, ctx), open: t.emails.open };
}

/** How long a notification's text may be; phones cut it off around here anyway. */
const PUSH_BODY_MAX = 240;

/**
 * The same alert as a push notification: the email's subject as its title,
 * its first lines as the text, and the page its button opens (a path).
 */
export function renderPush<K extends NotificationKind>(
  kind: K,
  data: NotificationData[K],
  ctx: Omit<Context, "appUrl">,
): { title: string; body: string; path: string } {
  const t = DICTIONARIES[ctx.locale];
  const c = content(t, kind, data, { ...ctx, appUrl: "" });
  const body = c.lines.join(" ");
  return {
    title: c.subject,
    body: body.length > PUSH_BODY_MAX ? `${body.slice(0, PUSH_BODY_MAX - 1)}…` : body,
    path: c.link ?? `/${ctx.locale}`,
  };
}

export function renderTestEmail(ctx: Context): Email {
  const t = DICTIONARIES[ctx.locale];
  return layout(t, ctx, { subject: t.emails.testSubject, lines: [t.emails.testBody], link: `${ctx.appUrl}/${ctx.locale}` });
}
