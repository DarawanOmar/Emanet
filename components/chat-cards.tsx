"use client";

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CircleCheck, Hash, MessageCircle, Send, Unplug, type LucideIcon } from "lucide-react";
import {
  connectSlackAction,
  connectTelegramAction,
  disconnectChatAction,
  findTelegramChatsAction,
  testChatAction,
} from "@/lib/actions/chat";
import type { ActionResult } from "@/lib/action-types";
import { fmt, isolate } from "@/lib/i18n/config";
import { useI18n } from "@/lib/i18n/client";
import type { ChatStatus } from "@/lib/server/chat";
import { errorText, haptic, run } from "@/components/app-events";
import { ConfirmSheet } from "@/components/confirm-sheet";
import { Field } from "@/components/field";
import { Button, Card, CardHeader, cx } from "@/components/ui";

/** Alerts in Slack: paste the webhook's address, and a first message proves it. */
export function SlackCard({ connected, className }: { connected: ChatStatus["slack"]; className?: string }) {
  const { t } = useI18n();
  const [url, setUrl] = useState("");
  const { pending, error, setError, submit } = useSubmit();

  return (
    <ChatCard icon={Hash} title="Slack" className={className}>
      {connected ? (
        <Connected chat="slack" name="Slack" text={t.chats.connected} />
      ) : (
        <form
          noValidate
          className="flex flex-1 flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit(() => connectSlackAction(url), () => setUrl(""));
          }}
        >
          <Steps items={t.chats.slackSteps} />
          <Field
            label={t.chats.slackUrl}
            type="password"
            ltr
            autoComplete="off"
            placeholder="https://hooks.slack.com/services/…"
            value={url}
            error={error}
            onChange={(e) => {
              setUrl(e.target.value);
              setError(undefined);
            }}
          />
          <div className="mt-auto">
            <Button type="submit" size="sm" loading={pending} disabled={!url.trim()}>
              {t.chats.connect}
            </Button>
          </div>
        </form>
      )}
    </ChatCard>
  );
}

/** Alerts in Telegram: the bot's token, then which of the chats that wrote to it. */
export function TelegramCard({ connected, className }: { connected: ChatStatus["telegram"]; className?: string }) {
  const { t } = useI18n();
  const [token, setToken] = useState("");
  const [found, setFound] = useState<{ bot: string; chats: Array<{ id: string; name: string }> } | null>(null);
  const { pending, error, setError, submit } = useSubmit();
  const [finding, setFinding] = useState(false);

  const find = async () => {
    setFinding(true);
    setError(undefined);
    const result = await run(() => findTelegramChatsAction(token));
    setFinding(false);
    if (!result.ok) {
      setFound(null);
      return setError(errorText(t, result));
    }
    setFound(result.data);
  };

  return (
    <ChatCard icon={MessageCircle} title="Telegram" className={className}>
      {connected ? (
        <Connected chat="telegram" name="Telegram" text={fmt(t.chats.telegramConnected, isolate({ chat: connected.chat, bot: `@${connected.bot}` }))} />
      ) : (
        <form
          noValidate
          className="flex flex-1 flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void find();
          }}
        >
          <Steps items={t.chats.telegramSteps} />
          <Field
            label={t.chats.telegramToken}
            type="password"
            ltr
            autoComplete="off"
            placeholder="123456789:AA…"
            value={token}
            error={error}
            onChange={(e) => {
              setToken(e.target.value);
              setError(undefined);
              setFound(null);
            }}
          />
          {found && (
            <div aria-live="polite" className="rounded-2xl bg-surface-2 px-4 py-3">
              {found.chats.length === 0 ? (
                <p className="text-sm">{fmt(t.chats.noChats, isolate({ bot: `@${found.bot}` }))}</p>
              ) : (
                <>
                  <p className="mb-2 text-sm font-medium text-ink-2">{t.chats.pickChat}</p>
                  <div className="flex flex-col gap-2">
                    {found.chats.map((chat) => (
                      <Button
                        key={chat.id}
                        variant="soft"
                        size="sm"
                        className="!bg-surface"
                        disabled={pending}
                        onClick={() =>
                          void submit(
                            () => connectTelegramAction(token, chat.id),
                            () => {
                              setToken("");
                              setFound(null);
                            },
                          )
                        }
                      >
                        <bdi className="truncate">{chat.name}</bdi>
                      </Button>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
          <div className="mt-auto">
            <Button type="submit" size="sm" variant={found?.chats.length ? "soft" : undefined} loading={finding} disabled={!token.trim() || pending}>
              {t.chats.findChat}
            </Button>
          </div>
        </form>
      )}
    </ChatCard>
  );
}

function useSubmit() {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const submit = async (action: () => Promise<ActionResult>, onDone: () => void) => {
    setPending(true);
    setError(undefined);
    const result = await run(action);
    setPending(false);
    if (!result.ok) return setError(errorText(t, result));
    haptic();
    toast.success(t.chats.connectedToast);
    onDone();
    router.refresh();
  };
  return { pending, error, setError, submit };
}

function ChatCard({ icon, title, className, children }: { icon: LucideIcon; title: string; className?: string; children: ReactNode }) {
  const { t } = useI18n();
  return (
    <Card className={cx("flex flex-col", className)}>
      <CardHeader icon={icon} title={title} hint={t.chats.hint} />
      <div className="mt-5 flex flex-1 flex-col">{children}</div>
    </Card>
  );
}

function Steps({ items }: { items: readonly string[] }) {
  return (
    <ol className="space-y-2 text-sm text-ink-2">
      {items.map((item, i) => (
        <li key={item} className="flex gap-2.5">
          <span aria-hidden className="grid size-5 shrink-0 place-items-center rounded-full bg-surface-2 text-xs font-semibold">
            {i + 1}
          </span>
          <span className="min-w-0 break-words">{item}</span>
        </li>
      ))}
    </ol>
  );
}

function Connected({ chat, name, text }: { chat: "slack" | "telegram"; name: string; text: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [testing, setTesting] = useState(false);
  const [asking, setAsking] = useState(false);

  const test = async () => {
    setTesting(true);
    const result = await run(() => testChatAction(chat));
    setTesting(false);
    if (!result.ok) return void toast.error(errorText(t, result));
    haptic();
    toast.success(t.chats.testSent);
  };

  return (
    <>
      <p className="flex items-center gap-2.5 rounded-2xl bg-pos-soft px-4 py-3 text-sm font-medium">
        <CircleCheck aria-hidden className="size-4 shrink-0 text-pos" />
        <span className="min-w-0 break-words">{text}</span>
      </p>
      <div className="mt-auto flex flex-wrap gap-2 pt-4">
        <Button variant="soft" size="sm" loading={testing} onClick={test}>
          <Send aria-hidden className="size-4 rtl:-scale-x-100" />
          {t.chats.test}
        </Button>
        <Button variant="danger" size="sm" onClick={() => setAsking(true)}>
          <Unplug aria-hidden className="size-4" />
          {t.chats.disconnect}
        </Button>
      </div>
      <ConfirmSheet
        open={asking}
        onOpenChange={setAsking}
        title={fmt(t.chats.disconnectTitle, { name })}
        body={t.chats.disconnectBody}
        confirmLabel={t.chats.disconnect}
        action={() => disconnectChatAction(chat)}
        onDone={() => router.refresh()}
      />
    </>
  );
}
