/** Glass controls that get the press sheen under rich motion. Opt out with .no-sheen, opt in anywhere with .glass-press. */
export const PRESS_SHEEN_SELECTOR = ".glass-press, :is(.glass, .glass-mobile) :is(button, a[href], [role=button]):not(.no-sheen)";

type Closest = { closest?: (selector: string) => unknown } | null | undefined;

/** The element that should shimmer for a pointerdown on `target`, ignoring disabled controls. */
export function findSheenTarget<T extends Closest>(target: T): (HTMLElement & { disabled?: boolean }) | null {
	const hit = target?.closest?.(PRESS_SHEEN_SELECTOR) as (HTMLElement & { disabled?: boolean }) | null | undefined;
	if (!hit || hit.disabled || hit.getAttribute?.("aria-disabled") === "true") return null;
	return hit;
}
