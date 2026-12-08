export type MotionMode = "off" | "fade" | "full";

export type MotionDurations = { fast: number; base: number; slow: number; spring: boolean };

export type Rect = { top: number; left: number; width: number; height: number };

export type ListChangePlan = {
	kept: string[];
	added: string[];
	removed: string[];
	animate: boolean;
};

export type FlipDelta = { key: string; dx: number; dy: number };

export type ViewTransitionOptions = {
	doc?: unknown;
	win?: unknown;
	/** Class set on <html> while the transition runs, so CSS can pick the animation. */
	tag?: string;
};

export type ViewTransitionResult = { animated: boolean };
