import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test, { after } from "node:test";
import { build } from "esbuild";
import { JSDOM } from "jsdom";

const root = fileURLToPath(new URL("../", import.meta.url));
const temp = mkdtempSync(join(root, "node_modules", "mailflare-list-error-"));
after(() => rmSync(temp, { recursive: true, force: true }));

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
	url: "https://mail.example/inbox",
	pretendToBeVisual: true,
});
for (const key of ["window", "document", "HTMLElement", "Element", "Node", "Event", "MouseEvent", "HTMLInputElement", "CustomEvent"]) {
	globalThis[key] = key === "window" ? dom.window : dom.window[key];
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window);
globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window);

const mocks = new Map([
	["next/link", `
import React from "react";
export default function Link({ href, children, ...props }) {
  return React.createElement("a", { href, ...props }, children);
}
`],
	["next/navigation", `
const router = {
  push() {},
  replace() {},
  refresh() {},
  back() {},
  forward() {},
  prefetch() {},
};
export function useRouter() {
  return router;
}
export function usePathname() {
  return globalThis.__testPathname ?? "/inbox";
}
export function useParams() {
  return {};
}
export function useSearchParams() {
  return new URLSearchParams();
}
export function useSelectedLayoutSegment() {
  return null;
}
export function useSelectedLayoutSegments() {
  return [];
}
export function redirect() {}
export function permanentRedirect() {}
export function notFound() {
  throw new Error("notFound");
}
`],
	["@/components/language-provider", `
export function useLanguage() {
  return { t(key, vars) { return vars && vars.total !== undefined ? key + ":" + vars.total : key; } };
}
`],
	["@/components/mail-search/mail-search-context", `
export function useMailSearch() {
  return { query: globalThis.__testQuery ?? "", input: "", setQuery() {} };
}
`],
	["@/components/mailbox-provider", `
export function useSelectedMailbox() {
  return globalThis.__testMailboxState;
}
`],
	["@/components/page-loading", `
export function usePageLoading() {}
`],
	["@/components/sidebar-mobile-utils", `
export function useIsMobile() { return false; }
export function useIsDesktop() { return true; }
export function useHasHover() { return true; }
`],
	["@/components/messages/use-conversation-view", `
export function useConversationView() { return [false, () => {}]; }
`],
	["@/components/follow-ups/due-follow-ups", `
export function DueFollowUps() { return null; }
`],
	["@/lib/auth/client", `
export const AUTH_SESSION_CHANGED_EVENT = "mailflare:test-auth";
export function authFetch(...args) { return globalThis.__testAuthFetch(...args); }
export function getClientSessionToken() { return null; }
export function setClientSessionToken() {}
export function clearClientSessionToken() {}
export function persistAuthSession() { return Promise.resolve({}); }
export function getAuthHeaders(headers) { return new Headers(headers); }
`],
]);

const relativeStub = `
import React from "react";
export function MessageListRowActions() { return null; }
export function SwipeableRow({ children }) { return children; }
export function useMessageNavigation() {
  return { onNavigate() {}, prefetch() {}, prefetchNow() {}, cancelPrefetch() {} };
}
`;

await build({
	stdin: {
		contents: `
			import React from "react";
			import { MessageFolderPage } from "./src/components/messages/message-folder-page.tsx";
			import { inboxFolderConfig } from "./src/components/messages/message-folder-configs.ts";
			import { clearMessageListCache, clearMessageCountsCache } from "./src/hooks/utils.ts";

			export function Harness({ compact }) {
				return React.createElement(MessageFolderPage, { config: inboxFolderConfig, compact });
			}
			export { clearMessageListCache, clearMessageCountsCache };
		`,
		resolveDir: root,
		sourcefile: "message-refresh-entry.tsx",
		loader: "tsx",
	},
	outfile: join(temp, "entry.mjs"),
	bundle: true,
	platform: "browser",
	format: "esm",
	jsx: "automatic",
	packages: "external",
	alias: { "@": join(root, "src") },
	plugins: [{
		name: "message-refresh-test-stubs",
		setup(b) {
			b.onResolve({ filter: /.*/ }, (args) => {
				if (mocks.has(args.path)) return { path: args.path, namespace: "test-stub" };
				if (["./message-navigation", "./message-list-row-actions", "./swipeable-row"].includes(args.path)) {
					return { path: "relative-stub", namespace: "test-relative-stub" };
				}
				return undefined;
			});
			b.onLoad({ filter: /.*/, namespace: "test-stub" }, (args) => ({ contents: mocks.get(args.path), loader: "tsx", resolveDir: root }));
			b.onLoad({ filter: /.*/, namespace: "test-relative-stub" }, () => ({ contents: relativeStub, loader: "tsx", resolveDir: root }));
		},
	}],
	logLevel: "silent",
});

const { createElement, act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { Harness, clearMessageListCache, clearMessageCountsCache } = await import(pathToFileURL(join(temp, "entry.mjs")).href);

function message(index) {
	return {
		id: `m${index}`,
		userId: "user-1",
		mailboxId: "mailbox-1",
		folderId: null,
		direction: "inbound",
		providerMessageId: null,
		fromAddr: "sender@example.net",
		toAddr: "tester@example.com",
		ccAddr: null,
		bccAddr: null,
		fromContactName: "Sender",
		subject: `Subject ${index}`,
		snippet: "Preview",
		status: "received",
		read: false,
		starred: false,
		threadId: null,
		createdAt: "2026-10-01T10:00:00.000Z",
	};
}

function countsBody(inboxTotal = 30, unread = 30) {
	return {
		counts: {
			folders: {
				inbox: { total: inboxTotal, unread },
				starred: { total: 0, unread: 0 },
				snoozed: { total: 0, unread: 0 },
				sent: { total: 0, unread: 0 },
				scheduled: { total: 0, unread: 0 },
				drafts: { total: 0, unread: 0 },
				archived: { total: 0, unread: 0 },
				spam: { total: 0, unread: 0 },
				trash: { total: 0, unread: 0 },
			},
			customFolders: {},
			mailboxes: [],
		},
	};
}

function jsonResponse(body, status = 200) {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

function waitForAsyncWork() {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

function installFetchStub({ list, counts }) {
	const calls = [];
	let listIndex = 0;
	let countsIndex = 0;
	globalThis.__testAuthFetch = (input) => {
		const url = String(input);
		calls.push(url);
		if (url.startsWith("/api/messages/counts")) {
			return Promise.resolve(counts[Math.min(countsIndex++, counts.length - 1)]());
		}
		return Promise.resolve(list[Math.min(listIndex++, list.length - 1)]());
	};
	return calls;
}

async function renderPage(compact = false) {
	clearMessageListCache();
	clearMessageCountsCache();
	globalThis.__testQuery = "invoice";
	globalThis.__testMailboxState = {
		selectedMailbox: {
			id: "mailbox-1",
			localPart: "tester",
			hostname: "example.com",
			displayName: "Tester",
			senderAddresses: ["tester@example.com"],
		},
		isLoading: false,
		mailboxes: [],
	};
	const container = document.createElement("div");
	document.body.appendChild(container);
	const reactRoot = createRoot(container);
	await act(async () => {
		reactRoot.render(createElement(Harness, { compact }));
		await waitForAsyncWork();
	});
	return {
		container,
		async cleanup() {
			await act(async () => reactRoot.unmount());
			container.remove();
		},
	};
}

test("a failed list fetch shows an error with Retry, not the empty state, and Retry reloads", async (t) => {
	let fail = true;
	installFetchStub({
		list: [() => fail
			? jsonResponse({ error: "boom" }, 500)
			: jsonResponse({ messages: [message(1)], total: 1, limit: 25, offset: 0 })],
		counts: [() => jsonResponse(countsBody(1, 1))],
	});
	const { container, cleanup } = await renderPage(true);
	t.after(cleanup);
	assert.ok(container.querySelector('[role="alert"]'), "error state is announced");
	assert.match(container.textContent, /list\.loadFailed/);
	assert.doesNotMatch(container.textContent, /folder\.empty|list\.noMatch/);
	const retry = [...container.querySelectorAll("button")].find((b) => /list\.retry/.test(b.textContent));
	assert.ok(retry, "Retry button");
	fail = false;
	await act(async () => { retry.click(); await waitForAsyncWork(); });
	assert.equal(container.querySelector('[role="alert"]'), null);
	assert.match(container.textContent, /Subject 1/);
});
