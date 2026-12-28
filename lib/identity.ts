import { ApiError, errorCode, http, MYID_REQUIRED } from "./http";

// Who the account's owner is, as the server says it (MyID guides 0256685 and
// 9b3a5bd): GET /auth/me and GET /clients/me carry the flags, and
// GET /identity/profile the private details. The flags live in memory and the
// details only while their dialog is open: neither reaches a storage, a URL,
// analytics or the server-rendered page.

export type MyIdAction = "optional" | "required" | "none" | "";

export type Identity = {
  // true only for a production MyID check of this account.
  verified: boolean;
  verifiedAt: string;
  // What the account is asked to do; "" when the server did not say.
  action: MyIdAction;
};

type Dict = Record<string, unknown>;
const dict = (v: unknown): Dict => (v && typeof v === "object" && !Array.isArray(v) ? (v as Dict) : {});
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");

const ACTIONS: readonly string[] = ["optional", "required", "none"];

export function identityOf(v: unknown): Identity {
  const d = dict(v);
  const action = text(d.myid_action);
  return {
    verified: d.identity_verified === true && text(d.identity_provider).toLowerCase() === "myid",
    verifiedAt: text(d.identity_verified_at),
    action: ACTIONS.includes(action) ? (action as MyIdAction) : "",
  };
}

// An advocate or lawyer who has to pass MyID before the professional setup.
export const mustVerify = (i: Identity | null | undefined): boolean => !!i && i.action === "required" && !i.verified;

const CODE_LOCKED = "myid_name_locked";
export const isMyIdRequired = (e: unknown): boolean => e instanceof ApiError && errorCode(e) === MYID_REQUIRED;
export const isNameLocked = (e: unknown): boolean => e instanceof ApiError && e.status === 409 && errorCode(e) === CODE_LOCKED;

// ── The private details ───────────────────────────────────────────
export const PERSONAL_KEYS = ["last_name", "first_name", "middle_name", "birth_date", "birth_place", "birth_country", "citizenship", "nationality", "gender", "pinfl_masked"] as const;
export const DOCUMENT_KEYS = ["doc_type", "pass_data_masked", "issued_by", "issued_date", "expiry_date"] as const;
export const REGISTRATION_KEYS = ["country", "region", "district", "mfy", "address", "registration_date"] as const;
export type PersonalKey = (typeof PERSONAL_KEYS)[number];
export type DocumentKey = (typeof DOCUMENT_KEYS)[number];
export type RegistrationKey = (typeof REGISTRATION_KEYS)[number];
export type Rows<K extends string> = { key: K; value: string }[];

export type IdentityDetails = { personal: Rows<PersonalKey>; document: Rows<DocumentKey>; registration: Rows<RegistrationKey> };
export type IdentityProfile = { identity: Identity; details: IdentityDetails | null };

// Fields that are words: a bare number in one is the register's own code,
// which is never shown and never guessed at.
const WORDS = new Set<string>(["birth_place", "birth_country", "citizenship", "nationality", "doc_type", "country", "region", "district", "mfy"]);

// Only what was sent, exactly as it was sent (a masked number stays masked).
function rows<K extends string>(v: unknown, keys: readonly K[]): Rows<K> {
  const d = dict(v);
  return keys.flatMap((key) => {
    const value = text(d[key]);
    return value && !(WORDS.has(key) && /^\d+$/.test(value)) ? [{ key, value }] : [];
  });
}

export function identityProfileOf(v: unknown): IdentityProfile {
  const d = dict(v);
  const identity = identityOf(d);
  const p = d.profile && typeof d.profile === "object" ? dict(d.profile) : null;
  return {
    identity,
    details: identity.verified && p ? { personal: rows(p, PERSONAL_KEYS), document: rows(p.document, DOCUMENT_KEYS), registration: rows(p.registration, REGISTRATION_KEYS) } : null,
  };
}

export async function getIdentityProfile(signal?: AbortSignal): Promise<IdentityProfile> {
  return identityProfileOf(await http("/identity/profile", { cache: "no-store", signal }));
}

// "1990-02-01" is a day, not a moment: it is never moved by a time zone.
export function plainDate(value: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(value);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : value;
}

// The moment of the check, on Tashkent's clock whatever the computer's is.
export function tashkentTime(value: string): string {
  const at = new Date(value);
  if (!value || Number.isNaN(at.getTime())) return "";
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Tashkent", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at).map((x) => [x.type, x.value]),
  );
  return `${p.day}.${p.month}.${p.year}, ${p.hour}:${p.minute}`;
}

// The two sexes the site has words for; any other code is not guessed.
export function genderKey(value: string): "male" | "female" | "" {
  const v = value.toLowerCase();
  return v === "male" || v === "erkak" ? "male" : v === "female" || v === "ayol" ? "female" : "";
}
