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
const { postMailToDiscord, buildMailPost, plainBody, mailHeader } = await import(pathToFileURL(join(outDir, "m.mjs")).href);

const env = { DISCORD_BOT_TOKEN: "bot-token", DISCORD_MAIL_CHANNEL_ID: "1570472612323262634" };
const mail = {
	envelopeTo: "contact@lillylogiclabs.com", from: "asha@client.test", fromName: "Asha Rao", to: "contact@lillylogiclabs.com",
	subject: "Quote please", text: "Hi,\nWe need a website.\nThanks", html: null, attachments: [],
};
const bytes = (n) => new Uint8Array(n).buffer;

test("posts the whole email (headers and body) through the bot as multipart, with no mentions", async () => {
	const calls = [];
	const ok = await postMailToDiscord(env, mail, async (url, init) => { calls.push({ url, init }); return new Response("{}", { status: 200 }); });
	assert.equal(ok, true);
	assert.equal(calls[0].url, "https://discord.com/api/v10/channels/1570472612323262634/messages");
	assert.equal(calls[0].init.headers.authorization, "Bot bot-token");
	const payload = JSON.parse(calls[0].init.body.get("payload_json"));
	assert.deepEqual(payload.allowed_mentions, { parse: [] });
	assert.match(payload.content, /New email to contact@lillylogiclabs\.com/);
	assert.match(payload.content, /From: Asha Rao \(asha@client\.test\)/);
	assert.match(payload.content, /Subject: Quote please/);
	assert.match(payload.content, /We need a website\.\nThanks/);
	assert.deepEqual(payload.attachments, []);
});

test("a long body is cut in the message and sent whole as email.txt", () => {
	const long = "line\n".repeat(2000);
	const post = buildMailPost({ ...mail, text: long });
	assert.ok(post.content.length <= 2000);
	assert.match(post.content, /Full text in email\.txt/);
	assert.equal(post.files[0].name, "email.txt");
	assert.equal(post.files[0].data, long.trim());
});

test("attachments go along until 10 files or ~9 MB; the rest are named as not attached", () => {
	const post = buildMailPost({ ...mail, attachments: [
		{ filename: "brief.pdf", type: "application/pdf", content: bytes(1000) },
		{ filename: "huge.mov", type: "video/quicktime", content: bytes(20 * 1024 * 1024) },
		{ filename: "../evil name?.png", type: "image/png", content: bytes(10) },
	] });
	assert.deepEqual(post.files.map((f) => f.name), ["brief.pdf", ".._evil name_.png"]);
	assert.deepEqual(post.skipped, ["huge.mov"]);
	assert.match(post.content, /Not attached \(too large for Discord\): huge\.mov/);
});

test("an unstored mail carries its note", () => {
	assert.match(mailHeader({ ...mail, note: "Not stored in Mailflare: no mailbox or alias for x@y.z." }), /⚠️ Not stored in Mailflare/);
});

test("HTML-only mail becomes plain text; a code fence in the body cannot break out", () => {
	assert.equal(plainBody(null, "<style>p{}</style><p>Hello &amp; welcome</p><p>Bye<br>now</p>"), "Hello & welcome\nBye\nnow");
	const post = buildMailPost({ ...mail, text: "a ``` b" });
	assert.equal((post.content.match(/```/g) || []).length, 2);
});

test("header fields cannot add lines or render links", () => {
	const h = mailHeader({ ...mail, subject: "[click](https://evil.test)\nFrom: fake" });
	assert.equal(h.split("\n").filter((l) => l.startsWith("From:")).length, 1);
	assert.doesNotMatch(h, /(^|[^\\])\[click\]\(/);
});

test("off without token or channel, or with a bad channel id; never throws", async () => {
	const fail = async () => { throw new Error("must not fetch"); };
	assert.equal(await postMailToDiscord({}, mail, fail), false);
	assert.equal(await postMailToDiscord({ DISCORD_BOT_TOKEN: "t" }, mail, fail), false);
	assert.equal(await postMailToDiscord({ DISCORD_BOT_TOKEN: "t", DISCORD_MAIL_CHANNEL_ID: "../x" }, mail, fail), false);
	assert.equal(await postMailToDiscord(env, mail, async () => { throw new Error("down"); }), false);
	assert.equal(await postMailToDiscord(env, mail, async () => new Response("no", { status: 500 })), false);
});

test("addresses and brackets read naturally: no stray backslashes before ( or <", () => {
	const h = mailHeader({ ...mail, fromName: null, from: '"Enquiry" <quotes@lillylogiclabs.com>', subject: "Quote (urgent)" });
	assert.match(h, /From: "Enquiry" <quotes@lillylogiclabs\.com>/);
	assert.match(h, /Subject: Quote \(urgent\)$/m);
});

test("silent mail sends SUPPRESS_NOTIFICATIONS (flags 4096); normal mail sends no flags", async () => {
	const payloadOf = async (extra) => {
		const calls = [];
		await postMailToDiscord(env, { ...mail, ...extra }, async (url, init) => { calls.push(init); return new Response("{}", { status: 200 }); });
		return JSON.parse(calls[0].body.get("payload_json"));
	};
	assert.equal((await payloadOf({ silent: true })).flags, 4096);
	assert.equal("flags" in (await payloadOf({})), false);
	assert.equal("flags" in (await payloadOf({ silent: false })), false);
});
