import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { requireUser } from "@/lib/auth/cookies";
import { getEnv } from "@/lib/cloudflare";
import { BlockDomainError, blockContact, blockSenderDomain } from "@/lib/contacts/service";
import { normalizeEmailAddress } from "@/lib/email/address";
import { getMailboxAccessLevel } from "@/lib/mailboxes/access";
import type { BlockContactRequest } from "./types";
import { readJsonObject } from "@/lib/http/request";
import { addressesSeenInMailbox } from "../utils";

export async function POST(request: Request) {
	const env = getEnv();
	const user = await requireUser(env, request);
	const body = await readJsonObject<BlockContactRequest>(request);
	if (!body) return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
	if (!body.mailboxId || !body.address?.trim()) {
		return NextResponse.json({ error: "Mailbox and contact are required" }, { status: 400 });
	}

	const db = getDb(env);
	const access = await getMailboxAccessLevel(db, user, body.mailboxId);
	if (!access?.canManage) {
		return NextResponse.json({ error: "Mailbox not found" }, { status: 404 });
	}
	const email = normalizeEmailAddress(body.address);
	if (!access.isOwner && !(await addressesSeenInMailbox(db, access.mailbox.id, [email], user.id)).has(email)) {
		return NextResponse.json({ error: "Contact not found" }, { status: 404 });
	}

	const target = {
		userId: access.mailbox.userId,
		mailboxId: access.mailbox.id,
		domainId: access.mailbox.domainId,
		address: body.address,
	};
	if (body.scope === "domain") {
		try {
			return NextResponse.json({ domain: await blockSenderDomain(env, target) });
		} catch (error) {
			if (error instanceof BlockDomainError) return NextResponse.json({ error: "Could not block domain", code: error.code }, { status: 400 });
			throw error;
		}
	}
	const contact = await blockContact(env, target);
	return NextResponse.json({ contact });
}
