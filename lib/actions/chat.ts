"use server";

import { done, fail, type ActionResult, type Failure } from "@/lib/action-types";
import { owner, refreshAll } from "@/lib/actions/guard";
import { audit } from "@/lib/server/audit";
import {
  CHATS,
  connectSlack,
  connectTelegram,
  disconnectChat,
  findTelegramChats,
  isSlackUrl,
  isTelegramChat,
  isTelegramToken,
  sendChat,
  type Chat,
  type TelegramChat,
} from "@/lib/server/chat";
import { chatHello } from "@/lib/server/notifications";
import { allowAttempt } from "@/lib/server/rate-limit";

const refused = (error: unknown, field?: string): Failure => ({
  ok: false,
  error: "chatFailed",
  vars: { message: error instanceof Error ? error.message : String(error) },
  field,
});

/** Sends a first message there, and saves the address if it arrived. */
export async function connectSlackAction(input: string): Promise<ActionResult> {
  const { actor, ip, userId } = await owner();
  const url = String(input ?? "").trim();
  if (!isSlackUrl(url)) return fail("slackUrlInvalid", "url");
  if (!allowAttempt(`chat:${userId}`, 10)) return fail("tooManyAttempts");
  try {
    const { content, open } = await chatHello();
    await connectSlack(url, content, open);
  } catch (error) {
    return refused(error, "url");
  }
  await audit({ actor, ip, action: "chat.connect", details: { service: "slack" } });
  refreshAll();
  return done();
}

export async function findTelegramChatsAction(input: string): Promise<ActionResult<{ bot: string; chats: TelegramChat[] }>> {
  const { userId } = await owner();
  const token = String(input ?? "").trim();
  if (!isTelegramToken(token)) return fail("telegramTokenInvalid", "token");
  if (!allowAttempt(`chat:${userId}`, 10)) return fail("tooManyAttempts");
  try {
    return done(await findTelegramChats(token));
  } catch (error) {
    return refused(error, "token");
  }
}

export async function connectTelegramAction(input: string, chatId: string): Promise<ActionResult> {
  const { actor, ip, userId } = await owner();
  const token = String(input ?? "").trim();
  if (!isTelegramToken(token) || !isTelegramChat(String(chatId))) return fail("telegramTokenInvalid", "token");
  if (!allowAttempt(`chat:${userId}`, 10)) return fail("tooManyAttempts");
  try {
    const { content, open } = await chatHello();
    await connectTelegram(token, String(chatId), content, open);
  } catch (error) {
    return refused(error, "token");
  }
  await audit({ actor, ip, action: "chat.connect", details: { service: "telegram" } });
  refreshAll();
  return done();
}

export async function testChatAction(chat: Chat): Promise<ActionResult> {
  const { actor, ip, userId } = await owner();
  if (!CHATS.includes(chat)) return fail("generic");
  if (!allowAttempt(`chat:${userId}`, 10)) return fail("tooManyAttempts");
  try {
    const { content, open } = await chatHello();
    await sendChat(chat, content, open);
  } catch (error) {
    return refused(error);
  }
  await audit({ actor, ip, action: "chat.test", details: { service: chat } });
  return done();
}

export async function disconnectChatAction(chat: Chat): Promise<ActionResult> {
  const { actor, ip } = await owner();
  if (!CHATS.includes(chat)) return fail("generic");
  await disconnectChat(chat);
  await audit({ actor, ip, action: "chat.disconnect", details: { service: chat } });
  refreshAll();
  return done();
}
