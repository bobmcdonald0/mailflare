import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

// y4sh mail is a personal instance: no user-visible trace of the upstream product name except the
// licence/attribution line (AGPL requires it). Internal identifiers (env vars, headers) are not tested.
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = mkdtempSync(join(root, "node_modules", "y4sh-debrand-"));
after(() => rmSync(outDir, { recursive: true, force: true }));

const LICENCE_KEYS = new Set(["about.licenseNotice"]);
const en = JSON.parse(readFileSync(join(root, "src/lib/i18n/en.json"), "utf8"));

test("en locale strings never say Mailflare, except the licence line", () => {
	const hits = Object.entries(en).filter(([key, value]) => !LICENCE_KEYS.has(key) && /mailflare(?!-reports)/i.test(String(value))).map(([key]) => key);
	assert.deepEqual(hits, []);
	assert.match(String(en["about.licenseNotice"]), /AGPL/);
	assert.match(String(en["about.licenseNotice"]), /Mailflare/);
});

test("every other locale is free of Mailflare too", () => {
	const dir = join(root, "public/locales");
	const hits = [];
	for (const file of readdirSync(dir)) {
		const messages = JSON.parse(readFileSync(join(dir, file), "utf8"));
		for (const [key, value] of Object.entries(messages)) if (!LICENCE_KEYS.has(key) && /mailflare(?!-reports)/i.test(String(value))) hits.push(`${file}:${key}`);
	}
	assert.deepEqual(hits, []);
});

test("no landing-page marketing copy or mock inbox rows remain", () => {
	const banned = [/Cloudflare-native email operations/i, /Add domains, route inbound mail/i, /northline\.dev/, /halcyon\.tools/, /marketmesh\.io/, /@mailflare\.dev/];
	const sources = [readFileSync(join(root, "src/app/page.tsx"), "utf8"), JSON.stringify(en)];
	for (const pattern of banned) for (const source of sources) assert.equal(pattern.test(source), false, `banned copy still present: ${pattern}`);
});

test("/ sends visitors to log in and no page offers Create account", () => {
	const page = readFileSync(join(root, "src/app/page.tsx"), "utf8");
	assert.match(page, /"\/login"/);
	assert.match(page, /redirect\(/);
	assert.doesNotMatch(page, /createAccount|\/setup/);
	assert.equal(en["home.createAccount"], undefined);
});

const stubs = {
	"next/link": `import { createElement } from "react"; export default function Link({ href, children, ...rest }) { return createElement("a", { href, ...rest }, children); }`,
	"next/navigation": `export const useRouter = () => ({ push() {}, replace() {}, refresh() {} }); export const usePathname = () => "/login"; export const useSearchParams = () => new URLSearchParams();`,
	"@/components/language-provider": `import en from "${join(root, "src/lib/i18n/en.json")}";
		export const useLanguage = () => ({ locale: "en", t: (key, vars) => String(en[key] ?? key).replace(/\\{(\\w+)\\}/g, (_, name) => String(vars?.[name] ?? "")) });`,
	"@/components/language-selector": `export const LanguageSelector = () => null;`,
	"@/components/auth/turnstile": `export const TurnstileField = () => null;`,
};

async function render(entry, exportName, props = {}) {
	const outfile = join(outDir, `${exportName}.mjs`);
	await build({
		stdin: {
			contents: `import { createElement } from "react"; import { renderToStaticMarkup } from "react-dom/server"; import { ${exportName} } from ${JSON.stringify(join(root, entry))};
				export const html = renderToStaticMarkup(createElement(${exportName}, ${JSON.stringify(props)}));`,
			resolveDir: root,
			loader: "tsx",
		},
		bundle: true, format: "esm", platform: "node", outfile, jsx: "automatic", packages: "external",
		external: ["react", "react-dom", "react-dom/*"],
		alias: { "@": join(root, "src") },
		define: { "process.env.NEXT_PUBLIC_BRAND": JSON.stringify("y4sh") },
		plugins: [{
			name: "stubs",
			setup(b) {
				b.onResolve({ filter: /.*/ }, (args) => (args.path in stubs ? { path: args.path, namespace: "stub" } : undefined));
				b.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({ contents: stubs[args.path], loader: "tsx", resolveDir: root }));
			},
		}],
		logLevel: "silent",
	});
	return (await import(`${outfile}?${Date.now()}`)).html;
}

test("the first-login (setup) page renders no Mailflare", async () => {
	const html = await render("src/app/(auth)/register/register-client.tsx", "RegisterClient");
	assert.match(html, /y4sh/i);
	assert.doesNotMatch(html, /mailflare(?!-reports)/i);
});

test("the login page renders no Mailflare", async () => {
	const html = await render("src/app/(auth)/login/login-client.tsx", "LoginClient");
	assert.doesNotMatch(html, /mailflare(?!-reports)/i);
});

test("the sidebar footer carries the y4sh name and the AGPL attribution", async () => {
	const html = await render("src/components/sidebar-footer.tsx", "PoweredBy");
	assert.match(html, /y4sh mail/);
	assert.match(html, /AGPL/);
	assert.doesNotMatch(html, /mailflare\.co/);
});
