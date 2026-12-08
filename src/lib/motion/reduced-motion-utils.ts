import type { MotionDurations, MotionMode } from "./motion-types";

type MediaWindow = { matchMedia?: (query: string) => { matches: boolean } } | undefined;
type MotionDocument = { documentElement?: { dataset?: { motion?: string } } } | undefined;

/** Rich motion is opted into per brand: html[data-motion="rich"] (src/lib/brand.ts richMotion). */
export function isRichMotion(doc: MotionDocument = typeof document === "undefined" ? undefined : document): boolean {
	return doc?.documentElement?.dataset?.motion === "rich";
}

export function prefersReducedMotion(win: MediaWindow = typeof window === "undefined" ? undefined : window): boolean {
	return win?.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

/** off: brand has no rich motion. fade: reduced motion, opacity only. full: movement and springs. */
export function resolveMotionMode({ rich, reduced }: { rich: boolean; reduced: boolean }): MotionMode {
	if (!rich) return "off";
	return reduced ? "fade" : "full";
}

/** Milliseconds. Mirrors the --dur-* tokens; the reduced fade never exceeds 120ms and never springs. */
export function motionDurations(mode: MotionMode): MotionDurations {
	if (mode === "off") return { fast: 0, base: 0, slow: 0, spring: false };
	if (mode === "fade") return { fast: 90, base: 120, slow: 120, spring: false };
	return { fast: 150, base: 240, slow: 360, spring: true };
}
