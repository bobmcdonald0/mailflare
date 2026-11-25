import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { after } from "node:test";
import { installSqlite, loadFixture } from "./helpers/fixtures.mjs";
import { loadApp } from "./helpers/real-db.mjs";

const { migrations } = JSON.parse(readFileSync(new URL("../src/lib/migrations/bundle.json", import.meta.url), "utf8"));
const schema = "PRAGMA foreign_keys = OFF;\n" + migrations.flatMap((migration) => migration.statements).join(";\n");

const mocks = {
	"next/server": "export const NextResponse={json:(data,init)=>Response.json(data,init)};",
	"@/db": "export function getDb(){return globalThis.adminKeyStepUp.db}",
	"@/lib/cloudflare": "export function getEnv(){return {}}",
	"@/lib/api/auth": "export async function requireSessionUser(){const s=globalThis.adminKeyStepUp;return {user:s.user,error:null}}",
	"@/lib/auth/session": "export function getSessionTokenFromRequestHeaders(){return 'session-1'} export async function hashSessionToken(token){return 'hash-'+token} export async function deleteUserSessions(){}",
	"@/lib/auth/origin": "export function hasValidSessionMutationOrigin(){return true}",
};
const route = await loadFixture({ name: "admin-key-stepup-route", entryPoint: "src/app/api/admin/api-keys/route.ts", mocks });
const grants = await loadFixture({ name: "admin-key-stepup-grants", entryPoint: "src/lib/auth/webauthn/grants.ts", mocks });
const v1 = await loadFixture({
	name: "admin-key-stepup-v1",
	entryPoint: "src/app/api/v1/accounts/[id]/route.ts",
	mocks: {
		...mocks,
		"@/lib/api/admin-auth": "export async function authenticateAdminApiKey(){const s=globalThis.adminKeyStepUp;return {userId:s.user.id,user:s.user,scopes:['accounts']}} export async function canManageAdminAccounts(){return true}",
		"@/lib/licenses/service": "export async function getLicenseEntitlements(){return {canForwardEmail:true}}",
		"@/app/api/accounts/[id]/utils": "export class AccountSecurityChangedError extends Error{} export class PasskeyOnlyPasswordError extends Error{} export async function selectAccountById(){return globalThis.adminKeyStepUp.account} export async function updateAccountCredentials(){globalThis.adminKeyStepUp.changed=true}",
		"@/lib/mailboxes/audit": "export async function createAuditLog(){}",
	},
});
const { POST } = await route.import();
const { createStepUpGrant } = await grants.import();
const { PATCH } = await v1.import();
let sqlite;
after(() => {
	sqlite?.close();
	delete globalThis.adminKeyStepUp;
	for (const fixture of [route, grants, v1]) fixture.dispose();
});

const admin = { id: "a1", role: "admin", isPrimaryAdmin: true, securityVersion: 0 };
function setup(extra = {}) {
	sqlite?.close();
	sqlite = installSqlite("adminKeyStepUp", { schema, extra: { user: admin, ...extra } });
	sqlite.exec(`INSERT INTO users (id, email, name, password_hash, role, is_primary_admin, created_at) VALUES ('a1', 'a@one.test', 'A', 'x', 'admin', 1, 1)`);
}
const grant = (action = "admin.api_key_create") => createStepUpGrant({}, { userId: "a1", sessionToken: "session-1", action, expectedActorSecurityVersion: 0 });
const post = (body) => POST(new Request("https://mail.test/api/admin/api-keys", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "k", scopes: ["accounts"], ...body }) }));
const keyCount = () => sqlite.prepare("SELECT count(*) AS n FROM api_keys").get().n;

test("minting an admin key without a step-up grant is refused", async () => {
	setup();
	assert.equal((await post({})).status, 400);
	assert.equal((await post({ stepUpToken: "sup-not-a-real-grant" })).status, 401);
	assert.equal(keyCount(), 0);
});

test("a grant minted for another action cannot mint an admin key", async () => {
	setup();
	assert.equal((await post({ stepUpToken: await grant("app_password.create") })).status, 401);
	assert.equal(keyCount(), 0);
});

test("a valid grant mints an admin key once", async () => {
	setup();
	const token = await grant();
	const response = await post({ stepUpToken: token });
	assert.equal(response.status, 200);
	assert.ok((await response.json()).key);
	assert.equal(keyCount(), 1);
	assert.equal((await post({ stepUpToken: token })).status, 401);
	assert.equal(keyCount(), 1);
});

test("an admin key cannot set the password of its own owner", async () => {
	setup({ account: { id: "a1", createdByUserId: null, role: "admin", isPrimaryAdmin: true, forwardingEmail: null } });
	const response = await PATCH(new Request("https://mail.test/api/v1/accounts/a1", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "A", role: "admin", disabled: false, canManageMailboxes: true, password: "a-new-Password-123!" }) }), { params: Promise.resolve({ id: "a1" }) });
	assert.equal(response.status, 403);
	assert.notEqual(globalThis.adminKeyStepUp.changed, true);
});

const { app, newDatabase } = await loadApp("admin-key-stepup-session", `
	export { deleteUserSessions } from "./src/lib/auth/session.ts";
	export { generateApiKey } from "./src/lib/api-keys.ts";
`);

test("signing the user out everywhere also revokes their admin keys, not other users' keys", async (t) => {
	const { env, sqlite: db } = await newDatabase(t, `
		INSERT INTO users (id, email, password_hash, name, role, created_at) VALUES ('a1', 'a@x.test', 'x', 'A', 'admin', 1), ('a2', 'b@x.test', 'x', 'B', 'admin', 1);
	`);
	for (const [id, userId, scopes] of [["k-admin", "a1", '["accounts"]'], ["k-other", "a2", '["accounts"]']]) {
		const key = await app.generateApiKey();
		db.prepare("INSERT INTO api_keys (id, kind, user_id, name, prefix, key_hash, key_sha256, scopes, mailbox_scope_enabled, created_at) VALUES (?, 'legacy', ?, ?, ?, ?, ?, ?, 0, 1)").run(id, userId, id, key.prefix, key.hash, key.sha256, scopes);
	}
	await app.deleteUserSessions(env, "a1");
	assert.deepEqual(db.prepare("SELECT id FROM api_keys").all().map((row) => row.id), ["k-other"]);
});
