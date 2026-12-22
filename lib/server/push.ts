import { WebPushError, sendNotification } from "web-push";
import { db } from "@/lib/server/db";

/**
 * Web Push: alerts as notifications on a phone or computer. Off until the
 * VAPID keys are set in .env. Plain TypeScript (the worker sends them).
 */
export function pushConfig() {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  if (!publicKey || !privateKey) return null;
  const appUrl = process.env.APP_URL?.trim();
  // Push services want a contact: a mailto: or https: URL.
  const subject =
    process.env.VAPID_SUBJECT?.trim() || (appUrl?.startsWith("https://") ? appUrl : "mailto:push@example.com");
  return { publicKey, privateKey, subject };
}

/** The public key browsers subscribe with, or null when push is off. */
export function getPushPublicKey() {
  return pushConfig()?.publicKey ?? null;
}

/**
 * Browsers hand out endpoints on their vendor's push service. Anything else
 * is refused, so the server never posts to an address someone made up.
 */
const PUSH_HOSTS = [
  "fcm.googleapis.com",
  "android.googleapis.com",
  "push.services.mozilla.com",
  "push.apple.com",
  "notify.windows.com",
];

export const MAX_ENDPOINT = 700;

export function isPushEndpoint(value: string) {
  if (value.length > MAX_ENDPOINT) return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      PUSH_HOSTS.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`))
    );
  } catch {
    return false;
  }
}

/** What public/sw.js receives. */
export type PushMessage = {
  title: string;
  body: string;
  /** Same tag replaces the earlier notification on the device. */
  tag: string;
  /** Opened when the notification is tapped (a path in this app). */
  url: string;
  lang: string;
  dir: "ltr" | "rtl";
};

export type PushTarget = { endpoint: string; p256dh: string; auth: string };

/**
 * Sends each message to its subscription; returns how many arrived at the
 * push service. Subscriptions the push service says are gone (expired,
 * browser data cleared, app uninstalled) are deleted.
 */
export async function sendPushMessages(messages: Array<{ target: PushTarget; message: PushMessage }>) {
  const config = pushConfig();
  if (!config || messages.length === 0) return 0;

  const gone: string[] = [];
  let delivered = 0;
  await Promise.all(
    messages.map(async ({ target, message }) => {
      try {
        await sendNotification(
          { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
          JSON.stringify(message),
          {
            vapidDetails: config,
            // An alert a day late isn't worth showing.
            TTL: 60 * 60 * 24,
            urgency: "high",
            timeout: 10_000,
          },
        );
        delivered++;
      } catch (error) {
        if (error instanceof WebPushError && (error.statusCode === 404 || error.statusCode === 410)) {
          console.info(`[push] subscription expired (${error.statusCode}), removing it`);
          gone.push(target.endpoint);
        } else {
          console.warn(
            "[push] delivery failed",
            error instanceof WebPushError ? `${error.statusCode} ${error.body}` : error,
          );
        }
      }
    }),
  );

  if (gone.length > 0) await db.pushSubscription.deleteMany({ where: { endpoint: { in: gone } } });
  return delivered;
}

/** Devices with push on. */
export function pushDeviceCount() {
  return pushConfig() ? db.pushSubscription.count() : Promise.resolve(0);
}
