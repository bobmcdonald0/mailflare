import assert from "node:assert/strict";
import test from "node:test";
import { loadComponent } from "./helpers/dom-component.mjs";

const { StatusBadge } = await loadComponent("src/app/(admin)/domains/status-row.tsx");
const { createElement, act } = await import("react");
const { createRoot } = await import("react-dom/client");

for (const [ok, text] of [[true, "OK"], [false, "Not set up"]]) {
	test(`StatusBadge ok=${ok} shows a visible text label`, async (t) => {
		const container = document.createElement("div");
		document.body.appendChild(container);
		const root = createRoot(container);
		t.after(async () => { await act(async () => root.unmount()); container.remove(); });
		await act(async () => { root.render(createElement(StatusBadge, { ok })); });
		assert.equal(container.textContent.trim(), text);
	});
}
