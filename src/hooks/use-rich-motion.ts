"use client";

import { useSyncExternalStore } from "react";
import { isRichMotion, prefersReducedMotion, resolveMotionMode } from "@/lib/motion";
import type { MotionMode } from "@/lib/motion";

function subscribe(onChange: () => void) {
	if (typeof window === "undefined" || typeof document === "undefined") return () => undefined;
	const media = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
	const observer = typeof MutationObserver === "function" ? new MutationObserver(onChange) : null;
	observer?.observe(document.documentElement, { attributes: true, attributeFilter: ["data-motion"] });
	media?.addEventListener?.("change", onChange);
	return () => {
		observer?.disconnect();
		media?.removeEventListener?.("change", onChange);
	};
}

const getSnapshot = (): MotionMode => typeof document === "undefined" ? "off" : resolveMotionMode({ rich: isRichMotion(), reduced: prefersReducedMotion() });
const getServerSnapshot = (): MotionMode => "off";

/** "off" (brand without rich motion, and on the server), "fade" (reduced motion) or "full". Hydration-safe. */
export function useMotionMode(): MotionMode {
	return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

export function useRichMotion(): boolean {
	return useMotionMode() !== "off";
}
