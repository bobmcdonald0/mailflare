import { defineConfig, lazyPlugins } from "vite-plus";
import vinext from "vinext";
import { cloudflare } from "@cloudflare/vite-plugin";
import { imagesOptimizer } from "@vinext/cloudflare/images/images-optimizer";
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import lintConfig from "./lint.config";

// One brand per build: NEXT_PUBLIC_BRAND, else BRAND, else the BRAND var in wrangler.jsonc, else "lilly".
function resolveBrandId(): string {
	const fromEnv = process.env.NEXT_PUBLIC_BRAND || process.env.BRAND;
	if (fromEnv) return fromEnv;
	try {
		return /"BRAND"\s*:\s*"([a-z0-9-]+)"/.exec(readFileSync("wrangler.jsonc", "utf8"))?.[1] ?? "lilly";
	} catch {
		return "lilly";
	}
}

// Brands with their own static offline page (public/brands/<id>/offline.html) replace the stock one in the built assets.
const brandId = resolveBrandId();
const brandOfflinePage = {
	name: "brand-offline-page",
	apply: "build" as const,
	writeBundle(this: { environment?: { name?: string } }, options: { dir?: string }) {
		const source = `public/brands/${brandId}/offline.html`;
		if (this.environment?.name !== "client" || !options.dir || !existsSync(source)) return;
		copyFileSync(source, `${options.dir}/offline.html`);
	},
};

export default defineConfig({
	define: { "process.env.NEXT_PUBLIC_BRAND": JSON.stringify(brandId) },
	// Keep the existing source formatting while adopting Vite+ checks.
	check: { fmt: false },
	lint: { ...lintConfig, options: { typeAware: true, typeCheck: true } },
	resolve: {
		// css-tree's ESM build loads ../data/patch.json through createRequire, which workerd cannot resolve; the dist bundle inlines it.
		alias: [{ find: /^css-tree$/, replacement: "css-tree/dist/csstree.esm" }],
	},
	server: { allowedHosts: ["mailflare.local", "mail.dev"] },
	plugins: lazyPlugins(() => [
		brandOfflinePage,
		vinext({ images: { optimizer: imagesOptimizer() } }),
		cloudflare({
			// Browser tests can use disposable storage without resetting the local demo database.
			persistState: process.env.MAILFLARE_TEST_STATE_PATH ? { path: process.env.MAILFLARE_TEST_STATE_PATH } : true,
			remoteBindings: process.env.CLOUDFLARE_REMOTE_BINDINGS === "true",
			viteEnvironment: { name: "rsc", childEnvironments: ["ssr"] },
		}),
	]),
});
