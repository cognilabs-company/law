// Internal legal documents (2026-12-21 web guide §12) and the routing of
// clients' document requests (§6). An internal text is the company's own
// record: nothing here changes an offer clients have already been shown.
import { asArr, asDict, asStr, http } from "@/lib/http";

export const DOC_KINDS = ["offer", "contract", "application", "integration", "other"] as const;
export type DocKind = (typeof DOC_KINDS)[number];
export const DOC_STATES = ["draft", "review", "published", "archived"] as const;
export type DocState = (typeof DOC_STATES)[number];
export const TITLE_MAX = 250;
export const BODY_MAX = 300_000;

export type DocVersion = { revision: number; title: string; body: string; author: string; at: string; status: DocState; restoredFrom: number | null };
export type InternalDoc = DocVersion & { id: string; kind: DocKind; updatedAt: string; versions: DocVersion[] };

const stateOf = (v: unknown): DocState => ((DOC_STATES as readonly string[]).includes(asStr(v)) ? (asStr(v) as DocState) : "draft");
const whole = (v: unknown) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : null);
function versionOf(raw: unknown): DocVersion {
  const d = asDict(raw);
  return { revision: whole(d.revision) ?? 1, title: asStr(d.title), body: asStr(d.body), author: asStr(d.author), at: asStr(d.created_at), status: stateOf(d.status), restoredFrom: whole(d.restored_from) };
}
export function docOf(raw: unknown): InternalDoc {
  const d = asDict(raw);
  const kind = asStr(d.kind);
  return { ...versionOf(d), id: asStr(d.id), kind: (DOC_KINDS as readonly string[]).includes(kind) ? (kind as DocKind) : "other", updatedAt: asStr(d.updated_at), versions: asArr(d.versions).map(versionOf) };
}
export async function getDocs(signal?: AbortSignal): Promise<InternalDoc[]> {
  return asArr(await http("/workspace/documents", { signal })).map(docOf).filter((d) => d.id);
}
export async function createDoc(kind: DocKind, title: string, body: string): Promise<InternalDoc> {
  return docOf(await http("/workspace/documents", { method: "POST", body: JSON.stringify({ kind, title, body }) }));
}
export type DocEdit = { revision: number; title: string; body: string; status: DocState; restore?: number };
export async function saveDoc(id: string, e: DocEdit): Promise<InternalDoc> {
  const { restore, ...rest } = e;
  return docOf(await http(`/workspace/documents/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(restore ? { ...rest, restore_revision: restore } : rest) }));
}

// ── What may be done next ───────────────────────────────────────────────
// Writing needs workspace.legal, publishing workspace.publish. A published
// text goes back to a draft before anyone changes it.
export type DocMove = "submit" | "return" | "publish" | "unpublish" | "archive" | "reopen";
export const MOVE_TO: Record<DocMove, DocState> = { submit: "review", return: "draft", publish: "published", unpublish: "draft", archive: "archived", reopen: "draft" };
export function movesOf(status: DocState, legal: boolean, publish: boolean): DocMove[] {
  const out: DocMove[] = [];
  if (status === "draft" && legal) out.push("submit");
  if (status === "review" && publish) out.push("publish");
  if (status === "review" && (legal || publish)) out.push("return");
  if (status === "published" && publish) out.push("unpublish");
  if (status === "archived" && legal) out.push("reopen");
  if (status !== "archived" && publish) out.push("archive");
  return out;
}

// ── Two texts side by side ──────────────────────────────────────────────
export type DiffRow = { left: string | null; right: string | null; same: boolean };
const CELLS_MAX = 4_000_000;
export function sideBySide(a: string, b: string): DiffRow[] {
  const x = a.split("\n");
  const y = b.split("\n");
  let head = 0;
  while (head < x.length && head < y.length && x[head] === y[head]) head += 1;
  let tail = 0;
  while (tail < x.length - head && tail < y.length - head && x[x.length - 1 - tail] === y[y.length - 1 - tail]) tail += 1;
  const p = x.slice(head, x.length - tail);
  const q = y.slice(head, y.length - tail);
  const rows: DiffRow[] = x.slice(0, head).map((s) => ({ left: s, right: s, same: true }));
  // Removed and added lines of one place stand next to each other.
  let out: string[] = [];
  let into: string[] = [];
  const flush = () => {
    for (let i = 0; i < Math.max(out.length, into.length); i += 1) rows.push({ left: out[i] ?? null, right: into[i] ?? null, same: false });
    out = [];
    into = [];
  };
  if ((p.length + 1) * (q.length + 1) > CELLS_MAX) {
    out = p;
    into = q;
  } else {
    const w = q.length + 1;
    const len = new Uint16Array((p.length + 1) * w);
    for (let i = p.length - 1; i >= 0; i -= 1) for (let j = q.length - 1; j >= 0; j -= 1) len[i * w + j] = p[i] === q[j] ? len[(i + 1) * w + j + 1] + 1 : Math.max(len[(i + 1) * w + j], len[i * w + j + 1]);
    let i = 0;
    let j = 0;
    while (i < p.length || j < q.length) {
      if (i < p.length && j < q.length && p[i] === q[j]) {
        flush();
        rows.push({ left: p[i], right: q[j], same: true });
        i += 1;
        j += 1;
      } else if (j >= q.length || (i < p.length && len[(i + 1) * w + j] >= len[i * w + j + 1])) out.push(p[i++]);
      else into.push(q[j++]);
    }
  }
  flush();
  for (const s of x.slice(x.length - tail)) rows.push({ left: s, right: s, same: true });
  return rows;
}

// ── Clients' document requests with no practice area ────────────────────
export const ROUTE_FIELDS = ["civil", "economic", "administrative", "criminal"] as const;
export type RouteField = (typeof ROUTE_FIELDS)[number];
export type Unrouted = { id: string; title: string; kind: string; need: string; at: string; revision: number };
export type Routing = { items: Unrouted[]; specialties: string[] };
// Criminal and administrative papers always go to advocates only.
export const alwaysProcedural = (f: string) => f === "criminal" || f === "administrative";

export function routingOf(raw: unknown): Routing {
  const d = asDict(raw);
  return {
    items: asArr(d.items)
      .map((v) => {
        const x = asDict(v);
        return { id: asStr(x.id), title: asStr(x.title), kind: asStr(x.kind), need: asStr(x.need), at: asStr(x.created_at), revision: Number(x.revision) || 0 };
      })
      .filter((x) => x.id),
    specialties: asArr(d.specialties).map((x) => asStr(x)).filter(Boolean),
  };
}
export async function getRouting(signal?: AbortSignal): Promise<Routing> {
  return routingOf(await http("/workspace/document-routing", { signal }));
}
export async function routeDocument(x: Unrouted, r: { direction: RouteField; specialty: string; procedural: boolean }): Promise<{ eligible: number; procedural: boolean }> {
  const d = asDict(await http(`/workspace/document-routing/${encodeURIComponent(x.id)}`, { method: "PUT", body: JSON.stringify({ direction: r.direction, specialty: r.specialty, procedural: r.procedural || alwaysProcedural(r.direction), revision: x.revision }) }));
  return { eligible: Number(d.eligible) || 0, procedural: asDict(d.routing).procedural === true };
}
