import assert from "node:assert/strict";
import { test } from "node:test";

process.env.DATABASE_URL = "mysql://nobody@127.0.0.1:1/none_test";
const load = () => import("../../lib/server/chat");

test("only Slack's own webhook addresses are accepted", async () => {
  const { isSlackUrl, isTelegramToken } = await load();
  assert.ok(isSlackUrl("https://hooks.slack.com/services/T0/B0/abc123"));
  for (const url of [
    "http://hooks.slack.com/services/T0/B0/abc",
    "https://hooks.slack.com.evil.example/services/T0/B0/abc",
    "https://hooks.slack.com@127.0.0.1/services/T0/B0/abc",
    "https://hooks.slack.com/services/T0/B0/abc/../../x",
    "https://127.0.0.1/services/T0/B0/abc",
  ]) assert.equal(isSlackUrl(url), false, url);
  assert.ok(isTelegramToken(`123456789:${"A".repeat(35)}`));
  assert.equal(isTelegramToken(`123456789:${"A".repeat(35)}/../x`), false);
});

test("names and errors can't format a message or mention anyone, and long ones fit", async () => {
  const { slackMessage, telegramText } = await load();
  const nasty = { subject: "<!channel> & <b>shop</b>", lines: ["<@U1>"], details: "``` <!here> " + "<&>".repeat(3000), link: "https://e.example/en?a=1&b=2" };
  const slack = slackMessage(nasty, "Open");
  assert.equal(slack.text, "&lt;!channel&gt; &amp; &lt;b&gt;shop&lt;/b&gt;");
  for (const block of slack.blocks) {
    const { type, text } = block.text as { type: string; text: string };
    assert.ok(text.length <= 3000);
    if (type === "mrkdwn") assert.doesNotMatch(text, /<[!@]/);
  }
  assert.equal((slack.blocks[2].text as { text: string }).text.split("```").length, 3, "one code block");
  const telegram = telegramText(nasty, "Open");
  assert.match(telegram, /^<b>&lt;!channel&gt; &amp; &lt;b&gt;shop/);
  // Telegram counts after its tags and entities are read.
  assert.ok(telegram.replace(/<[^>]*>/g, "").replace(/&\w+;/g, "x").length <= 4096);
});
