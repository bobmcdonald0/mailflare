"use client";

import { useEffect } from "react";
import { ErrorPage } from "@/components/status-page";

/** Replaces the root layout when it throws, so it renders its own html and body. */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
	useEffect(() => {
		console.error(error);
	}, [error]);
	return (
		<html lang="en">
			<body className="antialiased">
				<ErrorPage reset={reset} />
			</body>
		</html>
	);
}
