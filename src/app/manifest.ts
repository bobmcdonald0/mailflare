import type { MetadataRoute } from "next";
import { brand } from "@/lib/brand";

export default function manifest(): MetadataRoute.Manifest {
	return {
		name: brand.appName,
		short_name: brand.appName,
		description: brand.id === "lilly" ? "Email, anywhere." : brand.description,
		id: "/",
		scope: "/",
		start_url: "/inbox",
		display: "standalone",
		// Splash background follows the brand's dark-first palette so a dark launch does not flash white.
		background_color: brand.id === "lilly" ? brand.manifestBg.light : brand.manifestBg.dark,
		theme_color: brand.id === "lilly" ? brand.themeColor.light : brand.themeColor.dark,
		icons: [
			{ src: brand.icons.icon192, sizes: "192x192", type: "image/png" },
			{ src: brand.icons.icon512, sizes: "512x512", type: "image/png" },
			{ src: brand.icons.maskable512, sizes: "512x512", type: "image/png", purpose: "maskable" },
		],
	};
}
