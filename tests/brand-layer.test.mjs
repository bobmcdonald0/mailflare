import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = mkdtempSync(join(tmpdir(), "mailflare-brand-"));
after(() => rmSync(outDir, { recursive: true, force: true }));

async function load(entry, brandId, name) {
	const outfile = join(outDir, `${name}-${brandId}.mjs`);
	await build({
		entryPoints: [join(root, entry)],
		bundle: true,
		format: "esm",
		platform: "node",
		outfile,
		alias: { "@": join(root, "src") },
		define: { "process.env.NEXT_PUBLIC_BRAND": JSON.stringify(brandId) },
		logLevel: "silent",
	});
	return import(outfile);
}

function fakeDocument() {
	const metas = [{ content: "#aaaaaa", media: "(prefers-color-scheme: light)", attrs: { media: "x" } }, { content: "#bbbbbb", media: "(prefers-color-scheme: dark)", attrs: { media: "x" } }];
	const classes = new Set();
	globalThis.window = { matchMedia: () => ({ matches: false }), dispatchEvent() {} };
	globalThis.document = {
		documentElement: { classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) } },
		querySelectorAll: (selector) => (selector.includes("theme-color") ? metas.map((meta) => ({
			setAttribute: (key, value) => { meta[key] = value; },
			removeAttribute: (key) => { delete meta[key]; meta.removedMedia = true; },
		})) : []),
	};
	return metas;
}

test("y4sh manifest uses the brand name, dark splash and existing icons", async () => {
	const manifest = (await load("src/app/manifest.ts", "y4sh", "manifest")).default();
	assert.equal(manifest.name, "y4sh mail");
	assert.equal(manifest.background_color, "#060b18");
	for (const icon of manifest.icons) assert.ok(existsSync(join(root, "public", icon.src)), icon.src);
	assert.ok(manifest.icons.some((icon) => icon.purpose === "maskable"));
});

test("lilly manifest is unchanged by the brand layer", async () => {
	const manifest = (await load("src/app/manifest.ts", "lilly", "manifest")).default();
	assert.equal(manifest.name, "Mailflare");
	assert.equal(manifest.background_color, "#ffffff");
	assert.equal(manifest.theme_color, "#f6f8fc");
	assert.deepEqual(manifest.icons.map((icon) => icon.src), ["/icon-192.png", "/icon-512.png", "/icon-maskable-512.png"]);
});

test("changing the in-app theme rewrites meta theme-color with the brand colour", async () => {
	const metas = fakeDocument();
	const { applyTheme } = await load("src/components/theme-utils.ts", "y4sh", "theme");
	applyTheme("dark");
	assert.deepEqual(metas.map((meta) => meta.content), ["#060b18", "#060b18"]);
	applyTheme("light");
	assert.deepEqual(metas.map((meta) => meta.content), ["#e8eefc", "#e8eefc"]);
	assert.ok(metas.every((meta) => meta.removedMedia), "media must be dropped so the in-app choice wins over the OS scheme");
});

test("lilly keeps its original theme-color values", async () => {
	const metas = fakeDocument();
	const { applyTheme } = await load("src/components/theme-utils.ts", "lilly", "theme");
	applyTheme("dark");
	assert.equal(metas[0].content, "#202124");
});

test("brand icons exist and the favicon is a real multi-size ico", () => {
	for (const file of ["favicon.ico", "icon-48.png", "icon-96.png", "icon-192.png", "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png", "wordmark-dark.svg", "wordmark-light.svg", "offline.html"]) {
		assert.ok(existsSync(join(root, "public/brands/y4sh", file)), file);
	}
	const ico = readFileSync(join(root, "public/brands/y4sh/favicon.ico"));
	assert.equal(ico.readUInt16LE(2), 1, "ico type");
	assert.ok(ico.readUInt16LE(4) >= 3, "16, 32 and 48 px images");
});

test("wrangler selects the y4sh brand", () => {
	const wrangler = readFileSync(join(root, "wrangler.jsonc"), "utf8");
	assert.match(wrangler, /"BRAND":\s*"y4sh"/);
	assert.match(wrangler, /"NEXT_PUBLIC_BRAND":\s*"y4sh"/);
});

test("every y4sh.css rule is scoped to html[data-brand=y4sh] so Lilly cannot change", () => {
	const css = readFileSync(join(root, "src/app/brands/y4sh.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
	const selectors = [];
	let depth = 0, buffer = "";
	const atRuleDepths = [];
	for (const ch of css) {
		if (ch === "{") {
			const head = buffer.trim();
			buffer = "";
			if (head.startsWith("@")) atRuleDepths.push(depth + 1);
			else if (!atRuleDepths.includes(depth) || true) if (depth === 0 || atRuleDepths.includes(depth)) selectors.push(head);
			depth++;
		} else if (ch === "}") { depth--; buffer = ""; if (atRuleDepths.at(-1) === depth + 1) atRuleDepths.pop(); }
		else buffer += ch;
	}
	assert.ok(selectors.length > 20);
	for (const group of selectors) for (const selector of group.split(",")) assert.match(selector.trim(), /^html\[data-brand="y4sh"\]/, selector);
});

function luminance(hex) {
	const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
	return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}
function contrast(a, b) { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); }
function over(tint, alpha, field) {
	const mix = (i) => Math.round(parseInt(tint.slice(i, i + 2), 16) * alpha + parseInt(field.slice(i, i + 2), 16) * (1 - alpha));
	return `#${[1, 3, 5].map((i) => mix(i).toString(16).padStart(2, "0")).join("")}`;
}

test("text on glass passes AA over every field stop in both themes", () => {
	const css = readFileSync(join(root, "src/app/brands/y4sh.css"), "utf8");
	const token = (block, name) => new RegExp(`${name}:\\s*(#[0-9a-f]{6}|[0-9.]+)`, "i").exec(block)[1];
	const stops = (block) => [...block.slice(block.indexOf("--field:")).split(";")[0].matchAll(/#[0-9a-f]{6}/gi)].map((match) => match[0]);
	const [light, dark] = css.split('html[data-brand="y4sh"].dark {');
	const themes = [
		[light, [["#0a1430"], ["#46526f"], ["#1a3fa0"], ["#515e7b"]]],
		[dark, [["#e4ebfa"], ["#aebad4"], ["#bac5dc"], ["#9dbdff"]]],
	];
	for (const [block, pairs] of themes) {
		const tint = token(block, "--glass-tint"), alpha = Number(token(block, "--glass-alpha"));
		assert.ok(stops(block).length >= 3);
		for (const stop of stops(block)) {
			// Sheen peaks at the top-left corner: composite its colour at its peak alpha over the glass too.
			const sheen = /--glass-sheen:\s*linear-gradient\(135deg,\s*rgb\((\d+) (\d+) (\d+) \/ ([0-9.]+)\)/.exec(block);
			const sheenHex = `#${[1, 2, 3].map((i) => Number(sheen[i]).toString(16).padStart(2, "0")).join("")}`;
			const glass = over(sheenHex, Number(sheen[4]), over(tint, alpha, stop));
			for (const [fg] of pairs) assert.ok(contrast(fg, glass) >= 4.5, `${fg} on ${glass} (field ${stop}) = ${contrast(fg, glass).toFixed(2)}`);
		}
	}
});
