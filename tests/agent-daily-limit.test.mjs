import assert from "node:assert/strict";
import test from "node:test";
import { loadApp, sharedMailboxSeed } from "./helpers/real-db.mjs";

// The daily auto-draft limit caps paid model calls: a job that keeps failing after the model ran
// (for example because the reply cannot be built) must count against it, not only completed jobs.
const mocks = {
	"@/lib/cloudflare": "export function getEnv(){return globalThis.limitEnv}",
	ai: "export async function generateText(){globalThis.modelCalls++;return {text:'A clean reply.'}}",
	"../model": "export async function getAgentModel(){return {model:{}}}",
	"../provider": "export async function getAgentEnabled(){return true}",
	"../tools": "export async function runEmailTool(){throw new Error('Reply target is the mailbox itself')}",
	"@/lib/ai/usage": "export async function recordAiUsage(){}",
};
const { app, newDatabase } = await loadApp("agent-daily-limit", `
	export { processAgentDraftJob } from "./src/lib/agent/jobs/utils.ts";
`, { mocks });

const now = Math.floor(Date.now() / 1000);
const seed = `${sharedMailboxSeed("send_on_behalf")}
	INSERT INTO messages (id, user_id, mailbox_id, direction, from_addr, to_addr, subject, text_body, status, created_at) VALUES
		${[1, 2, 3, 4].map((n) => `('in-${n}', 'admin', 'mb-team', 'inbound', 'x${n}@example.net', 'team@example.com', 'Hi', 'question ${n}', 'received', ${now})`).join(",\n\t\t")};
	INSERT INTO mailbox_agent_settings (mailbox_id, enabled, auto_draft_enabled, reviewer_user_id, instructions, daily_limit, updated_at) VALUES ('mb-team', 1, 1, 'delegate', '', 1, 1);
	INSERT INTO agent_jobs (id, mailbox_id, source_message_id, reviewer_user_id, status, next_attempt_at, created_at) VALUES
		${[1, 2, 3, 4].map((n) => `('job-${n}', 'mb-team', 'in-${n}', 'delegate', 'pending', 1, ${now})`).join(",\n\t\t")};
`;

test("jobs that fail after the model ran still count against the daily limit", async (t) => {
	const { env, sqlite } = await newDatabase(t, seed);
	globalThis.limitEnv = env;
	globalThis.modelCalls = 0;
	for (let round = 0; round < 3; round++) {
		sqlite.exec("UPDATE agent_jobs SET next_attempt_at = 1 WHERE status = 'pending'");
		for (const n of [1, 2, 3, 4]) await app.processAgentDraftJob(env, `job-${n}`);
	}
	assert.equal(globalThis.modelCalls, 1, "dailyLimit=1 allows one model call");
	const statuses = sqlite.prepare("SELECT status FROM agent_jobs ORDER BY id").all().map((row) => row.status);
	assert.deepEqual(statuses, ["skipped", "skipped", "skipped", "skipped"], "the failed job is not retried past the limit either");
});

test("a skipped job keeps its paid attempts counted, so later jobs cannot reopen the limit", async (t) => {
	const { env, sqlite } = await newDatabase(t, seed);
	globalThis.limitEnv = env;
	globalThis.modelCalls = 0;
	await app.processAgentDraftJob(env, "job-1"); // model call, then the draft step fails
	await app.processAgentDraftJob(env, "job-2"); // over the limit: skipped
	sqlite.exec("UPDATE agent_jobs SET next_attempt_at = 1 WHERE status = 'pending'");
	await app.processAgentDraftJob(env, "job-1"); // retry: over the limit, skipped
	await app.processAgentDraftJob(env, "job-3"); // arrives later
	await app.processAgentDraftJob(env, "job-4");
	assert.equal(globalThis.modelCalls, 1, "dailyLimit=1 allows one model call in total");
});
