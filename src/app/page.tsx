import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/cookies";
import { getEnv } from "@/lib/cloudflare";

export const dynamic = "force-dynamic";

/** Personal instance: no public landing page. Signed-in users go to the inbox, everyone else to log in. */
export default async function HomePage() {
	// A session lookup failure must not take down the entry point.
	const sessionUser = await getCurrentUser(getEnv()).catch(() => null);
	redirect(sessionUser && !sessionUser.disabled ? "/inbox" : "/login");
}
