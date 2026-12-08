// Build-time brand layer. `NEXT_PUBLIC_BRAND` is inlined by vite.config.ts (from the BRAND var in
// wrangler.jsonc, or the environment), so the server, the client bundle and the manifest agree.
// "lilly" is the default and is the original look: every other brand only adds an
// `html[data-brand="<id>"]` CSS layer (src/app/brands/) plus the values below.
export type BrandId = "lilly" | "y4sh";

export interface Brand {
	id: BrandId;
	appName: string;
	description: string;
	themeColor: { light: string; dark: string };
	manifestBg: { light: string; dark: string };
	statusBarStyle: "default" | "black-translucent";
	icons: {
		favicon: string;
		icon48: string;
		icon96: string;
		icon192: string;
		icon512: string;
		maskable512: string;
		appleTouch: string;
	};
	/** Wordmark SVGs (for light and dark themes); null renders the icon plus the app name. */
	wordmark: { light: string; dark: string } | null;
	/** Enables the rich motion layer (src/app/motion.css) via html[data-motion]. */
	richMotion: boolean;
}

const lilly: Brand = {
	id: "lilly",
	appName: "Mailflare",
	description: "Multi-tenant email on Cloudflare",
	themeColor: { light: "#f6f8fc", dark: "#202124" },
	manifestBg: { light: "#ffffff", dark: "#202124" },
	statusBarStyle: "default",
	icons: {
		favicon: "/favicon.ico",
		icon48: "/icon-48.png",
		icon96: "/icon-96.png",
		icon192: "/icon-192.png",
		icon512: "/icon-512.png",
		maskable512: "/icon-maskable-512.png",
		appleTouch: "/apple-touch-icon.png",
	},
	wordmark: null,
	richMotion: false,
};

const y4sh: Brand = {
	id: "y4sh",
	appName: "y4sh mail",
	description: "Personal mail for _@y4sh.dev",
	// Deep Field: dark-first navy. Light is the pale cobalt-tinted field, dark the blue-black.
	themeColor: { light: "#e8eefc", dark: "#060b18" },
	manifestBg: { light: "#e8eefc", dark: "#060b18" },
	statusBarStyle: "black-translucent",
	icons: {
		favicon: "/brands/y4sh/favicon.ico",
		icon48: "/brands/y4sh/icon-48.png",
		icon96: "/brands/y4sh/icon-96.png",
		icon192: "/brands/y4sh/icon-192.png",
		icon512: "/brands/y4sh/icon-512.png",
		maskable512: "/brands/y4sh/icon-maskable-512.png",
		appleTouch: "/brands/y4sh/apple-touch-icon.png",
	},
	wordmark: { light: "/brands/y4sh/wordmark-black.svg", dark: "/brands/y4sh/wordmark-dark.svg" },
	richMotion: true,
};

const brands: Record<BrandId, Brand> = { lilly, y4sh };

export function resolveBrand(id: string | undefined | null): Brand {
	return id && id in brands ? brands[id as BrandId] : lilly;
}

export const brand: Brand = resolveBrand(process.env.NEXT_PUBLIC_BRAND);
