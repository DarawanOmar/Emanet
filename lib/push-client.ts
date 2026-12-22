/**
 * Browser side of push notifications: the service worker, permission, and
 * subscribing this device. Only import from Client Components.
 */

export type PushSupport = "supported" | "unsupported" | "iosInstall";

/** iPhones only get push once the app is on the Home Screen. */
export function pushSupport(): PushSupport {
  const ok = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  if (ok) return "supported";
  const ios =
    /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone =
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    window.matchMedia("(display-mode: standalone)").matches;
  return ios && !standalone ? "iosInstall" : "unsupported";
}

/** Registers public/sw.js (once per page load is enough; the browser keeps it). */
export function registerWorker() {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch((error) => {
    console.warn("[push] service worker not registered", error);
  });
}

function keyBytes(base64: string) {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(padded);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/** The registered worker, or null if it doesn't become ready in time. */
async function workerRegistration(timeoutMs = 8000) {
  if (!("serviceWorker" in navigator)) return null;
  registerWorker();
  const timeout = new Promise<null>((resolve) => window.setTimeout(() => resolve(null), timeoutMs));
  return Promise.race([navigator.serviceWorker.ready, timeout]);
}

export async function currentSubscription() {
  if (!("serviceWorker" in navigator)) return null;
  const registration = await navigator.serviceWorker.getRegistration("/");
  return (await registration?.pushManager.getSubscription()) ?? null;
}

/** Subscribed with a different server key (keys were replaced): must subscribe again. */
function staleKey(subscription: PushSubscription, key: Uint8Array) {
  const current = subscription.options?.applicationServerKey;
  if (!current) return false;
  const bytes = new Uint8Array(current);
  return bytes.length !== key.length || bytes.some((byte, i) => byte !== key[i]);
}

/** Asks for permission (if needed) and subscribes this device. Null when the person said no. */
export async function subscribeThisDevice(publicKey: string) {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return null;
  const registration = await workerRegistration();
  if (!registration) throw new Error("Service worker not ready");
  return ensureSubscribed(registration, publicKey);
}

async function ensureSubscribed(registration: ServiceWorkerRegistration, publicKey: string) {
  const key = keyBytes(publicKey);
  let subscription = await registration.pushManager.getSubscription();
  if (subscription && staleKey(subscription, key)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  if (subscription) return subscription;
  // A browser's first subscription can take half a minute (it registers with
  // its push service), and some never finish (no connection, private
  // windows). Give up eventually so the switch doesn't spin forever.
  const timeout = new Promise<never>((_, reject) =>
    window.setTimeout(() => reject(new Error("Push subscribe timed out")), 60_000),
  );
  return Promise.race([
    registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }),
    timeout,
  ]);
}

/** On app start: keep an existing subscription valid (new key, new language). */
export async function refreshedSubscription(publicKey: string) {
  if (pushSupport() !== "supported" || Notification.permission !== "granted") return null;
  const registration = await navigator.serviceWorker.getRegistration("/");
  if (!registration || !(await registration.pushManager.getSubscription())) return null;
  return ensureSubscribed(registration, publicKey);
}

/**
 * Swaps this device's subscription for a fresh one, for when the push
 * service expired the old endpoint (the server drops it on a 404/410).
 */
export async function renewedSubscription(publicKey: string) {
  const registration = await navigator.serviceWorker.getRegistration("/");
  const old = await registration?.pushManager.getSubscription();
  if (!registration || !old) return null;
  await old.unsubscribe().catch(() => {});
  return ensureSubscribed(registration, publicKey);
}

/** What the server stores for a subscription. */
export function subscriptionPayload(subscription: PushSubscription, locale: string) {
  const json = subscription.toJSON();
  return {
    endpoint: subscription.endpoint,
    p256dh: json.keys?.p256dh ?? "",
    auth: json.keys?.auth ?? "",
    locale,
  };
}
