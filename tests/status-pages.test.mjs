import assert from "node:assert/strict";
import test from "node:test";
import { loadComponent } from "./helpers/dom-component.mjs";

const { StatusPage } = await loadComponent("src/components/status-page.tsx", {
	"next/link": `import React from "react"; export default function Link({ href, children, ...props }) { return React.createElement("a", { href, ...props }, children); }`,
});
const { createElement, act } = await import("react");
const { createRoot } = await import("react-dom/client");

async function render(element) {
	const container = document.createElement("div");
	document.body.appendChild(container);
	const root = createRoot(container);
	await act(async () => { root.render(element); });
	return { container, async cleanup() { await act(async () => root.unmount()); container.remove(); } };
}

test("StatusPage shows title, body and a Back to inbox link", async (t) => {
	const { container, cleanup } = await render(createElement(StatusPage, { title: "Message not found", body: "Gone." }));
	t.after(cleanup);
	assert.match(container.textContent, /Message not found/);
	assert.match(container.textContent, /Gone\./);
	const link = container.querySelector("a");
	assert.equal(link.getAttribute("href"), "/inbox");
	assert.match(link.textContent, /Back to inbox/);
});

test("StatusPage renders an action such as Try again", async (t) => {
	let clicks = 0;
	const action = createElement("button", { type: "button", onClick: () => { clicks += 1; } }, "Try again");
	const { container, cleanup } = await render(createElement(StatusPage, { title: "Oops", action }));
	t.after(cleanup);
	await act(async () => { container.querySelector("button").click(); });
	assert.equal(clicks, 1);
});
