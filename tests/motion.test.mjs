import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const directory = mkdtempSync(join(root, "node_modules", "mailflare-motion-test-"));
after(() => rmSync(directory, { recursive: true, force: true }));
await build({
	stdin: {
		contents: `export * from "./src/lib/motion/index.ts";`,
		resolveDir: root,
		sourcefile: "motion-test-entry.ts",
	},
	outfile: join(directory, "entry.mjs"),
	bundle: true,
	platform: "node",
	format: "esm",
	target: "node24",
	tsconfig: join(root, "tsconfig.json"),
	logLevel: "silent",
});
const m = await import(pathToFileURL(join(directory, "entry.mjs")).href);

test("resolveMotionMode: lilly (not rich) never animates richly", () => {
	assert.equal(m.resolveMotionMode({ rich: false, reduced: false }), "off");
	assert.equal(m.resolveMotionMode({ rich: false, reduced: true }), "off");
});

test("resolveMotionMode: rich + reduced motion is a short fade", () => {
	assert.equal(m.resolveMotionMode({ rich: true, reduced: true }), "fade");
	assert.equal(m.resolveMotionMode({ rich: true, reduced: false }), "full");
});

test("motionDurations: reduced fade is <= 120ms, no spring", () => {
	const fade = m.motionDurations("fade");
	assert.ok(fade.base <= 120 && fade.slow <= 120);
	assert.equal(fade.spring, false);
	assert.equal(m.motionDurations("full").spring, true);
	assert.equal(m.motionDurations("off").base, 0);
});

test("isRichMotion reads data-motion from a stubbed document", () => {
	const doc = (value) => ({ documentElement: { dataset: { motion: value } } });
	assert.equal(m.isRichMotion(doc("rich")), true);
	assert.equal(m.isRichMotion(doc(undefined)), false);
	assert.equal(m.isRichMotion(undefined), false);
});

test("prefersReducedMotion uses matchMedia and tolerates its absence", () => {
	assert.equal(m.prefersReducedMotion({ matchMedia: () => ({ matches: true }) }), true);
	assert.equal(m.prefersReducedMotion({ matchMedia: () => ({ matches: false }) }), false);
	assert.equal(m.prefersReducedMotion({}), false);
	assert.equal(m.prefersReducedMotion(undefined), false);
});

test("planListChange classifies kept, added and removed keys", () => {
	const plan = m.planListChange(["a", "b", "c"], ["x", "a", "c"]);
	assert.deepEqual(plan.added, ["x"]);
	assert.deepEqual(plan.removed, ["b"]);
	assert.deepEqual(plan.kept, ["a", "c"]);
	assert.equal(plan.animate, true);
});

test("planListChange refuses to animate first render, replaced lists and big churn", () => {
	assert.equal(m.planListChange([], ["a", "b"]).animate, false);
	assert.equal(m.planListChange(["a", "b"], ["c", "d"]).animate, false);
	assert.equal(m.planListChange(["a"], ["a"]).animate, false);
	const prev = Array.from({ length: 30 }, (_, i) => String(i));
	const next = prev.slice(20);
	assert.equal(m.planListChange(prev, next).animate, false, "bulk removal is not choreographed");
});

test("planListChange: pagination-style reorder of kept keys still animates moves", () => {
	const plan = m.planListChange(["a", "b"], ["b", "a"]);
	assert.equal(plan.animate, true);
});

test("computeFlipDeltas: invert = old minus new; zero and sub-pixel moves dropped", () => {
	const prev = new Map([["a", { top: 0, left: 0, width: 100, height: 50 }], ["b", { top: 50, left: 0, width: 100, height: 50 }], ["c", { top: 100, left: 0, width: 100, height: 50 }]]);
	const next = new Map([["a", { top: 0, left: 0, width: 100, height: 50 }], ["b", { top: 50.2, left: 0, width: 100, height: 50 }], ["c", { top: 50, left: 0, width: 100, height: 50 }]]);
	const deltas = m.computeFlipDeltas(["a", "b", "c"], prev, next);
	assert.deepEqual(deltas, [{ key: "c", dx: 0, dy: 50 }]);
});

test("computeFlipDeltas: row inserted at the top pushes the rest down (negative dy = from above)", () => {
	const prev = new Map([["a", { top: 0, left: 0, width: 100, height: 50 }]]);
	const next = new Map([["n", { top: 0, left: 0, width: 100, height: 50 }], ["a", { top: 50, left: 0, width: 100, height: 50 }]]);
	assert.deepEqual(m.computeFlipDeltas(["a"], prev, next), [{ key: "a", dx: 0, dy: -50 }]);
});

test("computeFlipDeltas ignores keys missing on either side", () => {
	assert.deepEqual(m.computeFlipDeltas(["a", "z"], new Map([["a", { top: 10, left: 0, width: 1, height: 1 }]]), new Map([["a", { top: 0, left: 0, width: 1, height: 1 }]])), [{ key: "a", dx: 0, dy: 10 }]);
});

test("widthChanged guards against resize being mistaken for a list change", () => {
	assert.equal(m.layoutWidthChanged(300, 300), false);
	assert.equal(m.layoutWidthChanged(300, 301.5), true);
	assert.equal(m.layoutWidthChanged(undefined, 300), true);
});

test("runViewTransition falls back to a plain update when unsupported", async () => {
	let calls = 0;
	const doc = {};
	const result = await m.runViewTransition(() => { calls++; }, { doc });
	assert.equal(calls, 1);
	assert.equal(result.animated, false);
});

test("runViewTransition falls back under reduced motion without starting a transition", async () => {
	let started = 0;
	let calls = 0;
	const doc = { documentElement: { dataset: { motion: "rich" }, classList: { add() {}, remove() {} } }, startViewTransition: () => { started++; } };
	const win = { matchMedia: () => ({ matches: true }) };
	const result = await m.runViewTransition(() => { calls++; }, { doc, win });
	assert.equal(started, 0);
	assert.equal(calls, 1);
	assert.equal(result.animated, false);
});

test("runViewTransition does nothing rich when the brand is not rich", async () => {
	let started = 0;
	const doc = { documentElement: { dataset: {}, classList: { add() {}, remove() {} } }, startViewTransition: () => { started++; } };
	await m.runViewTransition(() => {}, { doc, win: { matchMedia: () => ({ matches: false }) } });
	assert.equal(started, 0);
});

test("runViewTransition starts a transition, tags it and cleans up", async () => {
	const tags = new Set();
	let updated = 0;
	const doc = {
		documentElement: { dataset: { motion: "rich" }, classList: { add: (n) => tags.add(n), remove: (n) => tags.delete(n) } },
		startViewTransition(update) {
			const ready = Promise.resolve().then(update);
			return { ready, updateCallbackDone: ready, finished: ready.then(() => undefined), skipTransition() {} };
		},
	};
	const result = await m.runViewTransition(() => { updated++; assert.ok(tags.has("vt-morph")); }, { doc, win: { matchMedia: () => ({ matches: false }) }, tag: "vt-morph" });
	assert.equal(updated, 1);
	assert.equal(result.animated, true);
	assert.equal(tags.size, 0, "tag removed once finished");
});

test("runViewTransition still applies the update if startViewTransition throws", async () => {
	let calls = 0;
	const doc = { documentElement: { dataset: { motion: "rich" }, classList: { add() {}, remove() {} } }, startViewTransition() { throw new Error("boom"); } };
	const result = await m.runViewTransition(() => { calls++; }, { doc, win: { matchMedia: () => ({ matches: false }) } });
	assert.equal(calls, 1);
	assert.equal(result.animated, false);
});

test("parseTranslate reads in-flight FLIP offsets from computed transforms", () => {
	assert.deepEqual(m.parseTranslate("none"), { x: 0, y: 0 });
	assert.deepEqual(m.parseTranslate(""), { x: 0, y: 0 });
	assert.deepEqual(m.parseTranslate("matrix(1, 0, 0, 1, 12, -48)"), { x: 12, y: -48 });
	assert.deepEqual(m.parseTranslate("matrix3d(1,0,0,0,0,1,0,0,0,0,1,0,5,7,0,1)"), { x: 5, y: 7 });
});

test("isOffscreen skips rows well outside the viewport", () => {
	assert.equal(m.isOffscreen(2000, 50, 800), true);
	assert.equal(m.isOffscreen(-500, 50, 800), true);
	assert.equal(m.isOffscreen(700, 50, 800), false);
	assert.equal(m.isOffscreen(-40, 50, 800), false);
});

test("findSheenTarget returns the glass control, skips disabled and non-matching targets", () => {
	const make = (hit) => ({ closest: () => hit });
	const button = { disabled: false, getAttribute: () => null };
	assert.equal(m.findSheenTarget(make(button)), button);
	assert.equal(m.findSheenTarget(make({ disabled: true, getAttribute: () => null })), null);
	assert.equal(m.findSheenTarget(make({ getAttribute: (n) => (n === "aria-disabled" ? "true" : null) })), null);
	assert.equal(m.findSheenTarget(make(null)), null);
	assert.equal(m.findSheenTarget(null), null);
	assert.match(m.PRESS_SHEEN_SELECTOR, /\.glass-press/);
});
