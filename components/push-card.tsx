"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Bell, BellOff, BellRing, Send, TriangleAlert } from "lucide-react";
import { logoutAction } from "@/lib/actions/auth";
import { deletePushSubscriptionAction, savePushSubscriptionAction, sendTestPushAction } from "@/lib/actions/push";
import { useI18n } from "@/lib/i18n/client";
import {
  currentSubscription,
  pushSupport,
  refreshedSubscription,
  registerWorker,
  renewedSubscription,
  subscribeThisDevice,
  subscriptionPayload,
} from "@/lib/push-client";
import { errorText, haptic, run } from "@/components/app-events";
import { Button, Card, CardHeader, Switch, cx } from "@/components/ui";

/**
 * Runs once on every signed-in screen when push is set up on the server:
 * registers the service worker, keeps this device's subscription current
 * (new language, new keys, or expired at the push service), refreshes the
 * screen when an alert arrives, and follows a tapped notification.
 */
export function PushSync({ publicKey }: { publicKey: string }) {
  const { locale } = useI18n();
  const router = useRouter();

  useEffect(() => {
    registerWorker();
    let cancelled = false;
    const sync = async () => {
      const subscription = await refreshedSubscription(publicKey);
      if (!subscription || cancelled) return;
      const saved = await run(() => savePushSubscriptionAction(subscriptionPayload(subscription, locale)));
      // The server had dropped it: the push service expired this endpoint,
      // so the device would never hear from us again. Get a fresh one.
      if (saved.ok && !saved.data.known && !cancelled) {
        await run(() => deletePushSubscriptionAction(subscription.endpoint));
        const fresh = await renewedSubscription(publicKey);
        if (fresh) await run(() => savePushSubscriptionAction(subscriptionPayload(fresh, locale)));
      }
    };
    sync().catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [publicKey, locale]);

  // Messages from public/sw.js.
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; url?: string } | null;
      if (data?.type === "emanet:notification") router.refresh();
      if (data?.type === "emanet:open" && typeof data.url === "string" && data.url.startsWith("/")) router.push(data.url);
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onMessage);
  }, [router]);

  return null;
}

type PushState = "loading" | "on" | "off" | "denied" | "unsupported" | "iosInstall";

/** Settings: push notifications on this device, on or off, plus a test. */
export function PushCard({ publicKey, className }: { publicKey: string; className?: string }) {
  const { locale, t } = useI18n();
  const [state, setState] = useState<PushState>("loading");
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const detect = async (): Promise<PushState> => {
      const support = pushSupport();
      if (support !== "supported") return support;
      if (Notification.permission === "denied") return "denied";
      const subscription = await currentSubscription();
      return subscription && Notification.permission === "granted" ? "on" : "off";
    };
    detect()
      .then((next) => !cancelled && setState(next))
      .catch(() => !cancelled && setState("off"));
    return () => {
      cancelled = true;
    };
  }, []);

  async function enable() {
    setBusy(true);
    try {
      const subscription = await subscribeThisDevice(publicKey);
      if (!subscription) {
        setState(Notification.permission === "denied" ? "denied" : "off");
        return;
      }
      const result = await run(() => savePushSubscriptionAction(subscriptionPayload(subscription, locale)));
      if (!result.ok) {
        await subscription.unsubscribe().catch(() => {});
        toast.error(errorText(t, result));
        return;
      }
      haptic();
      setState("on");
      toast.success(t.push.onToast);
    } catch (error) {
      console.warn("[push] could not subscribe", error);
      toast.error(t.errors.pushFailed);
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    try {
      const subscription = await currentSubscription();
      if (subscription) {
        await run(() => deletePushSubscriptionAction(subscription.endpoint));
        await subscription.unsubscribe().catch(() => {});
      }
      setState("off");
      toast.success(t.push.offToast);
    } finally {
      setBusy(false);
    }
  }

  async function test() {
    const subscription = await currentSubscription();
    if (!subscription) return void setState("off");
    setTesting(true);
    const result = await run(() => sendTestPushAction(subscription.endpoint));
    setTesting(false);
    if (!result.ok) return void toast.error(errorText(t, result));
    haptic();
    toast.success(t.push.testSent);
  }

  const switchable = state === "on" || state === "off" || state === "loading";
  const notice: Partial<Record<PushState, string>> = {
    denied: t.push.blocked,
    unsupported: t.push.unsupported,
    iosInstall: t.push.ios,
  };
  const Icon = state === "on" ? BellRing : switchable ? Bell : BellOff;

  return (
    <Card className={cx("flex flex-col", className)}>
      <CardHeader icon={Bell} title={t.push.title} hint={t.push.hint} />

      {switchable ? (
        <div className="mt-5 flex items-center gap-3 rounded-2xl bg-surface-2 px-4 py-3.5">
          <span
            aria-hidden
            className={cx(
              "grid size-9 shrink-0 place-items-center rounded-xl transition-colors duration-200",
              state === "on" ? "bg-gold text-gold-ink" : "bg-surface text-ink-3",
            )}
          >
            <Icon className="size-[1.125rem]" />
          </span>
          <p className="min-w-0 flex-1 text-sm font-medium">{state === "on" ? t.push.onBody : t.push.offBody}</p>
          <Switch
            checked={state === "on"}
            disabled={busy || state === "loading"}
            label={t.push.title}
            onChange={(next) => void (next ? enable() : disable())}
          />
        </div>
      ) : (
        <Notice>{notice[state]}</Notice>
      )}

      {state === "on" && (
        <div className="mt-auto pt-4">
          <Button variant="soft" size="sm" loading={testing} onClick={test}>
            <Send aria-hidden className="size-4 rtl:-scale-x-100" />
            {t.push.test}
          </Button>
        </div>
      )}
    </Card>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <p className="mt-5 flex gap-2.5 rounded-2xl bg-warn-soft px-4 py-3 text-sm">
      <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" />
      <span>{children}</span>
    </p>
  );
}

/**
 * Sign out, after this device stops getting the owner's notifications (it
 * may be a shared or borrowed computer).
 */
export function SignOutForm({ locale, children }: { locale: string; children: ReactNode }) {
  return (
    <form
      action={async () => {
        await forgetThisDevice();
        await logoutAction(locale);
      }}
    >
      {children}
    </form>
  );
}

async function forgetThisDevice() {
  try {
    const subscription = await currentSubscription();
    if (!subscription) return;
    await run(() => deletePushSubscriptionAction(subscription.endpoint));
    await subscription.unsubscribe();
  } catch {
    /* signing out matters more */
  }
}
