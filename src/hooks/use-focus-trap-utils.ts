const FOCUSABLE = 'a[href], button, input, select, textarea, summary, [tabindex], [contenteditable="true"]';

/** Tabbable descendants of `root`, in DOM order. Skips disabled, tabindex="-1", hidden and inert ones. */
export function getFocusableElements(root: HTMLElement): HTMLElement[] {
	const hasLayout = typeof root.getClientRects === "function" && root.getClientRects().length > 0;
	return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((element) => {
		if ((element as HTMLButtonElement).disabled) return false;
		if (element.getAttribute("tabindex") === "-1") return false;
		if (element instanceof HTMLInputElement && element.type === "hidden") return false;
		if (element.hidden || element.closest("[inert], [hidden]")) return false;
		// Controls hidden by CSS (max-md:hidden) take no space; skip them once the container itself has layout.
		if (hasLayout && element.getClientRects().length === 0) return false;
		return true;
	});
}

/**
 * Where Tab should send focus to keep it inside `container`: the element to focus (the caller prevents the default),
 * or null when the browser's own move stays inside.
 */
export function getTrapTarget(focusables: HTMLElement[], active: Element | null, shiftKey: boolean, container: HTMLElement): HTMLElement | null {
	if (focusables.length === 0) return container;
	const first = focusables[0];
	const last = focusables[focusables.length - 1];
	if (!active || !container.contains(active) || active === container) return shiftKey ? last : first;
	if (shiftKey && active === first) return last;
	if (!shiftKey && active === last) return first;
	return null;
}

/** Every sibling of the dialog and of its ancestors up to <body>: the rest of the app, to make inert while it is open. */
export function getBackgroundSiblings(dialog: HTMLElement): HTMLElement[] {
	const siblings: HTMLElement[] = [];
	for (let node: HTMLElement | null = dialog; node && node !== document.body; node = node.parentElement) {
		const parent: HTMLElement | null = node.parentElement;
		if (!parent) break;
		for (const child of Array.from(parent.children)) {
			// aria-hidden siblings (scrims) are decoration that must stay clickable, e.g. tap-outside-to-close.
			if (child !== node && child instanceof HTMLElement && child.tagName !== "SCRIPT" && child.getAttribute("aria-hidden") !== "true") siblings.push(child);
		}
	}
	return siblings;
}
