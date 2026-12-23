import { Prisma } from "@/lib/generated/prisma/client";
import { openSecret, sealSecret } from "@/lib/server/crypto";
import { db } from "@/lib/server/db";
import type { Content } from "@/lib/server/emails";

/**
 * Alerts in Slack and Telegram. Slack takes them through an incoming webhook
 * (its address is the secret), Telegram through the owner's own bot. Both
 * secrets are sealed with APP_ENCRYPTION_KEY and never reach a screen.
 */

export const CHATS = ["slack", "telegram"] as const;
export type Chat = (typeof CHATS)[number];

type Saved = {
  slack?: { urlEnc: string };
  telegram?: { tokenEnc: string; bot: string; chatId: string; chat: string };
};

const KEY = "chats";
const TIMEOUT_MS = 10_000;
/** Longest error text sent along; the rest is a click away. */
const DETAILS_MAX = 1200;

const SLACK_URL = /^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9]+\/[A-Za-z0-9]+\/[A-Za-z0-9]+$/;
const TELEGRAM_TOKEN = /^\d{5,20}:[A-Za-z0-9_-]{30,64}$/;
const TELEGRAM_CHAT = /^-?\d{1,20}$/;

export const isSlackUrl = (value: string) => SLACK_URL.test(value);
export const isTelegramToken = (value: string) => TELEGRAM_TOKEN.test(value);
export const isTelegramChat = (value: string) => TELEGRAM_CHAT.test(value);

/** Tests stand in for both services (never set it anywhere else). */
const testUrl = () => process.env.CHAT_TEST_URL || null;

async function read(): Promise<Saved> {
  const row = await db.setting.findUnique({ where: { key: KEY } });
  return row?.value && typeof row.value === "object" && !Array.isArray(row.value) ? (row.value as Saved) : {};
}

/** Changes one service's part, with the row locked: the other's stays as it is. */
async function write(chat: Chat, value: Saved[Chat] | null) {
  // Not an upsert: two at once would both try to create it, and one would fail.
  await db.setting.createMany({ data: { key: KEY, value: {} }, skipDuplicates: true });
  await db.$transaction(async (tx) => {
    const [row] = await tx.$queryRaw<Array<{ value: unknown }>>`SELECT value FROM Setting WHERE \`key\` = ${KEY} FOR UPDATE`;
    const saved = (typeof row.value === "string" ? JSON.parse(row.value) : row.value) as Record<string, unknown>;
    const next = { ...saved, [chat]: value ?? undefined };
    await tx.setting.update({ where: { key: KEY }, data: { value: JSON.parse(JSON.stringify(next)) as Prisma.InputJsonObject } });
  });
}

/** What Settings shows: which are connected, and to whom. No secrets. */
export async function chatStatus() {
  const saved = await read();
  return {
    slack: !!saved.slack,
    telegram: saved.telegram ? { bot: saved.telegram.bot, chat: saved.telegram.chat } : null,
  };
}
export type ChatStatus = Awaited<ReturnType<typeof chatStatus>>;

/** The services that are connected right now. */
export async function connectedChats(): Promise<Chat[]> {
  const saved = await read();
  return CHATS.filter((chat) => saved[chat]);
}

// ─── Sending ─────────────────────────────────────────────────────────────────

/** Never says the address: it holds the secret. */
async function post(url: string, body: unknown) {
  try {
    return await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") throw new Error("No answer in time.");
    const code = (error as { cause?: { code?: unknown } }).cause?.code;
    throw new Error(`Could not connect${typeof code === "string" ? ` (${code})` : ""}.`);
  }
}

const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const clip = (value: string, max: number) => (value.length > max ? `${value.slice(0, max - 1)}…` : value);

export function slackMessage(c: Content, openLabel: string) {
  const plain = (text: string, max: number) => ({ type: "plain_text", text: clip(text, max), emoji: false });
  // Names and errors go in as plain text or code, so nothing in them is read as formatting or a mention.
  let details = clip(c.details ?? "", DETAILS_MAX).replaceAll("```", "'''");
  while (escape(details).length > 2900) details = clip(details, details.length - 100);
  return {
    text: escape(c.subject),
    unfurl_links: false,
    blocks: [
      { type: "header", text: plain(c.subject, 150) },
      ...(c.lines.length > 0 ? [{ type: "section", text: plain(c.lines.join("\n"), 3000) }] : []),
      ...(details ? [{ type: "section", text: { type: "mrkdwn", text: `\`\`\`${escape(details)}\`\`\`` } }] : []),
      ...(c.link ? [{ type: "section", text: { type: "mrkdwn", text: `<${escape(c.link)}|${escape(openLabel)}>` } }] : []),
    ],
  };
}

export function telegramText(c: Content, openLabel: string) {
  return [
    `<b>${escape(clip(c.subject, 300))}</b>`,
    escape(clip(c.lines.join("\n"), 2000)),
    ...(c.details ? [`<pre>${escape(clip(c.details, DETAILS_MAX))}</pre>`] : []),
    ...(c.link ? [`<a href="${escape(c.link).replaceAll('"', "&quot;")}">${escape(openLabel)}</a>`] : []),
  ]
    .filter(Boolean)
    .join("\n\n");
}

async function sendSlack(url: string, c: Content, openLabel: string) {
  const test = testUrl();
  const response = await post(test ? `${test}${new URL(url).pathname}` : url, slackMessage(c, openLabel));
  if (response.ok) return;
  // Slack answers with a word: no_service, channel_is_archived, invalid_payload…
  const reason = (await response.text().catch(() => "")).trim();
  throw new Error(`Slack ${response.status}: ${clip(reason, 200) || response.statusText}`);
}

async function telegram<T>(token: string, method: string, body: unknown): Promise<T> {
  const response = await post(`${testUrl() ?? "https://api.telegram.org"}/bot${token}/${method}`, body);
  const reply = (await response.json().catch(() => null)) as { ok?: boolean; result?: T; description?: string } | null;
  if (reply?.ok) return reply.result as T;
  throw new Error(`Telegram ${response.status}: ${clip(reply?.description ?? response.statusText, 200)}`);
}

const sendTelegram = (token: string, chatId: string, c: Content, openLabel: string) =>
  telegram(token, "sendMessage", {
    chat_id: chatId,
    text: telegramText(c, openLabel),
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
  });

/** Sends to a connected service; throws with the reason when it's refused. */
export async function sendChat(chat: Chat, c: Content, openLabel: string) {
  const saved = await read();
  if (chat === "slack" && saved.slack) return void (await sendSlack(openSecret(saved.slack.urlEnc), c, openLabel));
  if (chat === "telegram" && saved.telegram) {
    return void (await sendTelegram(openSecret(saved.telegram.tokenEnc), saved.telegram.chatId, c, openLabel));
  }
  throw new Error("Not connected any more.");
}

// ─── Connecting ──────────────────────────────────────────────────────────────

/** Saved only once `hello` has arrived, so what is saved works. */
export async function connectSlack(url: string, hello: Content, openLabel: string) {
  await sendSlack(url, hello, openLabel);
  await write("slack", { urlEnc: sealSecret(url) });
}

export type TelegramChat = { id: string; name: string };

type Update = Record<string, { chat?: { id: number; title?: string; first_name?: string; last_name?: string; username?: string } } | undefined>;

/**
 * The bot's name and who wrote to it lately, newest first. Anyone can write to
 * a bot, so the owner picks the chat; it's never picked for them.
 */
export async function findTelegramChats(token: string): Promise<{ bot: string; chats: TelegramChat[] }> {
  const me = await telegram<{ username?: string }>(token, "getMe", {});
  const updates = await telegram<Update[]>(token, "getUpdates", { limit: 100, timeout: 0 });
  const chats = new Map<string, TelegramChat>();
  for (const update of [...updates].reverse()) {
    const chat = (update.message ?? update.my_chat_member ?? update.channel_post)?.chat;
    if (!chat || chats.has(String(chat.id))) continue;
    const person = [chat.first_name, chat.last_name].filter(Boolean).join(" ");
    const name = [chat.title ?? person, chat.username ? `@${chat.username}` : ""].filter(Boolean).join(" ");
    chats.set(String(chat.id), { id: String(chat.id), name: clip(name || String(chat.id), 100) });
  }
  return { bot: me.username ?? "", chats: [...chats.values()].slice(0, 10) };
}

export async function connectTelegram(token: string, chatId: string, hello: Content, openLabel: string) {
  const me = await telegram<{ username?: string }>(token, "getMe", {});
  const sent = await telegram<{ chat?: { title?: string; first_name?: string; last_name?: string } }>(token, "sendMessage", {
    chat_id: chatId,
    text: telegramText(hello, openLabel),
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
  });
  const chat = sent.chat?.title ?? [sent.chat?.first_name, sent.chat?.last_name].filter(Boolean).join(" ");
  await write("telegram", { tokenEnc: sealSecret(token), bot: me.username ?? "", chatId, chat: clip(chat || chatId, 100) });
}

export const disconnectChat = (chat: Chat) => write(chat, null);
