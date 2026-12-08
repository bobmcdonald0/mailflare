import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const line = (path, needle) => {
	const found = read(path).split("\n").filter((l) => l.includes(needle));
	assert.ok(found.length, `${path}: ${needle} not found`);
	return found.join("\n");
};

test("form controls are 16px on phones so iOS does not zoom", () => {
	assert.match(read("src/components/ui/input.tsx"), /text-base md:text-sm/);
	assert.match(read("src/components/ui/textarea.tsx"), /text-base md:text-sm/);
	assert.match(read("src/components/header-search.tsx"), /text-base md:text-\[15px\]/);
	assert.match(line("src/components/compose/recipient-input.tsx", 'role="combobox"') + read("src/components/compose/recipient-input.tsx"), /text-base md:text-sm/);
});

test("outline-none inputs get a focus ring", () => {
	assert.match(line("src/components/compose/recipient-input.tsx", "min-w-32"), /focus-visible:ring-2/);
	assert.match(line("src/components/admin-update-card.tsx", "appearance-none"), /focus-visible:ring-2/);
});

test("phone tap targets are at least 44px", () => {
	assert.match(line("src/components/messages/message-reading-header-button.tsx", "rounded-full p-2"), /max-md:min-h-11 max-md:min-w-11/);
	const actions = read("src/components/messages/thread-message-actions.tsx");
	assert.ok(!/className="h-8 w-8 px-0"/.test(actions), "icon buttons carry a phone min size");
	assert.match(read("src/components/ui/button.tsx"), /sm: "[^"]*max-md:min-h-11/);
	assert.match(read("src/components/mail-search/mail-search-input.tsx"), /rounded-full p-1 max-md:/);
	assert.match(line("src/components/messages/conversation-thread.tsx", "inline-flex h-6 w-6"), /max-md:h-11 max-md:w-11/);
	const page = read("src/components/messages/message-folder-page.tsx");
	assert.equal((page.match(/max-md:-m-3\.5 max-md:p-3\.5/g) ?? []).length, 2, "both checkboxes get a larger hit area");
});

test("row, rule and template actions are visible on touch and keyboard focus", () => {
	assert.match(line("src/components/messages/message-list-row-actions.tsx", "right-2 top-1/2"), /max-md:opacity-100 max-md:pointer-events-auto/);
	assert.match(line("src/components/messages/message-list-row-actions.tsx", "right-6 top-1/2"), /max-md:opacity-100 max-md:pointer-events-auto/);
	assert.match(line("src/components/settings/inbox-rules.tsx", "opacity-0"), /max-md:opacity-100/);
	assert.match(line("src/components/compose/template-menu.tsx", "opacity-0"), /max-md:opacity-100/);
	assert.match(line("src/components/mailbox-selector.tsx", "opacity-0"), /max-md:opacity-100/);
});

test("reduced motion disables the sheet animations and grid transitions", () => {
	const css = read("src/app/globals.css");
	assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*{[^@]*\.compose-sheet[^@]*transition: none/);
	assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*{[^@]*\.slide-sheet\[data-state="open"\][^@]*animation: none/);
	for (const path of ["src/app/(dashboard)/layout.tsx", "src/app/(settings)/layout.tsx", "src/app/(admin)/layout.tsx"]) {
		assert.match(line(path, "transition-[grid-template-columns]"), /motion-reduce:transition-none/, path);
	}
});

test("safe-area padding on drawer, phone search and section nav", () => {
	assert.match(line("src/components/sidebar-aside.tsx", "fixed inset-y-0 left-0"), /pt-\[env\(safe-area-inset-top\)\].*md:pt-0/);
	assert.match(line("src/components/header-search.tsx", "max-md:fixed"), /safe-area-inset-top/);
	assert.match(line("src/components/section-nav-sheet.tsx", "fixed bottom-"), /bottom-\[max\(1rem,env\(safe-area-inset-bottom\)\)\]/);
});

test("contrast: no neutral-400 text on login, no sub-12px badge text, no fixed light-blue card", () => {
	assert.ok(!/text-neutral-400/.test(read("src/app/(auth)/login/login-client.tsx")));
	assert.ok(!/text-\[9px\]/.test(read("src/components/ui/badge.tsx")));
	for (const path of ["src/components/message-invite-card.tsx", "src/components/messages/message-details-panel.tsx", "src/components/sidebar-footer.tsx", "src/components/messages/sender-check-notice.tsx"]) {
		assert.ok(!/text-\[(9|10|11)px\]/.test(read(path)), `${path} has sub-12px text`);
	}
	assert.ok(!read("src/components/message-invite-card.tsx").includes("#f0f4f8"));
});

test("compose and the mobile drawer trap focus", () => {
	assert.match(read("src/components/compose/compose-form.tsx"), /useFocusTrap\(formRef/);
	assert.match(read("src/components/sidebar-aside.tsx"), /useFocusTrap\(/);
});
