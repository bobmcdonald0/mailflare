"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useLanguage } from "@/components/language-provider";

/** Centered message with an optional action and a way back to the inbox. Used by not-found and error screens. */
export function StatusPage({ title, body, action, fill = true }: { title: string; body?: string; action?: ReactNode; fill?: boolean }) {
	const { t } = useLanguage();
	// Inside the dashboard the page is already within <main id="main-content">.
	const Tag = fill ? "main" : "div";
	return (
		<Tag className={`${fill ? "min-h-dvh " : "py-16 "}flex flex-col items-center justify-center gap-3 bg-white px-6 text-center text-neutral-900`}>
			<h1 className="text-xl font-semibold">{title}</h1>
			{body && <p className="max-w-md text-sm text-neutral-600">{body}</p>}
			<div className="mt-2 flex flex-wrap items-center justify-center gap-3">
				{action}
				<Link
					href="/inbox"
					className="inline-flex items-center rounded-md px-3 py-2 text-sm font-medium text-blue-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 max-md:min-h-11"
				>
					{t("notFound.backToInbox")}
				</Link>
			</div>
		</Tag>
	);
}

export function StatusPageButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
	return (
		<button
			type="button"
			onClick={onClick}
			className="inline-flex items-center rounded-md bg-neutral-900 px-3 py-2 text-sm font-medium text-white hover:bg-neutral-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 max-md:min-h-11"
		>
			{children}
		</button>
	);
}

export function NotFoundPage() {
	const { t } = useLanguage();
	return <StatusPage title={t("notFound.title")} body={t("notFound.body")} />;
}

export function ErrorPage({ reset }: { reset: () => void }) {
	const { t } = useLanguage();
	return (
		<StatusPage
			title={t("error.pageTitle")}
			body={t("error.pageBody")}
			action={<StatusPageButton onClick={reset}>{t("error.tryAgain")}</StatusPageButton>}
		/>
	);
}
