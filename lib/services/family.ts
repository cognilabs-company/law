import { asArr, asDict, asNum, asStr, http } from "@/lib/http";

// Family plans (guide 2026-12-26): the plan's owner adds a relative with a
// proof of kinship; a relative with their own account accepts first, then the
// one assigned reviewer decides. Replaces the old /clients/me/family-members.

export const RELATIONS = ["spouse", "father", "mother", "child"] as const;
export type Relation = (typeof RELATIONS)[number];
export const FAMILY_STATUSES = ["invited", "review", "approved", "declined", "rejected", "removed"] as const;
export type FamilyStatus = (typeof FAMILY_STATUSES)[number];
export const OPEN_STATUSES: readonly string[] = ["invited", "review", "approved"];
export const PROOF_OF: Record<Relation, string> = {
  father: "own_birth_certificate",
  mother: "own_birth_certificate",
  spouse: "marriage_certificate",
  child: "child_birth_certificate",
};

export type FamilyMember = {
  id: string;
  firstName: string;
  lastName: string;
  middleName: string;
  birthDate: string;
  relation: Relation | "";
  phone: string;
  status: FamilyStatus | "";
  // Has access right now (the plan is active and covers this relation).
  covered: boolean;
  reason: string;
};
export type FamilyInvitation = { id: string; owner: string; relation: Relation | ""; status: FamilyStatus | ""; covered: boolean };
export type Family = { allowed: Relation[]; members: FamilyMember[]; invitations: FamilyInvitation[]; cooldownDays: number };
export type FamilyReview = FamilyMember & { proofId: string; ownerName: string };

const one = <T extends string>(all: readonly T[], v: unknown): T | "" => all.find((x) => x === v) ?? "";

export function normMember(raw: unknown): FamilyMember {
  const d = asDict(raw);
  return {
    id: asStr(d.id),
    firstName: asStr(d.first_name),
    lastName: asStr(d.last_name),
    middleName: asStr(d.middle_name),
    birthDate: asStr(d.birth_date).slice(0, 10),
    relation: one(RELATIONS, d.relation),
    phone: asStr(d.phone),
    status: one(FAMILY_STATUSES, d.status),
    covered: d.covered === true,
    reason: asStr(d.reason).trim(),
  };
}

export const memberName = (m: Pick<FamilyMember, "firstName" | "lastName" | "middleName">): string => [m.lastName, m.firstName, m.middleName].filter(Boolean).join(" ");

export async function getFamily(signal?: AbortSignal): Promise<Family> {
  const d = asDict(await http("/clients/me/family", { signal }));
  const allowed = asArr(d.allowed_relations);
  return {
    allowed: RELATIONS.filter((r) => allowed.includes(r)),
    members: asArr(d.members).map(normMember).filter((m) => m.id),
    invitations: asArr(d.invitations)
      .map((x) => {
        const i = asDict(x);
        return { id: asStr(i.id), owner: asStr(i.owner), relation: one(RELATIONS, i.relation), status: one(FAMILY_STATUSES, i.status), covered: i.covered === true };
      })
      .filter((i) => i.id),
    cooldownDays: asNum(d.cooldown_days),
  };
}

export type RelativeInput = { firstName: string; lastName: string; middleName: string; birthDate: string; relation: Relation; phone: string; proofId: string };

export async function addRelative(i: RelativeInput): Promise<FamilyMember> {
  return normMember(
    await http("/clients/me/family", {
      method: "POST",
      body: JSON.stringify({ first_name: i.firstName.trim(), last_name: i.lastName.trim(), middle_name: i.middleName.trim(), birth_date: i.birthDate, relation: i.relation, phone: i.phone, proof_id: i.proofId }),
    }),
  );
}

export type FamilyAction = "accept" | "decline" | "remove" | "approve" | "reject";
export async function decideFamily(id: string, action: FamilyAction, opts: { reason?: string; exception?: boolean } = {}): Promise<void> {
  await http(`/family/${encodeURIComponent(id)}/decision`, { method: "POST", body: JSON.stringify({ action, reason: (opts.reason ?? "").trim(), exception: opts.exception === true }) });
}

// The backend counts age by Tashkent's day.
export function ageOn(birthDate: string, now = Date.now()): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthDate);
  if (!m) return null;
  const today = new Date(now + 5 * 3600_000).toISOString().slice(0, 10);
  if (birthDate > today) return -1;
  const [y, mo, d] = today.split("-").map(Number);
  return y - Number(m[1]) - (mo < Number(m[2]) || (mo === Number(m[2]) && d < Number(m[3])) ? 1 : 0);
}

// Only a child under 18 may be added without an account of their own.
export const phoneOptional = (relation: string, birthDate: string): boolean => {
  const age = ageOn(birthDate);
  return relation === "child" && age !== null && age >= 0 && age < 18;
};

export async function listFamilyReviews(signal?: AbortSignal): Promise<FamilyReview[]> {
  return asArr(await http("/call-center/family", { signal }))
    .map((x) => ({ ...normMember(x), proofId: asStr(asDict(x).proof_id), ownerName: asStr(asDict(x).owner_name) }))
    .filter((x) => x.id);
}
