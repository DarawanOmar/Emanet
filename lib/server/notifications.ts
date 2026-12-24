import { createHash } from "node:crypto";
import nodemailer, { type Transporter } from "nodemailer";
import type { NotificationKind, Prisma } from "@/lib/generated/prisma/client";
import { dirOf, isLocale, type Locale } from "@/lib/i18n/config";
import { appUrl } from "@/lib/server/app-url";
import { connectedChats, sendChat, type Chat } from "@/lib/server/chat";
import { db } from "@/lib/server/db";
import { dictionary, renderChat, renderEmail, renderPush, renderTestEmail, type Email, type NotificationData } from "@/lib/server/emails";
import { pushConfig, pushDeviceCount, sendPushMessages, type PushMessage } from "@/lib/server/push";
import { getTimezone } from "@/lib/server/settings";

/**
 * Alerts: by email, in Slack and Telegram (chat.ts), and as push notifications. `notify()` adds a row to the
 * outbox where something happens; the worker sends the outbox every tick
 * (sendPendingNotifications): a push to every device that turned them on,
 * once, and the email, retried with back-off when refused. Mail goes out
 * through Resend (RESEND_API_KEY) or, without it, SMTP_URL.
 */

export type NotificationSettings = {
  /** Checked addresses. Empty: nothing is sent. */
  to: string[];
  onFailure: boolean;
  onSuccess: boolean;
  onOffline: boolean;
  onStorage: boolean;
  onSize: boolean;
  onDisk: boolean;
  weekly: boolean;
  locale: Locale;
};

const KEY = "notifications";
const MAX_RECIPIENTS = 5;
const EMAIL = /^[^\s@,;<>"]+@[^\s@,;<>".]+(\.[^\s@,;<>".]+)+$/;

/**
 * Which switch under Settings lets each kind through. Restores have none:
 * they are rare, started by hand, and someone is waiting for the result.
 */
const SWITCH: Record<NotificationKind, Exclude<keyof NotificationSettings, "to" | "locale"> | null> = {
  BACKUP_FAILED: "onFailure",
  BACKUP_SUCCEEDED: "onSuccess",
  BACKUP_OVERDUE: "onFailure",
  RESTORE_FAILED: null,
  RESTORE_SUCCEEDED: null,
  AGENT_OFFLINE: "onOffline",
  AGENT_ONLINE: "onOffline",
  STORAGE_ERROR: "onStorage",
  COPY_FAILED: "onStorage",
  WORKER_DOWN: "onOffline",
  WORKER_UP: "onOffline",
  BACKUP_SIZE: "onSize",
  DISK_LOW: "onDisk",
  WEEKLY_SUMMARY: "weekly",
  DATABASE_GONE: "onFailure",
};

/** The kind's switch is on (by email and push alike). */
const switchedOn = (settings: NotificationSettings, kind: NotificationKind) => {
  const gate = SWITCH[kind];
  return gate === null || settings[gate];
};

/** A repeat (same dedupe key) within this window isn't sent again. */
export const DEDUPE_WINDOW_MS = 6 * 60 * 60_000;
/** Wait after the 1st, 2nd… refused send. */
const RETRY_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000];
const MAX_ATTEMPTS = RETRY_MS.length + 1;
/** News older than this isn't worth sending any more. */
const MAX_AGE_MS = 24 * 60 * 60_000;
/** Sent and failed rows are kept this long, then dropped. */
const KEEP_MS = 90 * 24 * 60 * 60_000;

/** "a@x.com, b@y.org" → ["a@x.com", "b@y.org"], or null if any address is off. */
export function parseRecipients(text: string): string[] | null {
  const list = text
    .split(/[,;\s]+/)
    .map((value) => value.trim())
    .filter(Boolean);
  if (list.length > MAX_RECIPIENTS) return null;
  if (list.some((value) => value.length > 254 || !EMAIL.test(value))) return null;
  const seen = new Set<string>();
  return list.filter((value) => {
    const key = value.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Saved settings; before anything is saved, the owner's address with everything on but successes. */
export async function getNotificationSettings(): Promise<NotificationSettings> {
  const row = await db.setting.findUnique({ where: { key: KEY } });
  const saved = (row?.value && typeof row.value === "object" && !Array.isArray(row.value) ? row.value : {}) as Record<
    string,
    unknown
  >;
  const flag = (value: unknown, fallback: boolean) => (typeof value === "boolean" ? value : fallback);
  let to = Array.isArray(saved.to) ? saved.to.filter((value): value is string => typeof value === "string") : null;
  if (!to) {
    const owner = await db.user.findFirst({ orderBy: { createdAt: "asc" }, select: { email: true } });
    to = owner ? [owner.email] : [];
  }
  return {
    to,
    onFailure: flag(saved.onFailure, true),
    onSuccess: flag(saved.onSuccess, false),
    onOffline: flag(saved.onOffline, true),
    onStorage: flag(saved.onStorage, true),
    onSize: flag(saved.onSize, true),
    onDisk: flag(saved.onDisk, true),
    weekly: flag(saved.weekly, true),
    locale: typeof saved.locale === "string" && isLocale(saved.locale) ? saved.locale : "en",
  };
}

export async function saveNotificationSettings(settings: NotificationSettings) {
  const value = { ...settings } satisfies Prisma.InputJsonObject;
  await db.setting.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } });
}

/**
 * Queues an alert, if its switch is on and someone receives it. With a
 * `dedupeKey`, a repeat within DEDUPE_WINDOW_MS is dropped. Never throws: a
 * failed alert must not fail the backup it is about.
 */
export async function notify<K extends NotificationKind>(kind: K, data: NotificationData[K], dedupeKey?: string) {
  try {
    const settings = await getNotificationSettings();
    if (!switchedOn(settings, kind)) return;
    // Someone has to receive it: an address, a chat, or a device with push on.
    if (settings.to.length === 0 && (await connectedChats()).length === 0 && (await pushDeviceCount()) === 0) return;
    if (dedupeKey) {
      const recent = await db.notification.findFirst({
        where: { dedupeKey, createdAt: { gte: new Date(Date.now() - DEDUPE_WINDOW_MS) } },
        select: { id: true },
      });
      if (recent) return;
    }
    await db.notification.create({
      // The app's clock, the same one the sender compares against.
      data: { kind, data: data as unknown as Prisma.InputJsonObject, dedupeKey: dedupeKey ?? null, nextTryAt: new Date() },
    });
  } catch (error) {
    console.error("[notify] could not queue", kind, error);
  }
}

// ─── Sending ─────────────────────────────────────────────────────────────────
//
// Two ways out: Resend's HTTP API when RESEND_API_KEY is set (production),
// otherwise SMTP_URL (Mailpit locally, or any mail server).

const resendKey = () => process.env.RESEND_API_KEY?.trim() || null;

export function mailConfigured() {
  return !!resendKey() || !!process.env.SMTP_URL?.trim();
}

let transport: Transporter | null = null;

function mailer() {
  transport ??= nodemailer.createTransport(process.env.SMTP_URL!.trim());
  return transport;
}

const RESEND_URL = "https://api.resend.com/emails";
const RESEND_TIMEOUT_MS = 20_000;

/**
 * One email through Resend. With an `idempotencyKey`, Resend sends it once
 * even if this is called again (a retry after a timeout whose request did go
 * through) within 24 hours.
 */
async function sendWithResend(
  key: string,
  message: {
    from: string;
    to: string[];
    subject: string;
    text: string;
    html: string;
    // Inline images: `content_id` is what the HTML's `cid:` points at.
    attachments: { filename: string; content: string; content_type: string; content_id: string }[];
  },
  idempotencyKey?: string,
) {
  const response = await fetch(RESEND_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
    body: JSON.stringify(message),
    signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
  });
  if (response.ok) return;
  // Errors come back as { statusCode, name, message }.
  const body = (await response.json().catch(() => null)) as { name?: string; message?: string } | null;
  const detail = body?.message || response.statusText || "no details";
  throw new Error(`Resend ${response.status}${body?.name ? ` ${body.name}` : ""}: ${detail}`);
}

/**
 * `key` names one outbox row's email, so a retry of it isn't sent twice. The
 * content's hash is part of it: if the recipients or wording change between
 * tries, Resend treats it as a new email instead of refusing the reused key.
 */
async function deliver(to: string[], email: Email, key?: string) {
  const message = {
    from: process.env.MAIL_FROM?.trim() || "Emanet Backup <backup@localhost>",
    to,
    subject: email.subject,
    text: email.text,
    html: email.html,
  };
  const apiKey = resendKey();
  if (apiKey) {
    const idempotencyKey = key
      ? `${key}-${createHash("sha256").update(JSON.stringify(message)).digest("hex").slice(0, 24)}`
      : undefined;
    const attachments = email.images.map((image) => ({
      filename: image.filename,
      content: image.base64,
      content_type: image.contentType,
      content_id: image.cid,
    }));
    await sendWithResend(apiKey, { ...message, attachments }, idempotencyKey);
    return;
  }
  // A `cid` makes Nodemailer send it inline rather than as a file to download.
  const attachments = email.images.map((image) => ({
    filename: image.filename,
    content: image.base64,
    encoding: "base64",
    contentType: image.contentType,
    cid: image.cid,
  }));
  await mailer().sendMail({ ...message, attachments });
}

type Channel = "email" | Chat;
const CHAT_NAME: Record<Chat, string> = { slack: "Slack", telegram: "Telegram" };

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 1000);

/** Same tag replaces the earlier notification: "back online" takes the place of "offline". */
function pushTag(kind: NotificationKind, data: unknown, id: bigint) {
  if (kind === "AGENT_OFFLINE" || kind === "AGENT_ONLINE") return `agent-${(data as { serverId: string }).serverId}`;
  if (kind === "WORKER_DOWN" || kind === "WORKER_UP") return "worker";
  return `alert-${id}`;
}

/** One alert to every device with push on, each in its own language. Returns how many arrived. */
async function pushAlert(row: { id: bigint; kind: NotificationKind; data: unknown }, timezone: string) {
  if (!pushConfig()) return 0;
  const devices = await db.pushSubscription.findMany({ select: { endpoint: true, p256dh: true, auth: true, locale: true } });
  if (devices.length === 0) return 0;
  const tag = pushTag(row.kind, row.data, row.id);
  return sendPushMessages(
    devices.map((device) => {
      const locale = isLocale(device.locale) ? device.locale : "en";
      const push = renderPush(row.kind, row.data as never, { locale, timezone });
      const message: PushMessage = { title: push.title, body: push.body, tag, url: push.path, lang: locale, dir: dirOf(locale) };
      return { target: device, message };
    }),
  );
}

/**
 * Sends what's due in the outbox. Each row is claimed first (its attempt
 * count goes up and its next try moves on), so two workers never send the
 * same alert. The push goes out on the first try only; email, Slack and
 * Telegram are retried, each until it has arrived there.
 */
export async function sendPendingNotifications(now = new Date()) {
  const rows = await db.notification.findMany({
    where: { status: "PENDING", nextTryAt: { lte: now } },
    orderBy: { id: "asc" },
    take: 20,
  });
  if (rows.length === 0) return { sent: 0, failed: 0, pushed: 0 };

  const [settings, timezone, chats] = await Promise.all([getNotificationSettings(), getTimezone(), connectedChats()]);
  /** Chats that didn't answer in this pass: the other alerts don't each wait for them too. */
  const unreachable = new Map<Channel, Error>();
  let sent = 0;
  let failed = 0;
  let pushed = 0;
  for (const row of rows) {
    const attempt = row.attempts + 1;
    const claimed = await db.notification.updateMany({
      where: { id: row.id, status: "PENDING", attempts: row.attempts },
      data: { attempts: attempt, nextTryAt: new Date(now.getTime() + RETRY_MS[Math.min(attempt, RETRY_MS.length) - 1]) },
    });
    if (claimed.count !== 1) continue;
    const giveUp = async (message: string) => {
      failed++;
      await db.notification.update({ where: { id: row.id }, data: { status: "FAILED", lastError: message } });
    };
    const markSent = () =>
      db.notification.update({ where: { id: row.id }, data: { status: "SENT", sentAt: new Date(), lastError: null } });

    if (!switchedOn(settings, row.kind)) {
      await giveUp("Alerts of this kind were switched off.");
      continue;
    }
    if (now.getTime() - row.createdAt.getTime() > MAX_AGE_MS) {
      await giveUp("Not sent within a day; dropped.");
      continue;
    }

    const devices = attempt === 1 ? await pushAlert(row, timezone).catch(() => 0) : 0;
    pushed += devices;

    const channels: Channel[] = [...(settings.to.length > 0 && mailConfigured() ? (["email"] as const) : []), ...chats];
    if (channels.length === 0) {
      // Nothing else to send: done if a device got it.
      if (devices > 0) {
        sent++;
        await markSent();
      } else {
        await giveUp(
          settings.to.length === 0
            ? "Nobody receives it: no email addresses, no chat, and no device took the push."
            : "Neither RESEND_API_KEY nor SMTP_URL is set, no chat is connected, and no device took the push.",
        );
      }
      continue;
    }

    const delivered = new Set(Array.isArray(row.delivered) ? (row.delivered as string[]) : []);
    const context = { locale: settings.locale, timezone, appUrl: appUrl() };
    const problems: string[] = [];
    await Promise.all(
      channels
        .filter((channel) => !delivered.has(channel))
        .map(async (channel) => {
          try {
            const known = unreachable.get(channel);
            if (known) throw known;
            if (channel === "email") {
              await deliver(settings.to, renderEmail(row.kind, row.data as never, context), `notification-${row.id}`);
            } else {
              const { content, open } = renderChat(row.kind, row.data as never, context);
              await sendChat(channel, content, open);
            }
            delivered.add(channel);
          } catch (error) {
            if (channel !== "email" && error instanceof Error && !/ \d{3}: /.test(error.message)) unreachable.set(channel, error);
            const why = reason(error);
            problems.push(channel === "email" || why.startsWith(CHAT_NAME[channel]) ? why : `${CHAT_NAME[channel]}: ${why}`);
          }
        }),
    );
    const progress = { delivered: [...delivered] };
    if (problems.length === 0) {
      sent++;
      await db.notification.update({ where: { id: row.id }, data: { ...progress, status: "SENT", sentAt: new Date(), lastError: null } });
    } else {
      const lastError = problems.join(" | ").slice(0, 1000);
      const last = attempt >= MAX_ATTEMPTS;
      if (last) failed++;
      await db.notification.update({ where: { id: row.id }, data: { ...progress, lastError, ...(last ? { status: "FAILED" as const } : {}) } });
    }
  }
  return { sent, failed, pushed };
}

/** Sends a test email straight away (not through the outbox), so Settings can show the result. */
export async function sendTestEmail(
  to: string[],
  locale: Locale,
): Promise<{ ok: true } | { ok: false; error: "mailNotConfigured" } | { ok: false; error: "mailFailed"; message: string }> {
  if (!mailConfigured()) return { ok: false, error: "mailNotConfigured" };
  try {
    await deliver(to, renderTestEmail({ locale, timezone: await getTimezone(), appUrl: appUrl() }));
    return { ok: true };
  } catch (error) {
    return { ok: false, error: "mailFailed", message: reason(error).slice(0, 300) };
  }
}

/** The message that proves a chat works, in the alerts' language. */
export async function chatHello() {
  const { locale } = await getNotificationSettings();
  const t = dictionary(locale);
  return { content: { subject: t.chats.helloTitle, lines: [t.chats.helloBody], link: `${appUrl()}/${locale}` }, open: t.emails.open };
}

/** Sends a test notification to one device of the owner's, straight away. */
export async function sendTestPush(
  userId: string,
  endpoint: string,
): Promise<{ ok: true } | { ok: false; error: "pushNotOn" | "pushTestFailed" }> {
  if (!pushConfig()) return { ok: false, error: "pushNotOn" };
  const device = await db.pushSubscription.findFirst({
    where: { endpoint, userId },
    select: { endpoint: true, p256dh: true, auth: true, locale: true },
  });
  if (!device) return { ok: false, error: "pushNotOn" };
  const locale = isLocale(device.locale) ? device.locale : "en";
  const t = dictionary(locale);
  const delivered = await sendPushMessages([
    {
      target: device,
      message: { title: t.push.testTitle, body: t.push.testBody, tag: "test", url: `/${locale}/settings`, lang: locale, dir: dirOf(locale) },
    },
  ]);
  return delivered > 0 ? { ok: true } : { ok: false, error: "pushTestFailed" };
}

/** Old outbox rows. */
export async function pruneNotifications(now = new Date()) {
  await db.notification.deleteMany({
    where: { status: { in: ["SENT", "FAILED"] }, createdAt: { lt: new Date(now.getTime() - KEEP_MS) } },
  });
}
