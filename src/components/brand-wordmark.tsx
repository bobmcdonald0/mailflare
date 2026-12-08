"use client";

import { brand } from "@/lib/brand";

// The brand's outlined wordmark (light and dark variants swap with the theme), or null when the
// brand has none, so callers fall back to the icon plus the app name.
export function BrandWordmark({ height = 28, className }: { height?: number; className?: string }) {
	if (!brand.wordmark) return null;
	return (
		<span className={className} role="img" aria-label={brand.appName}>
			<img src={brand.wordmark.light} height={height} alt="" aria-hidden="true" style={{ height }} className="block w-auto dark:hidden" />
			<img src={brand.wordmark.dark} height={height} alt="" aria-hidden="true" style={{ height }} className="hidden w-auto dark:block" />
		</span>
	);
}
