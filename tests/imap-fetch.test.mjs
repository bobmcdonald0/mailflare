import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = mkdtempSync(join(tmpdir(), "mailflare-imap-fetch-test-"));
after(() => rmSync(outDir, { recursive: true, force: true }));

const mockSockets = join(outDir, "sockets.mjs");
writeFileSync(mockSockets, "export const connect = (...args) => globalThis.__imapConnect(...args);\n");

await build({
	stdin: {
		contents: `export { fetchImapMessages } from "./src/lib/import/imap.ts";
export { parseFetchFlags } from "./src/lib/import/imap-utils.ts";`,
		resolveDir: root,
		sourcefile: "imap-fetch-test-entry.js",
	},
	outfile: join(outDir, "entry.mjs"),
	bundle: true,
	platform: "node",
	format: "esm",
	target: "node22",
	tsconfig: join(root, "tsconfig.json"),
	logLevel: "silent",
	plugins: [
		{
			name: "cloudflare-sockets",
			setup(pluginBuild) {
				pluginBuild.onLoad({ filter: /src[\\/]lib[\\/]import[\\/]imap\.ts$/ }, async (args) => {
					const source = await readFile(args.path, "utf8");
					return {
						contents: source.replace('"cloudflare:sockets"', JSON.stringify(pathToFileURL(mockSockets).href)),
						loader: "ts",
						resolveDir: dirname(args.path),
					};
				});
			},
		},
	],
});

const { fetchImapMessages, parseFetchFlags } = await import(pathToFileURL(join(outDir, "entry.mjs")).href);

const CHUNK = 16 * 1024;

function startServer(messages, { deferFetchOks = false } = {}) {
	const commands = [];
	globalThis.__imapConnect = () => {
		let controller;
		const readable = new ReadableStream({
			start(value) {
				controller = value;
			},
		});
		const send = (data) => {
			const bytes = typeof data === "string" ? Buffer.from(data) : data;
			for (let offset = 0; offset < bytes.length; offset += CHUNK) {
				controller.enqueue(new Uint8Array(bytes.subarray(offset, offset + CHUNK)));
			}
		};
		send("* OK ready\r\n");
		const writable = new WritableStream({
			write(chunk) {
				// Pipelined commands arrive in one write, so answer each line in order.
				const deferred = [];
				for (const line of Buffer.from(chunk).toString().split("\r\n").filter(Boolean)) {
					commands.push(line);
					const [tag, ...rest] = line.split(" ");
					const command = rest.join(" ");
					if (command.startsWith("UID SEARCH")) send(`* SEARCH ${Object.keys(messages).join(" ")}\r\n`);
					const sizes = command.match(/^UID FETCH ([\d,]+) \(RFC822\.SIZE\)/);
					if (sizes) {
						for (const uid of sizes[1].split(",")) send(`* ${uid} FETCH (UID ${uid} RFC822.SIZE ${messages[uid].body.length})\r\n`);
					}
					const fetch = command.match(/^UID FETCH (\d+) \(FLAGS/);
					if (fetch) {
						const { body, flags, flagsAfterBody } = messages[fetch[1]];
						const head = `* ${fetch[1]} FETCH (UID ${fetch[1]} `;
						send(
							flagsAfterBody
								? Buffer.concat([Buffer.from(`${head}BODY[] {${body.length}}\r\n`), body, Buffer.from(` FLAGS (${flags}))\r\n`)])
								: Buffer.concat([Buffer.from(`${head}FLAGS (${flags}) BODY[] {${body.length}}\r\n`), body, Buffer.from(")\r\n")]),
						);
					}
					if (deferFetchOks && fetch) deferred.push(`${tag} OK done\r\n`);
					else send(`${tag} OK done\r\n`);
				}
				// Dovecot-style: every pipelined FETCH's data first, then all the tagged completions.
				for (const ok of deferred) send(ok);
			},
		});
		return { readable, writable };
	};
	return commands;
}

const baseInput = { host: "imap.example.com", port: 993, secure: true, username: "u", password: "p", folder: "INBOX", limit: 100, offset: 0 };

function message(size, fill) {
	const body = Buffer.alloc(size, fill);
	for (let index = 76; index < size - 1; index += 78) {
		body[index] = 13;
		body[index + 1] = 10;
	}
	return body;
}

test("parseFetchFlags reads flags from either side of the literal", () => {
	assert.deepEqual(parseFetchFlags("* 1 FETCH (UID 1 FLAGS (\\Seen \\Flagged) BODY[] {10}"), ["\\SEEN", "\\FLAGGED"]);
	assert.deepEqual(parseFetchFlags(" FLAGS ())"), []);
	assert.equal(parseFetchFlags("* 1 FETCH (UID 1 BODY[] {10}"), null);
});

test("imports keep read and starred state without marking the source read", async () => {
	const commands = startServer({
		1: { body: message(200, 65), flags: "\\Seen \\Flagged" },
		2: { body: message(200, 66), flags: "" },
		3: { body: message(200, 67), flags: "\\Seen", flagsAfterBody: true },
	});
	const result = await fetchImapMessages(baseInput);
	assert.deepEqual(
		result.messages.map((item) => [item.filename, item.read, item.starred]),
		[
			["INBOX-1.eml", true, true],
			["INBOX-2.eml", false, false],
			["INBOX-3.eml", true, false],
		],
	);
	assert.ok(commands.some((line) => line.includes("EXAMINE")));
	assert.ok(!commands.some((line) => / SELECT /.test(line)));
	assert.ok(commands.filter((line) => line.includes("FLAGS BODY")).every((line) => line.includes("BODY.PEEK[]")));
	assert.equal(commands.filter((line) => line.includes("RFC822.SIZE")).length, 1);
});

test("large messages arrive intact and a batch stops at the byte budget", async () => {
	const mb = 1024 * 1024;
	const bodies = { 1: message(8 * mb, 65), 2: message(8 * mb, 66), 3: message(8 * mb, 67), 4: message(2 * mb, 68), 5: message(8 * mb, 69) };
	startServer(Object.fromEntries(Object.entries(bodies).map(([uid, body]) => [uid, { body, flags: "" }])));

	const first = await fetchImapMessages(baseInput);
	assert.deepEqual(first.messages.map((item) => item.filename), ["INBOX-2.eml", "INBOX-3.eml", "INBOX-4.eml", "INBOX-5.eml"]);
	assert.equal(first.nextOffset, 4);
	for (const item of first.messages) {
		const uid = item.filename.match(/-(\d+)\.eml$/)[1];
		assert.ok(Buffer.from(item.raw).equals(bodies[uid]), `message ${uid} changed in transit`);
	}

	const second = await fetchImapMessages({ ...baseInput, offset: first.nextOffset });
	assert.deepEqual(second.messages.map((item) => item.filename), ["INBOX-1.eml"]);
	assert.equal(second.nextOffset, null);
});

test("pipelined fetch replies are matched by UID when the server answers out of step", async () => {
	const bodies = { 1: message(300, 65), 2: message(300, 66), 3: message(300, 67) };
	startServer(Object.fromEntries(Object.entries(bodies).map(([uid, body]) => [uid, { body, flags: uid === "2" ? "\\Seen" : "" }])), { deferFetchOks: true });
	const result = await fetchImapMessages(baseInput);
	assert.deepEqual(result.messages.map((item) => [item.filename, item.read]), [["INBOX-1.eml", false], ["INBOX-2.eml", true], ["INBOX-3.eml", false]]);
	for (const item of result.messages) {
		const uid = item.filename.match(/-(\d+)\.eml$/)[1];
		assert.ok(Buffer.from(item.raw).equals(bodies[uid]), `message ${uid} was given another message's body`);
	}
	assert.equal(result.nextOffset, null);
});

// A scripted server for hostile behaviour: `reply(command)` returns the text to send for a command line, or null to stay silent.
function scriptedServer(reply) {
	globalThis.__imapConnect = () => {
		let controller;
		const readable = new ReadableStream({ start(value) { controller = value; globalThis.__imapController = value; } });
		const send = (text) => controller.enqueue(new Uint8Array(Buffer.from(text)));
		send("* OK ready\r\n");
		const writable = new WritableStream({
			write(chunk) {
				for (const line of Buffer.from(chunk).toString().split("\r\n").filter(Boolean)) {
					const [tag, ...rest] = line.split(" ");
					const text = reply(rest.join(" "), tag);
					if (text !== null) send(text);
				}
			},
		});
		return { readable, writable };
	};
}
const answer = (command, tag) => {
	if (command.startsWith("UID SEARCH")) return `* SEARCH 1\r\n${tag} OK done\r\n`;
	if (/RFC822\.SIZE/.test(command)) return `* 1 FETCH (UID 1 RFC822.SIZE 100)\r\n${tag} OK done\r\n`;
	return `${tag} OK done\r\n`;
};

test("a literal larger than the size the server declared is refused before it is read", async () => {
	scriptedServer((command, tag) => /BODY\.PEEK/.test(command) ? "* 1 FETCH (UID 1 FLAGS () BODY[] {999999999}\r\n" : answer(command, tag));
	await assert.rejects(fetchImapMessages(baseInput), /larger than/i);
});

test("a literal is capped by the batch budget even when the server declares more", async () => {
	scriptedServer((command, tag) => {
		if (/RFC822\.SIZE/.test(command)) return `* 1 FETCH (UID 1 RFC822.SIZE 999999999)\r\n${tag} OK done\r\n`;
		return /BODY\.PEEK/.test(command) ? "* 1 FETCH (UID 1 FLAGS () BODY[] {999999999}\r\n" : answer(command, tag);
	});
	await assert.rejects(fetchImapMessages(baseInput), /larger than/i);
});

test("a server that never finishes a line is cut off", { timeout: 10_000 }, async () => {
	scriptedServer((command) => command.startsWith("LOGIN") ? "x".repeat(17 * 1024 * 1024) : null);
	await assert.rejects(fetchImapMessages(baseInput), /too long/i);
});

test("a server that stops answering times out instead of holding the connection", async () => {
	scriptedServer((command, tag) => command.startsWith("UID SEARCH") ? null : answer(command, tag));
	const started = Date.now();
	await assert.rejects(fetchImapMessages({ ...baseInput, readTimeoutMs: 100 }), /timed out/i);
	assert.ok(Date.now() - started < 5000);
});

test("a message a little larger than the estimated size is still imported", async () => {
	// Exchange reports an estimated RFC822.SIZE; the real body can be bigger.
	const body = "Subject: hi\r\n\r\n" + "y".repeat(150);
	scriptedServer((command, tag) => /BODY\.PEEK/.test(command)
		? `* 1 FETCH (UID 1 FLAGS () BODY[] {${body.length}}\r\n${body})\r\n${tag} OK done\r\n`
		: answer(command, tag));
	const result = await fetchImapMessages(baseInput);
	assert.equal(result.messages.length, 1);
});

test("a server that sends a trickle of bytes is cut off by the overall time limit", { timeout: 10_000 }, async () => {
	let drip;
	scriptedServer((command) => {
		if (!command.startsWith("LOGIN")) return null;
		const controller = globalThis.__imapController;
		drip = setInterval(() => { try { controller.enqueue(new Uint8Array([120])); } catch { clearInterval(drip); } }, 20);
		return null;
	});
	const started = Date.now();
	try {
		await assert.rejects(fetchImapMessages({ ...baseInput, readTimeoutMs: 1000, totalTimeoutMs: 300 }), /timed out/i);
	} finally { clearInterval(drip); }
	assert.ok(Date.now() - started < 5000);
});
