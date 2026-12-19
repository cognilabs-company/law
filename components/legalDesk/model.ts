import { asArr, asDict, asNum, asStr, http } from "@/lib/http";

export type Kind = "offer" | "contract" | "application" | "integration" | "other";
export type Status = "draft" | "review" | "published" | "archived";

export const KINDS: Kind[] = ["offer", "contract", "application", "integration", "other"];
export const STATUSES: Status[] = ["draft", "review", "published", "archived"];

export type Version = {
  revision: number;
  title: string;
  body: string;
  status: string;
  createdAt: string;
  author: string;
  restoredFrom?: number;
};

export type LegalDoc = {
  id: string;
  title: string;
  kind: Kind;
  status: Status;
  revision: number;
  body: string;
  updatedAt: string;
  versions: Version[];
};

const asKind = (v: unknown): Kind => (KINDS.includes(v as Kind) ? (v as Kind) : "other");
const asStatus = (v: unknown): Status => (STATUSES.includes(v as Status) ? (v as Status) : "draft");

function authorOf(v: unknown): string {
  if (typeof v === "string") return v;
  const d = asDict(v);
  return asStr(d.name ?? d.full_name ?? d.email, "");
}

function normVersion(v: unknown): Version {
  const d = asDict(v);
  return {
    revision: asNum(d.revision, 0),
    title: asStr(d.title),
    body: asStr(d.body),
    status: asStr(d.status),
    createdAt: asStr(d.created_at),
    author: authorOf(d.author),
    restoredFrom: asNum(d.restored_from, 0),
  };
}

export function normDoc(v: unknown): LegalDoc {
  const d = asDict(v);
  return {
    id: d.id == null ? "" : String(d.id),
    title: asStr(d.title),
    kind: asKind(d.kind),
    status: asStatus(d.status),
    revision: asNum(d.revision, 0),
    body: asStr(d.body),
    updatedAt: asStr(d.updated_at),
    versions: asArr(d.versions).map(normVersion),
  };
}

function listOf(data: unknown): unknown[] {
  if (Array.isArray(data)) return data;
  const d = asDict(data);
  for (const k of ["items", "documents", "data"]) if (Array.isArray(d[k])) return d[k] as unknown[];
  return [];
}

export async function listDocuments(signal?: AbortSignal): Promise<LegalDoc[]> {
  const data = await http<unknown>("/workspace/documents", { signal });
  return listOf(data).map(normDoc).filter((d) => d.id);
}

export async function createDocument(input: { title: string; kind: Kind; body: string }): Promise<LegalDoc> {
  const data = await http<unknown>("/workspace/documents", { method: "POST", body: JSON.stringify(input) });
  return normDoc(data);
}

export async function updateDocument(
  id: string,
  input: { title: string; body: string; revision: number; status: Status; restore_revision?: number },
): Promise<LegalDoc> {
  const data = await http<unknown>(`/workspace/documents/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
  return normDoc(data);
}

export async function fetchDocumentRights(signal?: AbortSignal) {
  const data = await http<unknown>("/workspace/overview?space=legal", { signal });
  return { edit: asDict(data).can_edit_documents === true, publish: asDict(data).can_publish === true };
}

export type DiffRow = { type: "eq" | "add" | "del"; text: string; a: number | null; b: number | null };
export type DiffItem = { row: DiffRow } | { gap: number };

const MAX_CELLS = 4_000_000;

export function diffLines(before: string, after: string): DiffRow[] {
  const a = before.split(/\r?\n/);
  const b = after.split(/\r?\n/);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const rows: DiffRow[] = [];
  for (let i = 0; i < start; i++) rows.push({ type: "eq", text: a[i], a: i + 1, b: i + 1 });
  const n = endA - start;
  const m = endB - start;
  if (n * m > MAX_CELLS) {
    for (let i = start; i < endA; i++) rows.push({ type: "del", text: a[i], a: i + 1, b: null });
    for (let j = start; j < endB; j++) rows.push({ type: "add", text: b[j], a: null, b: j + 1 });
  } else {
    const w = m + 1;
    const dp = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i * w + j] =
          a[start + i] === b[start + j]
            ? dp[(i + 1) * w + j + 1] + 1
            : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[start + i] === b[start + j]) {
        rows.push({ type: "eq", text: a[start + i], a: start + i + 1, b: start + j + 1 });
        i++;
        j++;
      } else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) {
        rows.push({ type: "del", text: a[start + i], a: start + i + 1, b: null });
        i++;
      } else {
        rows.push({ type: "add", text: b[start + j], a: null, b: start + j + 1 });
        j++;
      }
    }
    while (i < n) {
      rows.push({ type: "del", text: a[start + i], a: start + i + 1, b: null });
      i++;
    }
    while (j < m) {
      rows.push({ type: "add", text: b[start + j], a: null, b: start + j + 1 });
      j++;
    }
  }
  for (let k = 0; endA + k < a.length; k++) {
    rows.push({ type: "eq", text: a[endA + k], a: endA + k + 1, b: endB + k + 1 });
  }
  return rows;
}

export function collapseDiff(rows: DiffRow[], context = 3): DiffItem[] {
  const keep = new Array<boolean>(rows.length).fill(false);
  rows.forEach((r, i) => {
    if (r.type === "eq") return;
    for (let k = Math.max(0, i - context); k <= Math.min(rows.length - 1, i + context); k++) keep[k] = true;
  });
  const out: DiffItem[] = [];
  let hidden = 0;
  rows.forEach((r, i) => {
    if (keep[i]) {
      if (hidden) out.push({ gap: hidden });
      hidden = 0;
      out.push({ row: r });
    } else hidden++;
  });
  if (hidden) out.push({ gap: hidden });
  return out;
}

export function foldText(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ'ʻʼ’‘`]/g, "");
}
