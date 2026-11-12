// New-mail alerts to a Discord channel through a bot (POST /channels/{id}/messages, Authorization: Bot …).
// Off unless both DISCORD_BOT_TOKEN and DISCORD_MAIL_CHANNEL_ID are set. Sender and subject only, never the body.
// Never throws: an alert must not fail or retry the inbound job.

type DiscordEnv = { DISCORD_BOT_TOKEN?: string; DISCORD_MAIL_CHANNEL_ID?: string };

export type NewMailAlert = { to: string; from: string; fromName?: string | null; subject?: string | null };

// Mail text is untrusted: one line, capped, markdown and links escaped. Pings are stopped by allowed_mentions.
function clean(value: string | null | undefined, max: number): string {
	const text = String(value ?? "").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
	const capped = text.length > max ? `${text.slice(0, max - 1)}…` : text;
	return capped.replace(/[`*_~|>\\[\]()<]/g, (c) => `\\${c}`);
}

export function formatNewMailAlert(mail: NewMailAlert): string {
	const sender = mail.fromName ? `${clean(mail.fromName, 80)} (${clean(mail.from, 200)})` : clean(mail.from, 200);
	const subject = clean(mail.subject, 200) || "(no subject)";
	return `📧 New email to ${clean(mail.to, 200)}\nFrom: ${sender}\nSubject: ${subject}`;
}

export async function notifyDiscordNewMail(env: DiscordEnv, mail: NewMailAlert, fetchImpl: typeof fetch = fetch): Promise<boolean> {
	const token = env.DISCORD_BOT_TOKEN;
	const channel = env.DISCORD_MAIL_CHANNEL_ID;
	if (!token || !channel || !/^\d{5,25}$/.test(channel)) return false;
	try {
		const res = await fetchImpl(`https://discord.com/api/v10/channels/${channel}/messages`, {
			method: "POST",
			headers: {
				authorization: `Bot ${token}`,
				"content-type": "application/json",
				"user-agent": "DiscordBot (https://github.com/lilly-logic-labs/mailflare, 1.0)",
			},
			body: JSON.stringify({ content: formatNewMailAlert(mail).slice(0, 1900), allowed_mentions: { parse: [] } }),
			signal: AbortSignal.timeout(5000),
		});
		if (!res.ok) console.error(`Discord new-mail alert failed: ${res.status}`);
		return res.ok;
	} catch (error) {
		console.error("Discord new-mail alert failed", error instanceof Error ? error.message : error);
		return false;
	}
}
