// Every inbound email, posted whole to a Discord channel through a bot (POST /channels/{id}/messages,
// Authorization: Bot …). Off unless both DISCORD_BOT_TOKEN and DISCORD_MAIL_CHANNEL_ID are set.
// Headers and body go in the message; a long body goes as email.txt, and attachments ride along up to
// Discord's upload limit. Silent posts (`silent`) are sent with SUPPRESS_NOTIFICATIONS. Never throws: a post must not fail or retry the inbound job.
import type { AttachmentContent } from "@/lib/email/attachment-types";

type DiscordEnv = { DISCORD_BOT_TOKEN?: string; DISCORD_MAIL_CHANNEL_ID?: string };

export type MailForDiscord = {
	envelopeTo: string;
	from: string | null;
	fromName?: string | null;
	to?: string | null;
	cc?: string | null;
	replyTo?: string | null;
	date?: Date | null;
	subject: string | null;
	text: string | null;
	html: string | null;
	attachments?: AttachmentContent[];
	/** Shown under the headers, e.g. why the mail was not stored. */
	note?: string | null;
	/** Post without a notification (Discord SUPPRESS_NOTIFICATIONS); the message is still posted. */
	silent?: boolean;
};

// Discord message flag: the post shows without pinging or notifying (@silent).
const SUPPRESS_NOTIFICATIONS = 1 << 12;
const MESSAGE_MAX = 2000;
const FILES_MAX = 10;
const UPLOAD_MAX = 9 * 1024 * 1024; // bot uploads cap at 10 MB per message; keep headroom for email.txt

// Header values are untrusted: one line, capped, markdown and [masked](links) escaped. Pings are stopped by allowed_mentions.
function line(value: string | null | undefined, max: number): string {
	const text = String(value ?? "").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
	const capped = text.length > max ? `${text.slice(0, max - 1)}…` : text;
	return capped.replace(/[`*_~|\\[\]]/g, (c) => `\\${c}`);
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };

/** The body as plain text: the text part, else the HTML with tags turned into line breaks. */
export function plainBody(text: string | null, html: string | null): string {
	if (text && text.trim()) return text.replace(/\r\n?/g, "\n").trim();
	if (!html) return "";
	return html
		.replace(/<(script|style|head)[^>]*>[\s\S]*?<\/\1>/gi, "")
		.replace(/<br\s*\/?>/gi, "\n")
		.replace(/<\/(p|div|li|tr|h[1-6]|blockquote)>/gi, "\n")
		.replace(/<[^>]+>/g, "")
		.replace(/&(#39|[a-z]+);/gi, (m, e) => ENTITIES[e.toLowerCase()] ?? m)
		.replace(/[ \t]+\n/g, "\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}

export function mailHeader(mail: MailForDiscord): string {
	const from = mail.fromName ? `${line(mail.fromName, 80)} (${line(mail.from, 200)})` : line(mail.from, 200) || "(unknown sender)";
	const rows = [
		`📧 **New email to ${line(mail.envelopeTo, 200)}**`,
		`From: ${from}`,
		mail.to ? `To: ${line(mail.to, 300)}` : "",
		mail.cc ? `Cc: ${line(mail.cc, 300)}` : "",
		mail.replyTo ? `Reply-To: ${line(mail.replyTo, 200)}` : "",
		mail.date ? `Date: ${mail.date.toISOString()}` : "",
		`Subject: ${line(mail.subject, 250) || "(no subject)"}`,
		mail.note ? `⚠️ ${line(mail.note, 300)}` : "",
	];
	return rows.filter(Boolean).join("\n");
}

// The body sits in a code block, so it shows as written and cannot render links or markdown.
const fence = (s: string) => "```\n" + s.replace(/```/g, "'''") + "\n```";

export type DiscordMailPost = { content: string; files: Array<{ name: string; type: string; data: ArrayBuffer | string }>; skipped: string[] };

export function buildMailPost(mail: MailForDiscord): DiscordMailPost {
	const header = mailHeader(mail);
	const body = plainBody(mail.text, mail.html);
	const files: DiscordMailPost["files"] = [];
	const skipped: string[] = [];
	let content: string;
	const whole = body ? `${header}\n${fence(body)}` : `${header}\n(empty body)`;
	if (whole.length <= MESSAGE_MAX - 100) {
		content = whole;
	} else {
		const room = Math.max(200, MESSAGE_MAX - header.length - 200);
		content = `${header}\n${fence(`${body.slice(0, room)}…`)}\nFull text in email.txt.`;
		files.push({ name: "email.txt", type: "text/plain;charset=utf-8", data: body });
	}
	let used = files.reduce((n, f) => n + (typeof f.data === "string" ? new TextEncoder().encode(f.data).byteLength : f.data.byteLength), 0);
	for (const a of mail.attachments ?? []) {
		const size = a.content.byteLength;
		const name = (a.filename || "attachment").replace(/[^\w.\- ]+/g, "_").slice(0, 100) || "attachment";
		if (files.length >= FILES_MAX || used + size > UPLOAD_MAX) { skipped.push(name); continue; }
		files.push({ name, type: a.type || "application/octet-stream", data: a.content });
		used += size;
	}
	if (skipped.length) content += `\nNot attached (too large for Discord): ${line(skipped.join(", "), 300)}`;
	return { content: content.slice(0, MESSAGE_MAX), files, skipped };
}

export async function postMailToDiscord(env: DiscordEnv, mail: MailForDiscord, fetchImpl: typeof fetch = fetch): Promise<boolean> {
	const token = env.DISCORD_BOT_TOKEN;
	const channel = env.DISCORD_MAIL_CHANNEL_ID;
	if (!token || !channel || !/^\d{5,25}$/.test(channel)) return false;
	try {
		const post = buildMailPost(mail);
		const payload = {
			content: post.content,
			allowed_mentions: { parse: [] },
			attachments: post.files.map((f, id) => ({ id, filename: f.name })),
			...(mail.silent ? { flags: SUPPRESS_NOTIFICATIONS } : {}),
		};
		const form = new FormData();
		form.append("payload_json", JSON.stringify(payload));
		post.files.forEach((f, i) => form.append(`files[${i}]`, new Blob([f.data], { type: f.type }), f.name));
		const res = await fetchImpl(`https://discord.com/api/v10/channels/${channel}/messages`, {
			method: "POST",
			headers: { authorization: `Bot ${token}`, "user-agent": "DiscordBot (https://github.com/lilly-logic-labs/mailflare, 1.0)" },
			body: form,
			signal: AbortSignal.timeout(15000),
		});
		if (!res.ok) console.error(`Discord mail post failed: ${res.status}`);
		return res.ok;
	} catch (error) {
		console.error("Discord mail post failed", error instanceof Error ? error.message : error);
		return false;
	}
}
