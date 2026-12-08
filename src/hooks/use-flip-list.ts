"use client";

import { useLayoutEffect, useRef } from "react";
import type { RefObject } from "react";
import { computeFlipDeltas, isOffscreen, isRichMotion, layoutWidthChanged, parseTranslate, planListChange, prefersReducedMotion, resolveMotionMode } from "@/lib/motion";
import type { Rect } from "@/lib/motion";

type Snapshot = { keys: string[]; rects: Map<string, Rect>; abs: Map<string, Rect>; nodes: Map<string, HTMLElement>; width: number };

export type FlipListOptions = {
	/** Where new rows come from. Default "top" (a new mail drops in from above). */
	enter?: "top" | "bottom";
	/** Where removed rows go. "left" for swipe-out lists, "down" for toasts. */
	exit?: "left" | "down";
	/**
	 * "container": the leaving row is cloned into the (position: relative) list, scrolls with it.
	 * "fixed": cloned onto document.body at its viewport position, so it also outlives an unmounted container (toasts).
	 */
	ghost?: "container" | "fixed";
};

const FALLBACK_EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";

function token(name: string, fallback: string): string {
	return window.getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

function visibleChildren(container: HTMLElement): HTMLElement[] {
	return (Array.from(container.children) as HTMLElement[]).filter((child) => !child.hasAttribute("data-motion-ghost"));
}

function measure(container: HTMLElement, keys: string[]): Snapshot | null {
	const children = visibleChildren(container);
	if (children.length !== keys.length) return null;
	const origin = container.getBoundingClientRect();
	const rects = new Map<string, Rect>();
	const abs = new Map<string, Rect>();
	const nodes = new Map<string, HTMLElement>();
	children.forEach((child, index) => {
		const rect = child.getBoundingClientRect();
		rects.set(keys[index], { top: rect.top - origin.top, left: rect.left - origin.left, width: rect.width, height: rect.height });
		abs.set(keys[index], { top: rect.top, left: rect.left, width: rect.width, height: rect.height });
		nodes.set(keys[index], child);
	});
	return { keys, rects, abs, nodes, width: origin.width };
}

/**
 * Choreographs a keyed list with the FLIP technique (transform + opacity only, interruptible Web Animations):
 * rows that stay slide to their new place, rows that leave are cloned and slide out, new rows fade in, and a wholesale
 * replacement (folder switch, first load after a skeleton) crossfades. Children of `ref` must map 1:1, in order, to `keys`.
 * No-op unless the brand has rich motion; reduced motion degrades to a short opacity fade.
 */
export function useFlipList<T extends HTMLElement>(keys: string[], { enter = "top", exit = "left", ghost = "container" }: FlipListOptions = {}): RefObject<T | null> {
	const ref = useRef<T | null>(null);
	const previous = useRef<Snapshot | null>(null);
	const running = useRef<Animation[]>([]);
	const signature = keys.join("\u0000");

	useLayoutEffect(() => {
		const container = ref.current;
		const mode = resolveMotionMode({ rich: isRichMotion(), reduced: prefersReducedMotion() });
		// Brands without rich motion (Lilly) pay nothing: no measuring, no references to rows.
		if (mode === "off") {
			previous.current = null;
			return;
		}
		const before = previous.current;
		const fadeOnly = mode === "fade";

		// In-flight offsets let an interrupted slide continue from where the row visibly is.
		const inflight = new Map<string, { x: number; y: number }>();
		if (before) {
			for (const [key, node] of before.nodes) {
				if (node.isConnected) inflight.set(key, parseTranslate(window.getComputedStyle(node).transform));
			}
		}
		running.current.forEach((animation) => animation.cancel());
		running.current = [];
		const play = (target: HTMLElement, keyframes: Keyframe[], options: KeyframeAnimationOptions) => {
			const animation = target.animate(keyframes, options);
			running.current.push(animation);
			return animation;
		};

		const spawnGhost = (key: string, snapshot: Snapshot, host: HTMLElement | null, containerTop: number) => {
			const node = snapshot.nodes.get(key);
			const rect = ghost === "fixed" ? snapshot.abs.get(key) : snapshot.rects.get(key);
			if (!node || !rect) return;
			const absolute = snapshot.abs.get(key)!;
			if (isOffscreen(absolute.top, absolute.height, window.innerHeight)) return;
			const clone = node.cloneNode(true) as HTMLElement;
			clone.querySelectorAll("[id]").forEach((element) => element.removeAttribute("id"));
			clone.removeAttribute("id");
			clone.setAttribute("aria-hidden", "true");
			clone.setAttribute("data-motion-ghost", "");
			clone.setAttribute("inert", "");
			const place = ghost === "fixed"
				? `position:fixed;top:${rect.top}px;left:${rect.left}px;z-index:2147483000`
				: `position:absolute;top:${rect.top}px;left:${rect.left}px;z-index:0`;
			clone.style.cssText += `;${place};width:${rect.width}px;height:${rect.height}px;pointer-events:none;margin:0`;
			(ghost === "fixed" ? document.body : host)?.appendChild(clone);
			void containerTop;
			const away = exit === "down" ? "translateY(14px)" : "translateX(-40%)";
			const animation = play(
				clone,
				fadeOnly ? [{ opacity: 1 }, { opacity: 0 }] : [{ transform: "translate(0, 0)", opacity: 1 }, { transform: away, opacity: 0 }],
				{ duration: fadeOnly ? 120 : 200, easing: fadeOnly ? "linear" : token("--ease-in", "cubic-bezier(0.4, 0, 1, 1)"), fill: "forwards" },
			);
			const cleanup = () => clone.remove();
			animation.addEventListener("finish", cleanup);
			animation.addEventListener("cancel", cleanup);
		};

		if (!container) {
			// The whole list unmounted (last toast gone): the leaving rows can still play out on <body>.
			previous.current = null;
			if (before && ghost === "fixed" && keys.length === 0) {
				for (const key of before.keys) spawnGhost(key, before, null, 0);
			}
			return;
		}

		const now = measure(container, keys);
		previous.current = now;
		if (!now) return;
		if (!before && keys.length > 0 && ghost === "fixed") {
			// First toast: rise in.
			for (const node of now.nodes.values()) {
				play(node, fadeOnly ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: "translateY(16px) scale(0.98)" }, { opacity: 1, transform: "translateY(0) scale(1)" }], { duration: fadeOnly ? 120 : 320, easing: fadeOnly ? "linear" : token("--spring-soft", FALLBACK_EASE), fill: "backwards" });
			}
			return;
		}
		if (!before || before.keys.join("\u0000") === signature) return;

		const duration = fadeOnly ? 120 : 300;
		const easing = fadeOnly ? "linear" : token("--spring-soft", FALLBACK_EASE);
		const plan = planListChange(before.keys, keys);

		if (!plan.animate || layoutWidthChanged(before.width, now.width)) {
			// Wholesale replacement (folder switch, skeleton -> content) crossfades; a resize alone does nothing.
			if (plan.kept.length === 0 && keys.length > 0) play(container, [{ opacity: 0 }, { opacity: 1 }], { duration: fadeOnly ? 120 : 200, easing: "ease-out" });
			return;
		}

		const viewport = window.innerHeight;
		const origin = container.getBoundingClientRect().top;
		const hasRemovals = plan.removed.length > 0;
		const deltaByKey = new Map(computeFlipDeltas(plan.kept, before.rects, now.rects).map((delta) => [delta.key, delta]));

		if (!fadeOnly) {
			for (const key of plan.kept) {
				const node = now.nodes.get(key);
				const rect = now.rects.get(key);
				if (!node || !rect) continue;
				const delta = deltaByKey.get(key);
				const carried = inflight.get(key) ?? { x: 0, y: 0 };
				const dx = (delta?.dx ?? 0) + carried.x;
				const dy = (delta?.dy ?? 0) + carried.y;
				if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
				if (isOffscreen(origin + rect.top, rect.height, viewport) && isOffscreen(origin + rect.top + dy, rect.height, viewport)) continue;
				play(node, [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "translate(0, 0)" }], { duration, easing, delay: hasRemovals ? 70 : 0, fill: "backwards" });
			}
		}

		const from = enter === "top" ? "translateY(-10px)" : "translateY(14px)";
		for (const key of plan.added) {
			const node = now.nodes.get(key);
			if (!node) continue;
			play(node, fadeOnly ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: from }, { opacity: 1, transform: "translateY(0)" }], { duration: fadeOnly ? 120 : 260, easing: fadeOnly ? "linear" : "ease-out", delay: fadeOnly ? 0 : 60, fill: "backwards" });
		}

		for (const key of plan.removed) spawnGhost(key, before, container, origin);
		// signature is the dependency; keys is derived from it.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [signature]);

	return ref;
}
