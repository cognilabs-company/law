// Daily totals of the App Store and Google Play, entered from the stores' own
// reports (handoff 2026-12-28 §3, workspaces/store_reports.py). A store has no
// connection of its own yet, and app launches are never sent as downloads.
import { asDict, asNum, http } from "@/lib/http";
import { todayTk } from "@/lib/services/workspaceReports";

export const STORES = ["ios", "android"] as const;
export type Store = (typeof STORES)[number];
export type StoreDay = { platform: Store; day: string; installs: number | null; uninstalls: number | null };
export const STORE_DAYS_MAX = 730;
const COUNT_MAX = 1_000_000_000;
export const NAN = Number.NaN;

// The answer says how many days became different; a repeated file changes none.
export async function importStoreDays(rows: readonly StoreDay[]): Promise<{ changed: number }> {
  const body = {
    rows: rows.map((r) => ({
      platform: r.platform,
      day: r.day,
      // A count left out keeps what the server already has for that day.
      ...(r.installs === null ? {} : { installs: r.installs }),
      ...(r.uninstalls === null ? {} : { uninstalls: r.uninstalls }),
    })),
  };
  return { changed: asNum(asDict(await http("/workspace/store-reports", { method: "PUT", body: JSON.stringify(body) })).changed) };
}

export type DayIssue = "day" | "future" | "count" | "empty" | "twice";
const real = (day: string) => {
  const at = /^(\d{4})-(\d\d)-(\d\d)$/.exec(day) ? new Date(`${day}T00:00:00Z`) : null;
  return !!at && !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === day && at.getUTCFullYear() >= 2000;
};
const fine = (n: number | null) => n === null || (Number.isInteger(n) && n >= 0 && n <= COUNT_MAX);
export function issuesOf(rows: readonly StoreDay[], today = todayTk()): (DayIssue | "")[] {
  const seen = new Map<string, number>();
  for (const r of rows) seen.set(`${r.platform}${r.day}`, (seen.get(`${r.platform}${r.day}`) ?? 0) + 1);
  return rows.map((r) =>
    !real(r.day) ? "day"
    : r.day > today ? "future"
    : !fine(r.installs) || !fine(r.uninstalls) ? "count"
    : r.installs === null && r.uninstalls === null ? "empty"
    : (seen.get(`${r.platform}${r.day}`) ?? 0) > 1 ? "twice"
    : "",
  );
}

// ── The stores' files ───────────────────────────────────────────────────
// Google Play exports UTF-16, App Store Connect puts a few lines of its own
// above the header, and either may be saved again from a spreadsheet.
export function decodeFile(buf: ArrayBuffer): string {
  const b = new Uint8Array(buf);
  const as = b[0] === 0xff && b[1] === 0xfe ? "utf-16le" : b[0] === 0xfe && b[1] === 0xff ? "utf-16be" : b.length > 3 && b[1] === 0 && b[3] === 0 ? "utf-16le" : "utf-8";
  return new TextDecoder(as).decode(buf);
}

function split(line: string, by: string): string[] {
  const out: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') {
      if (quoted && line[i + 1] === '"') { cell += '"'; i++; } else quoted = !quoted;
    } else if (c === by && !quoted) { out.push(cell.trim()); cell = ""; } else cell += c;
  }
  return [...out, cell.trim()];
}

const DAY_HEAD = /^(date|day|sana|kun|дата|день)$/i;
const OUT_HEAD = /uninstall|deletion|o.?chirish|удален/i;
const IN_HEAD = /install|download|\bunits?\b|yukla|o.?rnatish|установ|скачив|загруз/i;
const NOT_IN = /active|current|update|re-?download|total user|rate|обновл/i;
const STORE_HEAD = /^(platform|platforma|store|do.?kon|платформа)$/i;
const storeOf = (v: string): Store | "" => (/ios|app ?store|apple/i.test(v) ? "ios" : /android|google|play/i.test(v) ? "android" : "");

export type StoreFile = { head: string[]; body: string[][]; day: number; store: number; ins: number[]; outs: number[] };
// null: no line of the file names a date and a count.
export function readStoreFile(text: string): StoreFile | null {
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/).filter((l) => l.trim());
  for (let i = 0; i < Math.min(lines.length, 30); i++) {
    for (const by of ["\t", ";", ","]) {
      const head = split(lines[i], by);
      const day = head.findIndex((h) => DAY_HEAD.test(h));
      if (day < 0 || head.length < 2) continue;
      const cols = head.map((_, n) => n);
      const outs = cols.filter((n) => OUT_HEAD.test(head[n]));
      const ins = cols.filter((n) => !outs.includes(n) && IN_HEAD.test(head[n]) && !NOT_IN.test(head[n]));
      if (!ins.length && !outs.length) continue;
      return { head, body: lines.slice(i + 1).map((l) => split(l, by)), day, store: head.findIndex((h) => STORE_HEAD.test(h)), ins, outs };
    }
  }
  return null;
}

const pad = (n: number) => String(n).padStart(2, "0");
// Dates with slashes come month first from the stores, unless a day above 12
// somewhere in the file says otherwise.
function dayReader(cells: readonly string[]): (v: string) => string {
  const dayFirst = cells.some((c) => { const m = /^(\d{1,2})\/(\d{1,2})\/\d{2,4}$/.exec(c); return !!m && Number(m[1]) > 12; });
  return (v) => {
    const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ].*)?$/.exec(v);
    if (iso) return `${iso[1]}-${pad(+iso[2])}-${pad(+iso[3])}`;
    const m = /^(\d{1,2})([./-])(\d{1,2})\2(\d{2}|\d{4})$/.exec(v);
    if (!m) return v;
    const [d, mo] = m[2] !== "/" || dayFirst ? [m[1], m[3]] : [m[3], m[1]];
    return `${m[4].length === 2 ? `20${m[4]}` : m[4]}-${pad(+mo)}-${pad(+d)}`;
  };
}
// "" and a dash are a count the store did not give, never a zero.
export function countOf(v: string | undefined): number | null {
  const s = (v ?? "").replace(/[\s\u00A0\u202F]/g, "");
  if (!s || /^[-–—]$/.test(s)) return null;
  if (/^\d+(\.0+)?$/.test(s)) return Number(s);
  return /^\d{1,3}(,\d{3})+$/.test(s) ? Number(s.replace(/,/g, "")) : NAN;
}

export function daysOf(f: StoreFile, store: Store, ins: number, outs: number): StoreDay[] {
  const dayOf = dayReader(f.body.map((r) => r[f.day] ?? ""));
  return f.body.flatMap((r): StoreDay[] => {
    const at = r[f.day] ?? "";
    // A closing "Total" line has no day in it.
    if (!/\d/.test(at)) return [];
    const platform = f.store < 0 ? store : storeOf(r[f.store] ?? "");
    return platform ? [{ platform, day: dayOf(at), installs: ins < 0 ? null : countOf(r[ins]), uninstalls: outs < 0 ? null : countOf(r[outs]) }] : [];
  });
}
