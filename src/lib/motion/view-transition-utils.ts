import { isRichMotion, prefersReducedMotion } from "./reduced-motion-utils";
import type { ViewTransitionOptions, ViewTransitionResult } from "./motion-types";

type TransitionLike = { finished?: Promise<unknown>; ready?: Promise<unknown>; updateCallbackDone?: Promise<unknown> };
type DocLike = {
	documentElement?: { dataset?: { motion?: string }; classList?: { add(name: string): void; remove(name: string): void } };
	startViewTransition?: (update: () => unknown) => TransitionLike | void;
};

export function supportsViewTransitions(doc: unknown = typeof document === "undefined" ? undefined : document): boolean {
	return typeof (doc as DocLike | undefined)?.startViewTransition === "function";
}

/**
 * Runs `update` inside document.startViewTransition when the brand has rich motion, the browser supports it and the
 * user has not asked for reduced motion; otherwise just runs it. `update` always runs exactly once. The returned promise
 * settles when the transition is over and never rejects (an aborted transition is not an error for the caller).
 */
export async function runViewTransition(update: () => void | Promise<void>, options: ViewTransitionOptions = {}): Promise<ViewTransitionResult> {
	const doc = (options.doc ?? (typeof document === "undefined" ? undefined : document)) as DocLike | undefined;
	const win = options.win ?? (typeof window === "undefined" ? undefined : window);
	if (!doc || !supportsViewTransitions(doc) || !isRichMotion(doc) || prefersReducedMotion(win as Parameters<typeof prefersReducedMotion>[0])) {
		await update();
		return { animated: false };
	}
	const root = doc.documentElement;
	const tag = options.tag;
	if (tag) root?.classList?.add(tag);
	let ran = false;
	const guarded = async () => {
		if (ran) return;
		ran = true;
		await update();
	};
	let transition: TransitionLike | void;
	try {
		transition = doc.startViewTransition!(guarded);
	} catch {
		if (tag) root?.classList?.remove(tag);
		await guarded();
		return { animated: false };
	}
	try {
		// Interrupted or skipped transitions reject these promises; the DOM update itself has still run.
		await transition?.updateCallbackDone?.catch(() => undefined);
		await transition?.finished?.catch(() => undefined);
	} finally {
		if (tag) root?.classList?.remove(tag);
	}
	if (!ran) await guarded();
	return { animated: true };
}
