"use client";

import { useCallback } from "react";
import { flushSync } from "react-dom";
import { runViewTransition } from "@/lib/motion";

/**
 * Returns `morph(update, tag?)`: runs a state update inside a View Transition (rich motion only; plain update otherwise).
 * The update is flushed synchronously so the browser snapshots the new DOM. Name elements with `view-transition-name`
 * in motion.css; `tag` becomes a class on <html> for the duration so CSS can pick the animation.
 */
export function useViewTransition() {
	return useCallback((update: () => void, tag?: string) => {
		void runViewTransition(() => flushSync(update), { tag });
	}, []);
}
