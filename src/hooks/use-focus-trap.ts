import { useEffect } from "react";
import type { RefObject } from "react";
import { getBackgroundSiblings, getFocusableElements, getTrapTarget } from "./use-focus-trap-utils";

export * from "./use-focus-trap-utils";

/**
 * While `active`: moves focus into the container, keeps Tab inside it, makes the rest of the page inert, and
 * returns focus to the previously focused element on close.
 */
export function useFocusTrap(containerRef: RefObject<HTMLElement | null>, active: boolean) {
	useEffect(() => {
		const container = containerRef.current;
		if (!active || !container) return;
		const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		const inerted = getBackgroundSiblings(container).filter((element) => !element.inert);
		for (const element of inerted) element.inert = true;
		if (!container.contains(document.activeElement)) {
			(getFocusableElements(container)[0] ?? container).focus({ preventScroll: true });
		}
		function onKeyDown(event: KeyboardEvent) {
			if (event.key !== "Tab" || event.defaultPrevented || !container) return;
			// A nested modal (e.g. the send review) manages its own Tab order.
			const active = document.activeElement;
			if (active && !container.contains(active) && active.closest('[aria-modal="true"]')) return;
			const target = getTrapTarget(getFocusableElements(container), document.activeElement, event.shiftKey, container);
			if (!target) return;
			event.preventDefault();
			target.focus({ preventScroll: true });
		}
		document.addEventListener("keydown", onKeyDown);
		return () => {
			document.removeEventListener("keydown", onKeyDown);
			for (const element of inerted) element.inert = false;
			if (previous?.isConnected && !previous.closest("[inert]")) previous.focus({ preventScroll: true });
		};
	}, [containerRef, active]);
}
