import assert from "node:assert/strict";
import test from "node:test";
import { loadApp, sharedMailboxSeed } from "./helpers/real-db.mjs";

// A delegate of a shared mailbox only sees address-book entries that appear on the mailbox's mail (GET), so
// writes are limited to the same entries: they cannot rename, create or delete the owner's other contacts.
const mocks = {
	"@/lib/cloudflare": "export function getEnv(){return globalThis.contactsEnv}",
	"@/lib/auth/cookies": "export async function requireUser(){return globalThis.contactsUser}",
	"@/lib/contacts/gravatar": "export async function importGravatarAvatar(){return null}",
};
const { app, newDatabase } = await loadApp("contacts-delegate-writes", `
	export * as contacts from "./src/app/api/contacts/route.ts";
	export * as block from "./src/app/api/contacts/block/route.ts";
	export * as avatar from "./src/app/api/contacts/avatar/route.ts";
`, { mocks });

const seed = `${sharedMailboxSeed("full_access")}
	INSERT INTO messages (id, user_id, mailbox_id, direction, from_addr, to_addr, subject, text_body, status, created_at) VALUES
		('m1', 'admin', 'mb-team', 'inbound', 'seen@example.net', 'team@example.com', 'Hi', 'b', 'received', 1);
	INSERT INTO contacts (id, user_id, email, display_name, source, created_at) VALUES
		('c-seen', 'admin', 'seen@example.net', 'Seen', 'manual', 1),
		('c-private', 'admin', 'private@example.net', 'Private', 'manual', 1);
`;
const user = (id) => ({ id, email: `${id}@example.com`, role: "user" });
const json = (method, body) => new Request("http://localhost/api/contacts", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mailboxId: "mb-team", ...body }) });
const del = (address) => new Request(`http://localhost/api/contacts?mailboxId=mb-team&address=${encodeURIComponent(address)}`, { method: "DELETE" });

async function setup(t, who) {
	const fixture = await newDatabase(t, seed);
	globalThis.contactsEnv = fixture.env;
	globalThis.contactsUser = user(who);
	return fixture.sqlite;
}

test("a delegate cannot delete, rename or create contacts outside the mailbox's mail", async (t) => {
	const sqlite = await setup(t, "delegate");
	assert.equal((await app.contacts.DELETE(del("private@example.net"))).status, 404);
	assert.equal((await app.contacts.PATCH(json("PATCH", { address: "private@example.net", displayName: "Renamed" }))).status, 404);
	assert.equal((await app.contacts.POST(json("POST", { address: "new@example.net", displayName: "New" }))).status, 404);
	const names = sqlite.prepare("SELECT email, display_name FROM contacts ORDER BY email").all();
	assert.deepEqual(names.map((row) => [row.email, row.display_name]), [["private@example.net", "Private"], ["seen@example.net", "Seen"]]);
});

test("a delegate can still manage a contact that appears on the mailbox's mail, and the owner everything", async (t) => {
	const sqlite = await setup(t, "delegate");
	assert.equal((await app.contacts.PATCH(json("PATCH", { address: "seen@example.net", displayName: "Renamed" }))).status, 200);
	assert.equal(sqlite.prepare("SELECT display_name FROM contacts WHERE id = 'c-seen'").get().display_name, "Renamed");
	assert.equal((await app.contacts.DELETE(del("seen@example.net"))).status, 200);
	globalThis.contactsUser = user("admin");
	assert.equal((await app.contacts.DELETE(del("private@example.net"))).status, 200);
	assert.equal(sqlite.prepare("SELECT count(*) AS n FROM contacts").get().n, 0);
});

test("a delegate cannot block or change the avatar of a contact outside the mailbox's mail", async (t) => {
	const sqlite = await setup(t, "delegate");
	const block = (address, scope) => new Request("http://localhost/api/contacts/block", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mailboxId: "mb-team", address, scope }) });
	assert.equal((await app.block.POST(block("private@example.net"))).status, 404);
	assert.equal((await app.block.POST(block("private@example.net", "domain"))).status, 404);
	const form = new FormData();
	form.set("mailboxId", "mb-team");
	form.set("address", "new@example.net");
	form.set("file", new File(["x"], "a.webp", { type: "image/webp" }));
	form.set("preview", new File(["x"], "p.webp", { type: "image/webp" }));
	assert.equal((await app.avatar.POST(new Request("http://localhost/api/contacts/avatar", { method: "POST", body: form }))).status, 404);
	assert.equal((await app.avatar.DELETE(new Request("http://localhost/api/contacts/avatar?mailboxId=mb-team&address=private%40example.net", { method: "DELETE" }))).status, 404);
	assert.equal(sqlite.prepare("SELECT count(*) AS n FROM contacts WHERE blocked = 1").get().n, 0);
	assert.equal(sqlite.prepare("SELECT count(*) AS n FROM contacts").get().n, 2, "no contact was created");
	globalThis.contactsUser = user("admin");
	assert.equal((await app.block.POST(block("private@example.net"))).status, 200, "the owner can still block");
});
