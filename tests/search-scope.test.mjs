import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loadComponent } from "./helpers/dom-component.mjs";

const { getMessageQueryParams } = await loadComponent("src/hooks/utils.ts", {
	"@/lib/auth/client": `export const AUTH_SESSION_CHANGED_EVENT = "x"; export function authFetch() { return Promise.resolve(new Response("{}")); } export function getClientSessionToken() { return null; } export function setClientSessionToken() {} export function clearClientSessionToken() {} export function getAuthHeaders(h) { return new Headers(h); }`,
});

test("a search from any normal folder queries all mail, not just that folder", () => {
	for (const folder of ["inbox", "sent", "starred", "snoozed", "archived", "promotions"]) {
		const params = getMessageQueryParams(folder, "mb1", { query: "invoice" });
		assert.equal(params.get("q"), "invoice", folder);
		assert.equal(params.get("scope"), "all", folder);
		for (const key of ["status", "direction", "starred", "snoozed", "scheduled", "category"]) {
			assert.equal(params.get(key), null, `${folder}: ${key} must not narrow the search`);
		}
		assert.equal(params.get("mailboxId"), "mb1");
	}
});

test("a custom folder search is also not narrowed to that folder", () => {
	const params = getMessageQueryParams("inbox", "mb1", { query: "invoice" }, "folder-1");
	assert.equal(params.get("scope"), "all");
	assert.equal(params.get("folderId"), null);
});

test("searching inside Trash or Spam stays there", () => {
	for (const folder of ["trash", "spam"]) {
		const params = getMessageQueryParams(folder, null, { query: "invoice" });
		assert.equal(params.get("status"), folder);
		assert.equal(params.get("scope"), null);
	}
});

test("without a search the folder scope is unchanged", () => {
	const params = getMessageQueryParams("inbox", null, { limit: 25 });
	assert.equal(params.get("status"), "received");
	assert.equal(params.get("scope"), null);
	// An unread-only toggle is not a search.
	assert.equal(getMessageQueryParams("inbox", null, { query: "is:unread" }).get("scope"), null);
});

test("the messages route leaves trash and spam out of an all-mail search", () => {
	const route = readFileSync(new URL("../src/app/api/messages/route.ts", import.meta.url), "utf8");
	assert.match(route, /scope"\) === "all"/);
	assert.match(route, /notInArray\(messages\.status, \["trash", "spam"\]\)/);
});

test("searching drafts or scheduled keeps their scope, so rows keep matching links and actions", () => {
	for (const folder of ["drafts", "scheduled"]) {
		const params = getMessageQueryParams(folder, "mb1", { query: "invoice" });
		assert.equal(params.get("scope"), null, folder);
		assert.equal(params.get("direction"), "outbound", folder);
	}
});
