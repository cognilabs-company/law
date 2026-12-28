"use client";

import "@/components/ui/fresh.css";
import "./storeImport.css";
import { useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Apple, CalendarPlus, CircleAlert, Download, FileUp, Play, Trash2 } from "lucide-react";
import Modal from "@/components/admin/Modal";
import DatePicker from "@/components/DatePicker";
import Select from "@/components/Select";
import ListPager, { PAGE_STEP } from "@/components/ui/ListPager";
import { Tile } from "@/components/ui/fresh";
import { fmtDate, fmtNum } from "@/lib/date";
import { ApiError, logApiError } from "@/lib/http";
import { notify } from "@/lib/toast";
import { shift, todayTk } from "@/lib/services/workspaceReports";
import { countOf, daysOf, decodeFile, importStoreDays, issuesOf, readStoreFile, STORE_DAYS_MAX, STORES, type Store, type StoreDay, type StoreFile } from "@/lib/services/storeReports";

const LOOK = { ios: { Icon: Apple, tone: "slate" }, android: { Icon: Play, tone: "green" } } as const;
const FILE_MAX = 5_000_000;
type Row = StoreDay & { id: number };
type Taken = { name: string; file: StoreFile; ins: number; outs: number };
const blank = (r: StoreDay) => r.installs === null && r.uninstalls === null;
const shown = (n: number | null) => (n === null || Number.isNaN(n) ? "" : String(n));

// The stores' daily totals, read from their own file or typed day by day. A
// count left empty stays what it was; nothing is sent until every day is right.
export default function StoreImport({ onClose, onSaved, onDenied }: { onClose: () => void; onSaved: () => void; onDenied: () => void }) {
  const t = useTranslations("ws.stores");
  const locale = useLocale();
  const picker = useRef<HTMLInputElement>(null);
  const [today] = useState(() => todayTk());
  const next = useRef(3);
  const [store, setStore] = useState<Store>("ios");
  const [rows, setRows] = useState<Row[]>(() => STORES.map((platform, id) => ({ id, platform, day: shift(today, -1), installs: null, uninstalls: null })));
  const [taken, setTaken] = useState<Partial<Record<Store, Taken>>>({});
  const [count, setCount] = useState(PAGE_STEP);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  // A day with no count is not sent: it says nothing about the store.
  const full = rows.filter((r) => !blank(r));
  const issues = new Map(issuesOf(full, today).map((x, i) => [full[i].id, x] as const));
  const wrong = (s: Store) => full.filter((r) => r.platform === s && issues.get(r.id)).length;
  const mine = rows.filter((r) => r.platform === store);
  const ready = (s: Store) => full.filter((r) => r.platform === s);
  const total = (k: "installs" | "uninstalls") => ready(store).reduce((n, r) => n + (r[k] || 0), 0);
  const file = taken[store];

  const edit = (id: number, p: Partial<StoreDay>) => {
    setRows((all) => all.map((r) => (r.id === id ? { ...r, ...p } : r)));
    setErr("");
  };
  function addDay() {
    const days = mine.map((r) => r.day).filter(Boolean).sort();
    const after = days.length ? shift(days[days.length - 1], 1) : today;
    const day = after <= today ? after : shift(days[0], -1);
    setRows((all) => [...all, { id: next.current++, platform: store, day, installs: null, uninstalls: null }]);
    setCount((n) => Math.max(n, mine.length + 1));
  }
  // The file's days stand in for the same days typed before; the rest stay.
  function put(got: Taken, at: Store) {
    const days = daysOf(got.file, at, got.ins, got.outs);
    if (!days.length) return setErr(t("noDays"));
    const bad = issuesOf(days, today);
    const fresh = days.map((d, i) => ({ d, bad: bad[i] })).sort((a, b) => Number(!!b.bad) - Number(!!a.bad) || (a.d.day < b.d.day ? -1 : 1)).map(({ d }): Row => ({ ...d, id: next.current++ }));
    const has = new Set(days.map((d) => d.platform + d.day));
    setRows((all) => [...fresh, ...all.filter((r) => !blank(r) && !has.has(r.platform + r.day))]);
    // A file for both stores opens on the one it begins with.
    const first = days.some((d) => d.platform === at) ? at : days[0].platform;
    setTaken((was) => ({ ...was, [first]: got }));
    setStore(first);
    setCount(PAGE_STEP);
    setErr("");
  }
  async function read(f: File | undefined) {
    if (picker.current) picker.current.value = "";
    if (!f) return;
    if (f.size > FILE_MAX) return setErr(t("badFile"));
    const got = readStoreFile(decodeFile(await f.arrayBuffer()));
    if (!got) return setErr(t("badFile"));
    put({ name: f.name, file: got, ins: got.ins[0] ?? -1, outs: got.outs[0] ?? -1 }, store);
  }

  async function save() {
    if (busy) return;
    if (!full.length) return setErr(t("nothing"));
    const at = STORES.find(wrong);
    if (at) {
      setStore(at);
      return setErr(t("fix"));
    }
    if (full.length > STORE_DAYS_MAX) return setErr(t("many", { n: STORE_DAYS_MAX }));
    setBusy(true);
    setErr("");
    try {
      const { changed } = await importStoreDays(full);
      if (changed) notify.success(t("saved", { n: changed }));
      else notify.info(t("same"));
      onSaved();
    } catch (e) {
      logApiError("workspace.stores", e);
      const s = e instanceof ApiError ? e.status : 0;
      if (s === 403) onDenied();
      setErr(t(s === 403 ? "denied" : s === 422 ? "rejected" : "unsent"));
    } finally {
      setBusy(false);
    }
  }

  const number = (r: Row, k: "installs" | "uninstalls") => (
    <label className="sti-num">
      <small aria-hidden>{t(k)}</small>
      <input
        className="wsx-input wsx-input--num"
        inputMode="numeric"
        autoComplete="off"
        value={shown(r[k])}
        aria-label={`${fmtDate(r.day, locale)}: ${t(k)}`}
        aria-invalid={(issues.get(r.id) === "count" && Number.isNaN(r[k])) || undefined}
        onChange={(e) => edit(r.id, { [k]: countOf(e.target.value.replace(/\D/g, "").slice(0, 9)) })}
      />
    </label>
  );
  const column = (k: "ins" | "outs", label: string) =>
    file && file.file[k].length > 1 ? (
      <Select value={String(file[k])} onChange={(v) => put({ ...file, [k]: Number(v) }, store)} ariaLabel={label} options={file.file[k].map((n) => ({ value: String(n), label: file.file.head[n] }))} />
    ) : null;

  return (
    <Modal
      open
      onClose={onClose}
      title={t("title")}
      size="lg"
      busy={busy}
      dirty={rows.some((r) => !blank(r))}
      footer={
        <>
          <button type="button" className="btn btn--line" onClick={onClose} disabled={busy}>{t("back")}</button>
          <button type="button" className="btn btn--pri" onClick={() => void save()} disabled={busy} aria-busy={busy}>{t(busy ? "saving" : "save")}</button>
        </>
      }
    >
      <div className="wsx-admin sti" data-ai-id="admin.reports.stores">
        <div className="sti-pick" role="radiogroup" aria-label={t("store")}>
          {STORES.map((s) => {
            const { Icon, tone } = LOOK[s];
            const bad = wrong(s);
            const n = ready(s).length;
            return (
              <button key={s} type="button" role="radio" aria-checked={store === s} className="fx-lift" onClick={() => { setStore(s); setCount(PAGE_STEP); }}>
                <Tile tone={tone} solid={store === s}><Icon /></Tile>
                <b>{t(s)}</b>
                {bad ? <span className="fx-pill t-rose"><CircleAlert aria-hidden />{fmtNum(bad, locale)}</span> : n ? <span className="fx-pill t-blue">{t("days", { n })}</span> : null}
              </button>
            );
          })}
        </div>

        <button type="button" className="sti-file" onClick={() => picker.current?.click()} disabled={busy} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void read(e.dataTransfer.files[0]); }}>
          <Tile tone="violet"><FileUp /></Tile>
          <span>
            <b>{t("fromFile")}</b>
            <small>{file ? file.name : t("fileKind")}</small>
          </span>
        </button>
        <input ref={picker} type="file" accept=".csv,.tsv,.txt,text/csv" hidden data-store-file onChange={(e) => void read(e.target.files?.[0])} />
        {file && (file.file.ins.length > 1 || file.file.outs.length > 1) ? (
          <div className="sti-cols">{column("ins", t("installs"))}{column("outs", t("uninstalls"))}</div>
        ) : null}

        {ready(store).length > 1 ? (
          <p className="sti-sum" aria-live="polite">
            <span className="fx-pill t-violet"><Download aria-hidden />{fmtNum(total("installs"), locale)}</span>
            <span className="fx-pill t-rose"><Trash2 aria-hidden />{fmtNum(total("uninstalls"), locale)}</span>
          </p>
        ) : null}

        <ul className="sti-days" data-store={store}>
          <li className="sti-days__h" aria-hidden><span>{t("day")}</span><span>{t("installs")}</span><span>{t("uninstalls")}</span></li>
          {mine.slice(0, count).map((r) => {
            const say = issues.get(r.id);
            return (
              <li key={r.id} data-bad={say || undefined}>
                <DatePicker value={r.day} onChange={(day) => edit(r.id, { day })} placeholder={t("day")} ariaLabel={t("day")} max={today} />
                {number(r, "installs")}
                {number(r, "uninstalls")}
                <button type="button" className="ws-ico" onClick={() => setRows((all) => all.filter((x) => x.id !== r.id))} disabled={mine.length < 2} aria-label={t("drop", { day: fmtDate(r.day, locale) })} title={t("dropShort")}><Trash2 /></button>
                {say ? <p className="wsx-err">{t(`issue.${say}`)}</p> : null}
              </li>
            );
          })}
        </ul>
        {mine.length > PAGE_STEP ? <ListPager count={Math.min(count, mine.length)} total={mine.length} onMore={() => setCount(count + PAGE_STEP)} onLess={() => setCount(PAGE_STEP)} /> : null}
        <button type="button" className="btn btn--line btn--sm sti-add" onClick={addDay} disabled={busy}><CalendarPlus />{t("addDay")}</button>
        {err ? <p className="wsx-err" role="alert">{err}</p> : null}
      </div>
    </Modal>
  );
}
