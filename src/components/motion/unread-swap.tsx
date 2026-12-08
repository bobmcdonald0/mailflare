"use client";

import type { ReactNode } from "react";
import { useRichMotion } from "@/hooks/use-rich-motion";

/**
 * Text that is bold while unread. Under rich motion both weights are stacked in one grid cell (the cell is as wide as the
 * bold text) and the unread state crossfades their opacity, so marking read neither reflows nor jumps. Otherwise renders
 * the children untouched and the caller's own font-weight classes apply.
 */
export function UnreadSwap({ unread, children }: { unread: boolean; children: ReactNode }) {
	const rich = useRichMotion();
	if (!rich) return <>{children}</>;
	return (
		<span className="motion-swap" data-unread={unread ? "" : undefined}>
			<span className="motion-swap-regular">{children}</span>
			<span className="motion-swap-bold" aria-hidden="true">{children}</span>
		</span>
	);
}
