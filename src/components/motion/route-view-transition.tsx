"use client";

import { ViewTransition } from "react";
import type { ReactNode } from "react";
import { useRichMotion } from "@/hooks/use-rich-motion";

/**
 * Wraps a layout slot (the page area, the reader pane) so a route change inside it runs a View Transition.
 * Navigations are React transitions, so React starts document.startViewTransition and names this boundary.
 * Styled in src/app/motion.css (.motion-route / .motion-reader); inert unless the brand has rich motion.
 * Browsers without the API just swap content.
 */
export function RouteViewTransition({ children, name = "motion-route", className = "motion-route" }: { children: ReactNode; name?: string; className?: string }) {
	const rich = useRichMotion();
	return (
		<ViewTransition name={name} default="none" enter={rich ? className : "none"} exit={rich ? className : "none"} update={rich ? className : "none"}>
			{children}
		</ViewTransition>
	);
}
