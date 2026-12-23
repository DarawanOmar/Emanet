import http from "node:http";
import type { AddressInfo } from "node:net";

/** Stands in for Slack's webhooks and Telegram's bot API (CHAT_TEST_URL). */
export async function startFakeChat() {
  const state = {
    slack: [] as Array<{ text: string; blocks: Array<{ type: string; text: { type: string; text: string } }> }>,
    telegram: [] as Array<{ chat_id: string; text: string }>,
    updates: [] as unknown[],
    /** Set to answer Telegram messages with this error. */
    refuse: "",
  };
  const server = http.createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    const body = JSON.parse(text);
    if (req.url!.startsWith("/services/")) {
      if (req.url!.endsWith("/gone")) return void res.writeHead(404).end("no_service");
      state.slack.push(body);
      return void res.end("ok");
    }
    const reply = (status: number, value: unknown) => res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(value));
    if (state.refuse && req.url!.endsWith("/sendMessage")) return void reply(403, { ok: false, description: state.refuse });
    if (req.url!.endsWith("/getMe")) return void reply(200, { ok: true, result: { username: "my_bot" } });
    if (req.url!.endsWith("/getUpdates")) return void reply(200, { ok: true, result: state.updates });
    state.telegram.push(body);
    reply(200, { ok: true, result: { chat: { id: Number(body.chat_id), first_name: "Owner" } } });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return Object.assign(state, {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => {
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  });
}
