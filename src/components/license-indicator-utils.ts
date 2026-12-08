import { authFetch } from "@/lib/auth/client";
import type { LicenseStatus } from "@/lib/licenses/types";
import type { LicenseIndicatorResponse } from "./license-indicator-types";

export async function loadLicenseIndicatorStatus() {
	try {
		const response = await authFetch("/api/licenses", { redirectOnUnauthorized: false });
		if (!response.ok) return null;
		const data = (await response.json()) as LicenseIndicatorResponse;
		return data.license ?? null;
	} catch {
		return null;
	}
}

/** Only a licence that is broken needs a nudge; a never-activated community licence shows no upgrade pill. */
export function shouldShowLicenseIndicator(license: Pick<LicenseStatus, "state" | "active"> | null): boolean {
	if (!license || license.active) return false;
	return license.state === "invalid" || license.state === "expired" || license.state === "deactivated";
}
