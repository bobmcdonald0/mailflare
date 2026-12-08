import type { FlipDelta, ListChangePlan, Rect } from "./motion-types";

/** A list that changes by more than this many rows (folder switch, page change, bulk action) crossfades instead. */
const MAX_CHOREOGRAPHED_ROWS = 6;
const MIN_MOVE_PX = 0.5;
const WIDTH_EPSILON_PX = 1;

export function planListChange(prev: string[], next: string[]): ListChangePlan {
	const prevSet = new Set(prev);
	const nextSet = new Set(next);
	const kept = next.filter((key) => prevSet.has(key));
	const added = next.filter((key) => !prevSet.has(key));
	const removed = prev.filter((key) => !nextSet.has(key));
	const reordered = kept.length > 0 && kept.some((key, index) => key !== prev.filter((item) => nextSet.has(item))[index]);
	const changed = added.length > 0 || removed.length > 0 || reordered;
	const animate = prev.length > 0
		&& kept.length > 0
		&& changed
		&& added.length <= MAX_CHOREOGRAPHED_ROWS
		&& removed.length <= MAX_CHOREOGRAPHED_ROWS;
	return { kept, added, removed, animate };
}

/** First/Last/Invert: the offset each kept row must start from so it appears not to have moved. */
export function computeFlipDeltas(keys: string[], prev: Map<string, Rect>, next: Map<string, Rect>): FlipDelta[] {
	const deltas: FlipDelta[] = [];
	for (const key of keys) {
		const before = prev.get(key);
		const after = next.get(key);
		if (!before || !after) continue;
		const dx = before.left - after.left;
		const dy = before.top - after.top;
		if (Math.abs(dx) < MIN_MOVE_PX && Math.abs(dy) < MIN_MOVE_PX) continue;
		deltas.push({ key, dx, dy });
	}
	return deltas;
}

/** A resize between commits moves rows without a list change; do not mistake it for one. */
export function layoutWidthChanged(previous: number | undefined, current: number): boolean {
	return previous === undefined || Math.abs(previous - current) > WIDTH_EPSILON_PX;
}

/** Current translation of an element mid-animation, from getComputedStyle(el).transform (matrix or none). */
export function parseTranslate(transform: string | null | undefined): { x: number; y: number } {
	if (!transform || transform === "none") return { x: 0, y: 0 };
	const matrix3d = /^matrix3d\(([^)]+)\)$/.exec(transform);
	if (matrix3d) {
		const values = matrix3d[1].split(",").map(Number);
		return { x: values[12] || 0, y: values[13] || 0 };
	}
	const matrix = /^matrix\(([^)]+)\)$/.exec(transform);
	if (matrix) {
		const values = matrix[1].split(",").map(Number);
		return { x: values[4] || 0, y: values[5] || 0 };
	}
	return { x: 0, y: 0 };
}

/** Rows entirely outside the viewport (before and after) need no animation. */
export function isOffscreen(top: number, height: number, viewportHeight: number, margin = 80): boolean {
	return top + height < -margin || top > viewportHeight + margin;
}
