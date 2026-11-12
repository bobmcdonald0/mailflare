import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = mkdtempSync(join(tmpdir(), "mailflare-discord-notify-test-"));
after(() => rmSync(outDir, { recursive: true, force: true }));
await build({
	stdin: { contents: `export * from "./src/lib/email/discord-notify";`, resolveDir: root, loader: "ts" },
	bundle: true, platform: "node", format: "esm", outfile: join(outDir, "m.mjs"), logLevel: "silent",
});
const { notifyDiscordNewMail, formatNewMailAlert } = await import(pathToFileURL(join(outDir, "m.mjs")).href);

const env = { DISCORD_BOT_TOKEN: "bot-token", DISCORD_MAIL_CHANNEL_ID: "1570472612323262634" };
const mail = { to: "contact@lillylogiclabs.com", from: "asha@client.test", fromName: "Asha Rao", subject: "Quote please" };

test("posts sender and subject through the bot, with no mentions", async () => {
	const calls = [];
	const ok = await notifyDiscordNewMail(env, mail, async (url, init) => { calls.push({ url, init }); return new Response("{}", { status: 200 }); });
	assert.equal(ok, true);
	assert.equal(calls.length, 1);
	assert.equal(calls[0].url, "https://discord.com/api/v10/channels/1570472612323262634/messages");
	assert.equal(calls[0].init.headers.authorization, "Bot bot-token");
	const body = JSON.parse(calls[0].init.body);
	assert.deepEqual(body.allowed_mentions, { parse: [] });
	assert.match(body.content, /New email to contact@lillylogiclabs\.com/);
	assert.match(body.content, /From: Asha Rao \(asha@client\.test\)/);
	assert.match(body.content, /Subject: Quote please/);
});

test("off without token or channel, or with a bad channel id", async () => {
	const fail = async () => { throw new Error("must not fetch"); };
	assert.equal(await notifyDiscordNewMail({}, mail, fail), false);
	assert.equal(await notifyDiscordNewMail({ DISCORD_BOT_TOKEN: "t" }, mail, fail), false);
	assert.equal(await notifyDiscordNewMail({ DISCORD_BOT_TOKEN: "t", DISCORD_MAIL_CHANNEL_ID: "../x" }, mail, fail), false);
});

test("never throws: network error or Discord error returns false", async () => {
	assert.equal(await notifyDiscordNewMail(env, mail, async () => { throw new Error("down"); }), false);
	assert.equal(await notifyDiscordNewMail(env, mail, async () => new Response("no", { status: 500 })), false);
});

test("untrusted mail text cannot ping, link or break lines", () => {
	const text = formatNewMailAlert({ to: "a@b.c", from: "x@y.z", fromName: "@everyone", subject: "[click](https://evil.test)\n<@123> **hi**" });
	assert.equal(text.split("\n").length, 3);
	// @everyone stays as text: allowed_mentions { parse: [] } stops every ping.
	assert.doesNotMatch(text, /(^|[^\\])\[click\]\(/);
	assert.doesNotMatch(text, /(^|[^\\])<@123>/);
	assert.match(formatNewMailAlert({ to: "a", from: "b", subject: "" }), /Subject: \(no subject\)/);
	assert.ok(formatNewMailAlert({ to: "a", from: "b", subject: "x".repeat(5000) }).length < 700);
});
