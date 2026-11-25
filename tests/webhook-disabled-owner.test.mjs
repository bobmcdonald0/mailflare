import assert from "node:assert/strict";
import test from "node:test";
import { loadApp, sharedMailboxSeed } from "./helpers/real-db.mjs";

// Webhooks send mail details out of the instance, so a disabled or deleted owner's hooks must stay quiet.
const { app, newDatabase } = await loadApp("webhook-disabled-owner", `
	export { dispatchWebhooks, runDelivery } from "./src/lib/email/webhooks.ts";
`);

const seed = `${sharedMailboxSeed("read_only")}
	INSERT INTO webhooks (id, user_id, url, secret, events, enabled, created_at) VALUES ('hook-1', 'delegate', 'https://127.0.0.1/hook', 's', '["message.inbound"]', 1, 1);
`;
const deliveries = (sqlite) => sqlite.prepare("SELECT count(*) AS n FROM webhook_deliveries").get().n;

test("webhooks of a disabled or deleted owner are not dispatched", async (t) => {
	const { env, sqlite } = await newDatabase(t, seed);
	await app.dispatchWebhooks(env, "delegate", "message.inbound", { messageId: "m1" });
	assert.equal(deliveries(sqlite), 1, "an active owner's webhook is dispatched");
	sqlite.exec("UPDATE users SET disabled = 1 WHERE id = 'delegate'");
	await app.dispatchWebhooks(env, "delegate", "message.inbound", { messageId: "m2" });
	assert.equal(deliveries(sqlite), 1, "disabled");
	sqlite.exec("UPDATE users SET disabled = 0, deleted_at = 1 WHERE id = 'delegate'");
	await app.dispatchWebhooks(env, "delegate", "message.inbound", { messageId: "m3" });
	assert.equal(deliveries(sqlite), 1, "deleted");
	const [{ id }] = sqlite.prepare("SELECT id FROM webhook_deliveries").all();
	const retry = await app.runDelivery(env, id, { scheduled: true });
	assert.equal(retry.status, "failed", "a queued retry for a deleted owner is dropped");
});
