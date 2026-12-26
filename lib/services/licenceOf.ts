import { listLicenseQueue, type LicenseRecord } from "@/lib/services/advocatePractice";

// The certificate checks are listed for everyone at once, oldest first, with
// no filter by person (GET /call-center/marketplace/advocate-licenses): the
// newest one of this advocate is looked up page by page. null: none was sent.
const PAGE = 200;
const PAGES = 10;
export async function findLicenceOf(userId: string, signal?: AbortSignal): Promise<LicenseRecord | null> {
  let hit: LicenseRecord | null = null;
  for (let n = 0; n < PAGES; n++) {
    const page = await listLicenseQueue({ status: "", limit: PAGE, offset: n * PAGE }, signal);
    for (const r of page.items) if (r.sellerUserId === userId && (!hit || r.submittedAt >= hit.submittedAt)) hit = r;
    if (!page.items.length || (n + 1) * PAGE >= page.total) break;
  }
  return hit;
}

// A verified certificate counts for a year from the day it was verified
// (compliance_deadlines.py license_current); orders stop after that.
export function licenceUntil(verifiedAt: string): string {
  const ms = Date.parse(verifiedAt);
  return Number.isFinite(ms) ? new Date(ms + 365 * 86_400_000).toISOString() : "";
}
