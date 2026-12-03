// Activity journal ("Faoliyat jurnali"), part 2 contract of 2026-12-03 §4:
// one journal for every user (clients too), filtered on the server by
// section, object, action, dates and a search; an object's full history; an
// Excel export with the same filters; the organization owner's view of a
// member and the staff view of a user. Titles, descriptions and changes
// come ready in Uzbek and are shown as they are; users never get an IP.
import { asArr, asDict, asNum, asStr, http, httpBlobNamed } from "@/lib/http";
import { normActivity, type ActivityEntry, type ActivityObject } from "./backend";

export type ActivityScope = { kind: "me" } | { kind: "member"; orgId: string; memberId: string } | { kind: "admin"; userId: string };
export type ActivityFilter = { section?: string; objectType?: string; objectId?: string; action?: string; from?: string; to?: string; q?: string };
export type ActivityPage = { items: ActivityEntry[]; hasMore: boolean; nextOffset: number };
export type ActivitySection = { key: string; label: string; count: number };

const enc = encodeURIComponent;

export function activityBase(scope: ActivityScope): string {
  if (scope.kind === "member") return `/organizations/${enc(scope.orgId)}/members/${enc(scope.memberId)}/activity`;
  if (scope.kind === "admin") return `/admin/users/${enc(scope.userId)}/activity`;
  return "/users/me/activity";
}

/** The filters as the backend's query keys; empty values are left out. */
export function activityQuery(f: ActivityFilter, extra: Record<string, number> = {}): string {
  const qs = new URLSearchParams();
  const put = (k: string, v: string | undefined) => {
    const x = (v ?? "").trim();
    if (x) qs.set(k, x);
  };
  put("section", f.section);
  put("object_type", f.objectType);
  put("object_id", f.objectId);
  put("action", f.action);
  put("from", f.from);
  put("to", f.to);
  put("q", f.q);
  for (const [k, v] of Object.entries(extra)) qs.set(k, String(v));
  const s = qs.toString();
  return s ? `?${s}` : "";
}

export function activityPageOf(raw: unknown, offset: number): ActivityPage {
  const d = asDict(raw);
  const list = Array.isArray(raw) ? raw : asArr(d.items ?? d.data ?? d.logs);
  const items = list.map(normActivity);
  const hasMore = d.has_more === true;
  const next = d.next_offset;
  const nextOffset = typeof next === "number" && Number.isFinite(next) && next > offset ? next : offset + items.length;
  return { items, hasMore, nextOffset };
}

export async function listActivity(scope: ActivityScope, f: ActivityFilter, offset = 0, limit = 50, signal?: AbortSignal): Promise<ActivityPage> {
  const lim = Math.min(200, Math.max(1, Math.floor(limit)));
  const off = Math.max(0, Math.floor(offset));
  return activityPageOf(await http(`${activityBase(scope)}${activityQuery(f, { limit: lim, offset: off })}`, { signal }), off);
}

/** GET /users/me/activity/sections: the filter chips with their counts. */
export function activitySectionsOf(raw: unknown): { items: ActivitySection[]; total: number } {
  const d = asDict(raw);
  const items = asArr(Array.isArray(raw) ? raw : d.items)
    .map((x) => {
      const s = asDict(x);
      return { key: asStr(s.key), label: asStr(s.label) || asStr(s.key), count: asNum(s.count) };
    })
    .filter((s) => s.key);
  return { items, total: asNum(d.total) || items.reduce((n, s) => n + s.count, 0) };
}
export async function listActivitySections(signal?: AbortSignal): Promise<{ items: ActivitySection[]; total: number }> {
  return activitySectionsOf(await http("/users/me/activity/sections", { signal }));
}

/** GET /users/me/activity/objects/{type}/{id}: one object's history, oldest first. */
export type ObjectHistory = { object: ActivityObject | null; items: ActivityEntry[]; hasMore: boolean };
export function objectHistoryOf(raw: unknown): ObjectHistory {
  const d = asDict(raw);
  const items = asArr(Array.isArray(raw) ? raw : d.items).map(normActivity);
  const o = asDict(d.object);
  const object = asStr(o.type) || asStr(o.label) ? { type: asStr(o.type), typeLabel: asStr(o.type_label), id: asStr(o.id), label: asStr(o.label) } : (items.find((i) => i.object)?.object ?? null);
  return { object, items, hasMore: d.has_more === true };
}
export async function getObjectHistory(type: string, id: string, signal?: AbortSignal): Promise<ObjectHistory> {
  return objectHistoryOf(await http(`/users/me/activity/objects/${enc(type)}/${enc(id)}`, { signal }));
}

/** The Excel file of the journal with the filters now applied. */
export async function exportActivity(scope: ActivityScope, f: ActivityFilter): Promise<{ blob: Blob; name: string }> {
  return httpBlobNamed(`${activityBase(scope)}/export.xlsx${activityQuery(f)}`);
}

/** "Label: before → after", from the ready Uzbek values (never the *_raw ones). */
export function changeLine(c: { label: string; field: string; before: unknown; after: unknown }, text: (v: unknown) => string): string {
  return `${c.label || c.field}: ${text(c.before)} → ${text(c.after)}`;
}

// Object types that have a history page: orders, files and services
// (§4.3), plus whatever else the backend names; the route is
// /objects/{type}/{id} under each cabinet's own history page.
export const HISTORY_TYPES = ["order", "service_order", "workspace_file", "file", "service"] as const;
export const hasObjectHistory = (type: string) => (HISTORY_TYPES as readonly string[]).includes(type);
