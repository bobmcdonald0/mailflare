import assert from "node:assert/strict";
import test from "node:test";
import { loadComponent } from "./helpers/dom-component.mjs";

const { shouldShowLicenseIndicator } = await loadComponent("src/components/license-indicator-utils.ts", {
	"@/lib/auth/client": "export function authFetch() { return Promise.resolve(new Response('{}')); }",
});

test("a never-activated community licence shows no upgrade pill", () => {
	assert.equal(shouldShowLicenseIndicator({ state: "inactive", active: false }), false);
	assert.equal(shouldShowLicenseIndicator(null), false);
	assert.equal(shouldShowLicenseIndicator({ state: "active", active: true }), false);
});

test("a real licence problem still shows", () => {
	for (const state of ["invalid", "expired", "deactivated"]) {
		assert.equal(shouldShowLicenseIndicator({ state, active: false }), true, state);
	}
});
