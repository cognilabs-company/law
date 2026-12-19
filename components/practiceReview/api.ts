import { asArr, asDict, asNum, asStr, http } from "@/lib/http";

export const REVIEW_KEYS = ["criminal", "administrative", "civil", "economic"] as const;
export type ReviewKey = (typeof REVIEW_KEYS)[number];
export type Decision = "approved" | "rejected";

export type PracticeReview = {
  userId: string;
  name: string;
  role: string;
  directions: string[];
  approved: string[];
  rejected: string[];
  specialties: string[];
  sos: boolean;
  revision: number;
};

const strs = (v: unknown): string[] => {
  const seen = new Set<string>();
  for (const x of asArr(v)) {
    const s = asStr(x).trim();
    if (s) seen.add(s);
  }
  return [...seen];
};

function reviewOf(raw: unknown): PracticeReview | null {
  const d = asDict(raw);
  const id = d.user_id;
  if (id === null || id === undefined || id === "") return null;
  return {
    userId: String(id),
    name: asStr(d.name),
    role: asStr(d.role),
    directions: strs(d.directions),
    approved: strs(d.approved),
    rejected: strs(d.rejected),
    specialties: strs(d.specialties),
    sos: d.sos === true,
    revision: asNum(d.revision, 0),
  };
}

export async function getReviews(signal?: AbortSignal): Promise<PracticeReview[]> {
  const raw = await http("/workspace/practice/reviews", { signal });
  const list = Array.isArray(raw) ? raw : asArr(asDict(raw).items);
  return list.map(reviewOf).filter((r): r is PracticeReview => !!r);
}

export async function putReview(r: PracticeReview, decisions: Record<string, Decision>): Promise<void> {
  const approved = r.directions.filter((k) => decisions[k] === "approved");
  const rejected = r.directions.filter((k) => decisions[k] === "rejected");
  await http(`/workspace/practice/reviews/${encodeURIComponent(r.userId)}`, {
    method: "PUT",
    body: JSON.stringify({ approved, rejected, revision: r.revision }),
  });
}

export const initialDecisions = (r: PracticeReview): Record<string, Decision> => {
  const out: Record<string, Decision> = {};
  for (const k of r.directions) {
    if (r.approved.includes(k)) out[k] = "approved";
    else if (r.rejected.includes(k)) out[k] = "rejected";
  }
  return out;
};

export const pendingCount = (r: PracticeReview): number =>
  r.directions.filter((k) => !r.approved.includes(k) && !r.rejected.includes(k)).length;
