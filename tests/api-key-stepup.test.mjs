import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { after } from "node:test";
import { installSqlite, loadFixture } from "./helpers/fixtures.mjs";
import { loadApp } from "./helpers/real-db.mjs";

const { migrations } = JSON.parse(readFileSync(new URL("../src/lib/migrations/bundle.json", import.meta.url), "utf8"));
const schema = "PRAGMA foreign_keys = OFF;\n" + migrations.flatMap((migration) => migration.statements).join(";\n");

const mocks = {
	"next/server": "export const NextResponse={json:(data,init)=>Response.json(data,init)};",
	"@/db": "export function getDb(){return globalThis.apiKeyStepUp.db}",
	"@/lib/cloudflare": "export function getEnv(){return {}}",
	"@/lib/auth/cookies": "export async function requireUser(){return globalThis.apiKeyStepUp.user} export async function getCurrentUser(){return globalThis.apiKeyStepUp.user}",
	"@/lib/auth/session": "export function getSessionTokenFromRequestHeaders(){return 'session-1'} export async function hashSessionToken(token){return 'hash-'+token}",
	"@/lib/mailboxes/access": "export async function getMailboxAccessLevel(){return {canRead:true}}",
	"@/lib/auth/origin": "export function hasValidSessionMutationOrigin(){return true}",
};
const keysRoute = await loadFixture({ name: "api-key-stepup-keys", entryPoint: "src/app/api/api-keys/route.ts", mocks });
const mcpRoute = await loadFixture({ name: "api-key-stepup-mcp", entryPoint: "src/app/api/agent/mcp-keys/route.ts", mocks });
const grants = await loadFixture({ name: "api-key-stepup-grants", entryPoint: "src/lib/auth/webauthn/grants.ts", mocks });
const { POST: createKey } = await keysRoute.import();
const { POST: createMcpKey } = await mcpRoute.import();
const { createStepUpGrant } = await grants.import();
let sqlite;
after(() => {
	sqlite?.close();
	delete globalThis.apiKeyStepUp;
	for (const fixture of [keysRoute, mcpRoute, grants]) fixture.dispose();
});

function setup() {
	sqlite?.close();
	sqlite = installSqlite("apiKeyStepUp", { schema, extra: { user: { id: "u1", role: "user", securityVersion: 0 } } });
	sqlite.exec(`INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES ('u1', 'u1@one.test', 'U', 'x', 'user', 1)`);
}
const grant = (action = "app_password.create") => createStepUpGrant({}, { userId: "u1", sessionToken: "session-1", action, expectedActorSecurityVersion: 0 });
const send = (handler, url, body) => handler(new Request(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
const keyCount = () => sqlite.prepare("SELECT count(*) AS n FROM api_keys").get().n;
const standard = (extra = {}) => send(createKey, "https://mail.test/api/api-keys", { name: "k", scopes: ["read"], mailboxIds: ["m1"], ...extra });
const mcp = (extra = {}) => send(createMcpKey, "https://mail.test/api/agent/mcp-keys", { name: "k", scopes: ["mcp:read"], mailboxIds: ["m1"], ...extra });

test("a key with mail scopes needs a step-up grant", async () => {
	setup();
	assert.equal((await standard()).status, 400);
	assert.equal((await standard({ stepUpToken: "sup-not-a-real-grant" })).status, 401);
	assert.equal((await standard({ scopes: ["send"], stepUpToken: await grant("passkey.add") })).status, 401);
	assert.equal(keyCount(), 0);
	assert.equal((await standard({ stepUpToken: await grant() })).status, 200);
	assert.equal(keyCount(), 1);
});

test("a calendar-only key does not need one", async () => {
	setup();
	assert.equal((await standard({ scopes: ["calendar:read"], mailboxIds: [] })).status, 200);
});

test("an MCP key with mail scopes needs a step-up grant", async () => {
	setup();
	assert.equal((await mcp()).status, 400);
	assert.equal((await mcp({ stepUpToken: "sup-not-a-real-grant" })).status, 401);
	assert.equal(keyCount(), 0);
	assert.equal((await mcp({ stepUpToken: await grant() })).status, 200);
	assert.equal(keyCount(), 1);
});

const { app, newDatabase } = await loadApp("api-key-stepup-session", `
	export { deleteUserSessions } from "./src/lib/auth/session.ts";
	export { generateApiKey } from "./src/lib/api-keys.ts";
`);

test("signing the user out everywhere revokes their API and MCP keys", async (t) => {
	const { env, sqlite: db } = await newDatabase(t, `
		INSERT INTO users (id, email, password_hash, name, role, created_at) VALUES ('u1', 'a@x.test', 'x', 'A', 'user', 1), ('u2', 'b@x.test', 'x', 'B', 'user', 1);
	`);
	for (const [id, userId, kind, scopes] of [["k-read", "u1", "legacy", '["read","send"]'], ["k-mcp", "u1", "mcp", '["mcp:read"]'], ["k-other", "u2", "legacy", '["read"]']]) {
		const key = await app.generateApiKey();
		db.prepare("INSERT INTO api_keys (id, kind, user_id, name, prefix, key_hash, key_sha256, scopes, mailbox_scope_enabled, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 1)").run(id, kind, userId, id, key.prefix, key.hash, key.sha256, scopes);
	}
	await app.deleteUserSessions(env, "u1");
	assert.deepEqual(db.prepare("SELECT id FROM api_keys").all().map((row) => row.id), ["k-other"]);
});
