import assert from "node:assert/strict";
import test from "node:test";
import { loadApp, sharedMailboxSeed } from "./helpers/real-db.mjs";

// An offboarded (disabled or deleted) account must stop forwarding its mail to the address it set.
const mocks = {
	"@/lib/licenses/service": "export async function getLicenseEntitlements(){return {canForwardEmail:true}}",
};
const { app, newDatabase } = await loadApp("account-forwarding-disabled", `
	export { getAccountForwardingDestination } from "./src/lib/email/account-forwarding.ts";
`, { mocks });

test("an active account forwards; a disabled or deleted one does not", async (t) => {
	const { env, sqlite } = await newDatabase(t, `${sharedMailboxSeed("read_only")}
		UPDATE users SET forwarding_email = 'outside@example.net' WHERE id = 'delegate';`);
	assert.equal(await app.getAccountForwardingDestination(env, "delegate@example.com"), "outside@example.net");
	sqlite.exec("UPDATE users SET disabled = 1 WHERE id = 'delegate'");
	assert.equal(await app.getAccountForwardingDestination(env, "delegate@example.com"), null, "disabled");
	sqlite.exec("UPDATE users SET disabled = 0, deleted_at = 1 WHERE id = 'delegate'");
	assert.equal(await app.getAccountForwardingDestination(env, "delegate@example.com"), null, "deleted");
});
