"use client";

import { useEffect } from "react";
import { ErrorPage } from "@/components/status-page";

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
	useEffect(() => {
		console.error(error);
	}, [error]);
	return <ErrorPage reset={reset} />;
}
