import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { loadComponent } from "./helpers/dom-component.mjs";

const { getFocusableElements, getTrapTarget, getBackgroundSiblings, useFocusTrap } = await loadComponent("src/hooks/use-focus-trap.ts");
const { createElement, act, useRef } = await import("react");
const { createRoot } = await import("react-dom/client");

function fixture() {
	document.body.innerHTML = `
		<header id="bg1"><button id="bgbtn">bg</button></header>
		<div id="app"><main id="bg2"><a id="link" href="#x">x</a></main>
			<aside id="dialog"><button id="a">a</button><button id="dis" disabled>d</button><input id="b" /><a id="c" href="#y">c</a><button id="skip" tabindex="-1">s</button></aside>
		</div>`;
	return document.getElementById("dialog");
}

test("getFocusableElements skips disabled and tabindex -1", () => {
	const dialog = fixture();
	assert.deepEqual(getFocusableElements(dialog).map((el) => el.id), ["a", "b", "c"]);
});

test("getTrapTarget wraps Tab at the end and Shift+Tab at the start, else null", () => {
	const dialog = fixture();
	const items = getFocusableElements(dialog);
	const [a, b, c] = items;
	assert.equal(getTrapTarget(items, c, false, dialog), a);
	assert.equal(getTrapTarget(items, a, true, dialog), c);
	assert.equal(getTrapTarget(items, b, false, dialog), null);
	assert.equal(getTrapTarget(items, document.getElementById("bgbtn"), false, dialog), a, "focus outside the dialog is pulled in");
	assert.equal(getTrapTarget(items, dialog, true, dialog), c, "focus on the dialog itself wraps backwards");
	assert.equal(getTrapTarget([], dialog, false, dialog), dialog);
});

test("getBackgroundSiblings returns every sibling along the ancestor path, not the dialog's own path", () => {
	const dialog = fixture();
	const ids = getBackgroundSiblings(dialog).map((el) => el.id).filter(Boolean).sort();
	assert.deepEqual(ids, ["bg1", "bg2"]);
});

test("useFocusTrap inerts the background, wraps Tab, and restores focus on close", async (t) => {
	fixture();
	const opener = document.getElementById("bgbtn");
	opener.focus();
	const host = document.createElement("div");
	document.getElementById("app").appendChild(host);
	function Harness({ active }) {
		const ref = useRef(null);
		useFocusTrap(ref, active);
		return createElement("div", { ref, id: "trap" }, createElement("button", { id: "first" }, "1"), createElement("button", { id: "last" }, "2"));
	}
	const root = createRoot(host);
	t.after(async () => { await act(async () => root.unmount()); });
	await act(async () => { root.render(createElement(Harness, { active: true })); });
	assert.ok(document.getElementById("bg1").inert, "background is inert");
	assert.ok(document.getElementById("bg2").inert);
	assert.equal(document.activeElement.id, "first", "focus moves into the trap");
	document.getElementById("last").focus();
	const event = new window.KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
	document.dispatchEvent(event);
	assert.equal(event.defaultPrevented, true);
	assert.equal(document.activeElement.id, "first", "Tab wraps");
	await act(async () => { root.render(createElement(Harness, { active: false })); });
	assert.ok(!document.getElementById("bg1").inert, "inert removed");
	assert.equal(document.activeElement.id, "bgbtn", "focus returns to the opener");
});

test("getBackgroundSiblings leaves aria-hidden scrims alone so tapping them still closes the drawer", () => {
	document.body.innerHTML = `<div id="app"><div id="scrim" aria-hidden="true"></div><aside id="dialog"><button>a</button></aside><main id="bg"></main></div>`;
	const ids = getBackgroundSiblings(document.getElementById("dialog")).map((el) => el.id);
	assert.deepEqual(ids, ["bg"]);
});

test("getFocusableElements skips elements that take no space when the container has layout", () => {
	document.body.innerHTML = `<aside id="dialog"><button id="gone">x</button><button id="shown">y</button></aside>`;
	const dialog = document.getElementById("dialog");
	const rects = (visible) => () => (visible ? [{ width: 10, height: 10 }] : []);
	dialog.getClientRects = rects(true);
	document.getElementById("gone").getClientRects = rects(false);
	document.getElementById("shown").getClientRects = rects(true);
	assert.deepEqual(getFocusableElements(dialog).map((el) => el.id), ["shown"]);
});

test("Tab inside a nested aria-modal dialog is left to that dialog", async (t) => {
	document.body.innerHTML = `<div id="app"></div>`;
	const host = document.getElementById("app");
	function Harness() {
		const ref = useRef(null);
		useFocusTrap(ref, true);
		return createElement("div", null, createElement("div", { ref }, createElement("button", { id: "in" }, "1")), createElement("div", { role: "dialog", "aria-modal": "true", id: "other" }, createElement("button", { id: "ob" }, "2")));
	}
	const root = createRoot(host);
	t.after(async () => { await act(async () => root.unmount()); });
	await act(async () => { root.render(createElement(Harness)); });
	document.getElementById("other").inert = false;
	document.getElementById("ob").focus();
	const event = new window.KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
	document.dispatchEvent(event);
	assert.equal(event.defaultPrevented, false);
});
