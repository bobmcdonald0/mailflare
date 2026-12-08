"use client";

import { useEffect } from "react";
import { findSheenTarget, isRichMotion, prefersReducedMotion } from "@/lib/motion";

/**
 * Sets data-sheen on a glass control for one sweep of its ::after sheen (see motion.css). A tap can end in a few
 * milliseconds, so the sweep is class-driven rather than tied to :active. Mount once near the app root.
 */
export function usePressSheen() {
	useEffect(() => {
		function onPointerDown(event: PointerEvent) {
			if (!isRichMotion() || prefersReducedMotion()) return;
			const target = findSheenTarget(event.target as Element | null);
			if (!target) return;
			target.removeAttribute("data-sheen");
			void target.offsetWidth;
			target.setAttribute("data-sheen", "");
			const clear = () => target.removeAttribute("data-sheen");
			target.addEventListener("animationend", clear, { once: true });
			target.addEventListener("animationcancel", clear, { once: true });
		}
		document.addEventListener("pointerdown", onPointerDown, { passive: true });
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, []);
}
