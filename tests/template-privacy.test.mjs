import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { loadApp, sharedMailboxSeed } from "./helpers/real-db.mjs";

// Composer templates are stored as messages. They belong to their author alone, also in a shared mailbox.
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const mocks = {
	"@/lib/cloudflare": "export function getEnv(){return globalThis.templateEnv}",
	"@/lib/auth/cookies": "export async function getCurrentUser(){return globalThis.templateUser}",
	"@/lib/api/auth": "export async function requireSessionUser(){return {user:globalThis.templateUser,error:null}}",
	"@/lib/auth/origin": "export function hasValidSessionMutationOrigin(){return true}",
};
const { app, newDatabase } = await loadApp("template-privacy", `
	export * as templates from "./src/app/api/templates/route.ts";
	export * as list from "./src/app/api/messages/route.ts";
`, { mocks });
const staging = mkdtempSync(join(root, "node_modules", "template-privacy-migrations-"));
after(() => rmSync(staging, { recursive: true, force: true }));
const user = (id) => ({ id, email: `${id}@example.com`, role: "user", timeZone: "UTC" });

test("a template made in a shared mailbox is invisible to the other readers and to the list", async (t) => {
	const { env, sqlite } = await newDatabase(t, sharedMailboxSeed("read_only"));
	globalThis.templateEnv = env;
	globalThis.templateUser = user("author");
	const created = await app.templates.POST(new Request("http://localhost/api/templates", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mailboxId: "mb-team", from: "team@example.com", title: "Pricing", text: "secret terms" }) }));
	assert.equal(created.status, 201);
	assert.equal(sqlite.prepare("SELECT private_draft FROM messages WHERE status = 'template'").get().private_draft, 1);
	const listAs = async (id) => {
		globalThis.templateUser = user(id);
		const response = await app.list.GET(new Request("http://localhost/api/messages?mailboxId=mb-team&status=template"));
		assert.equal(response.status, 200);
		return (await response.json()).messages;
	};
	assert.deepEqual(await listAs("delegate"), []);
	assert.deepEqual(await listAs("admin"), []);
	assert.deepEqual(await listAs("author"), [], "templates are served by /api/templates, never by the message list");
	globalThis.templateUser = user("author");
	assert.equal((await (await app.templates.GET(new Request("http://localhost/api/templates"))).json()).templates.length, 1);
});

test("the migration hides templates that already exist", async (t) => {
	const source = join(root, "drizzle", "migrations");
	const tag = readdirSync(source).find((name) => name.endsWith("_template_privacy.sql"));
	assert.ok(tag, "migration present");
	mkdirSync(join(staging, "meta"));
	for (const name of readdirSync(source)) if (name.endsWith(".sql") && name !== tag) cpSync(join(source, name), join(staging, name));
	const journal = JSON.parse(readFileSync(join(source, "meta", "_journal.json"), "utf8"));
	journal.entries = journal.entries.filter((entry) => `${entry.tag}.sql` !== tag);
	writeFileSync(join(staging, "meta", "_journal.json"), JSON.stringify(journal));
	const database = new app.SqliteDatabase(":memory:");
	t.after(() => database.db.close());
	await app.applyMigrations(database, staging);
	database.db.exec(`${sharedMailboxSeed("read_only")}
		INSERT INTO messages (id, user_id, mailbox_id, direction, from_addr, to_addr, subject, text_body, status, private_draft, created_at) VALUES
			('tpl', 'author', 'mb-team', 'outbound', 'a@example.com', '', 'T', 'b', 'template', 0, 1),
			('sent', 'author', 'mb-team', 'outbound', 'a@example.com', 'x@example.net', 's', 'b', 'sent', 0, 2);
	`);
	const seqBefore = database.db.prepare("SELECT max(seq) AS seq FROM jmap_changes").get().seq;
	assert.deepEqual(await app.applyMigrations(database, source), [tag]);
	// JMAP clients that cached the templates are told to resync: the change floor passes every earlier state.
	const floor = database.db.prepare("SELECT seq FROM jmap_change_floor WHERE id = 1").get().seq;
	assert.equal(floor, database.db.prepare("SELECT max(seq) AS seq FROM jmap_changes").get().seq);
	assert.ok(floor > seqBefore);
	const rows = Object.fromEntries(database.db.prepare("SELECT id, private_draft FROM messages").all().map((row) => [row.id, row.private_draft]));
	assert.deepEqual(rows, { tpl: 1, sent: 0 });
});
