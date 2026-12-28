"use client";

import "./wsos.css";
import "@/components/portal/dash/dash1920.css";
import "./sosPrices.css";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type InputHTMLAttributes, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Briefcase, Clock, CloudOff, FilePen, FolderSearch, Gavel, Handshake, Landmark, Lock, LockOpen, MapPin, Microscope, Pencil, RotateCcw, Scale, Siren, Timer, Users, type LucideIcon } from "lucide-react";
import Modal from "@/components/admin/Modal";
import { Tile, type Tone } from "@/components/ui/fresh";
import { isAborted, logApiError } from "@/lib/http";
import { notify } from "@/lib/toast";
import {
  attendancePriceIssue,
  docPriceIssue,
  faultOf,
  getAttendance,
  getUrgentDocs,
  OFFER_SECONDS,
  saveAttendancePrice,
  saveDocPrice,
  saveOfferTimeout,
  type AttendanceOffer,
  type DocOffer,
  type VisitOption,
} from "@/lib/services/workspaceSos";
import { docTitle, faultText, minutesText, sum } from "./format";
import { WsxEmpty, WsxSkeleton } from "./WsxState";

const num = (v: string): number | null => (v.trim() === "" || !/^\d+$/.test(v.trim()) ? null : Number(v.trim()));
const str = (n: number | null) => (n === null ? "" : String(n));
const digits = (v: string) => v.replace(/[^\d]/g, "");
const grouped = (v: string) => v.replace(/\B(?=(\d{3})+(?!\d))/g, " ");

// A money box: shows its digits in groups of three ("1 400 000"), the way
// the preview and the client read them, while the value it reports stays
// plain digits. The caret keeps its place among the digits as the spaces
// move, and deleting next to a space removes the digit beyond it.
function SumInput({ value, onChange, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange"> & { value: string; onChange: (v: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const caret = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const want = caret.current;
    if (!el || want === null || document.activeElement !== el) return;
    caret.current = null;
    let i = 0;
    for (let n = want; i < el.value.length && n > 0; i++) if (/\d/.test(el.value[i])) n--;
    el.setSelectionRange(i, i);
  });
  return (
    <input
      {...rest}
      ref={ref}
      inputMode="numeric"
      autoComplete="off"
      value={grouped(value)}
      onChange={(e) => {
        const el = e.target;
        const at = digits(el.value.slice(0, el.selectionStart ?? el.value.length)).length;
        let next = digits(el.value);
        let pos = at;
        const kind = (e.nativeEvent as InputEvent).inputType;
        if (next === value && el.value.length < grouped(value).length) {
          if (kind === "deleteContentBackward" && at > 0) {
            next = value.slice(0, at - 1) + value.slice(at);
            pos = at - 1;
          } else if (kind === "deleteContentForward") next = value.slice(0, at) + value.slice(at + 1);
        }
        caret.current = pos;
        onChange(next);
      }}
    />
  );
}

type Look = { tone: Tone; Icon: LucideIcon };
const DOC_LOOK: Record<string, Look> = {
  lighter_measure: { tone: "teal", Icon: LockOpen },
  prosecutor: { tone: "amber", Icon: Landmark },
  crime_report: { tone: "rose", Icon: Siren },
  expert: { tone: "blue", Icon: Microscope },
  evidence: { tone: "blue", Icon: FolderSearch },
  reconciliation: { tone: "green", Icon: Handshake },
  detention_appeal: { tone: "violet", Icon: Lock },
  sentence_appeal: { tone: "violet", Icon: Gavel },
};
const DIR_LOOK: Record<string, Look> = {
  criminal: { tone: "rose", Icon: Gavel },
  civil: { tone: "blue", Icon: Users },
  economic: { tone: "green", Icon: Briefcase },
  administrative: { tone: "amber", Icon: Landmark },
};
const lookOf = (map: Record<string, Look>, k: string): Look => map[k] ?? { tone: "slate", Icon: map === DOC_LOOK ? FilePen : Scale };

// §6 "SOS configuration" for staff with workspace.sos_prices: the urgent
// documents, the advocate's response window and the visits of each case
// category. What is sold is a card with its price and time; the card opens
// its editor. Each editor sends its own revision; a 409 shows the old and the
// new value and loads the new one.
export default function SosPricesAdmin() {
  const t = useTranslations("wsos");
  const [docs, setDocs] = useState<DocOffer[] | null>(null);
  const [timeout, setTimeoutVal] = useState<{ seconds: number; revision: number } | null>(null);
  const [att, setAtt] = useState<AttendanceOffer[] | null>(null);
  const [rawAtt, setRawAtt] = useState<Record<string, RawAtt>>({});
  const [state, setState] = useState<"loading" | "ready" | "denied" | "failed">("loading");

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const [d, a] = await Promise.all([getUrgentDocs(signal), getAttendance(signal)]);
      setDocs(d.catalog);
      setTimeoutVal(d.offerTimeout);
      setAtt(a.catalog);
      setRawAtt(Object.fromEntries(a.catalog.map((c) => [c.direction, { enabled: c.enabled, fee: c.fee, minutes: c.minutes, holdMinutes: c.holdMinutes, options: c.options.length === 3 ? c.options : [0, 1, 2].map((i) => c.options[i] ?? { label: "", price: null }), revision: c.revision }])));
      setState(d.manage === false && d.role && !/admin|super|manager/.test(d.role) ? "denied" : "ready");
    } catch (e) {
      if (isAborted(e)) return;
      logApiError("sos.prices", e);
      setState(faultOf(e) === "denied" ? "denied" : "failed");
    }
  }, []);
  useEffect(() => {
    const ctl = new AbortController();
    void Promise.resolve().then(() => load(ctl.signal));
    return () => ctl.abort();
  }, [load]);
  const [retrying, setRetrying] = useState(false);
  async function retry() {
    if (retrying) return;
    setRetrying(true);
    try {
      await load();
    } finally {
      setRetrying(false);
    }
  }

  // The shell's bar already shows the title.
  const head = <h2 className="sr-only">{t("admin.title")}</h2>;

  if (state === "loading")
    return (
      <div className="wsx-admin" aria-busy="true">
        {head}
        <WsxSkeleton label={t("common.loading")} rows={3} />
      </div>
    );
  if (state === "denied")
    return (
      <div className="wsx-admin">
        {head}
        <WsxEmpty icon={<Lock />} tone="warn" title={t("admin.deniedTitle")} text={t("admin.denied")} aiId="admin.sos-prices.denied" />
      </div>
    );
  if (state === "failed")
    return (
      <div className="wsx-admin">
        {head}
        <WsxEmpty icon={<CloudOff />} tone="err" title={t("admin.failTitle")} text={t("admin.failText")} aiId="admin.sos-prices.failed">
          <button type="button" className="btn btn--line btn--sm" onClick={retry} disabled={retrying} data-ai-id="admin.sos-prices.retry">
            <RotateCcw className={retrying ? "wsx-spin" : undefined} />
            {t("common.retry")}
          </button>
        </WsxEmpty>
      </div>
    );

  return (
    <div className="wsx-admin" data-ai-id="admin.sos-prices">
      {head}

      <TimeoutCard value={timeout} onSaved={load} />

      <section className="spx-sec" aria-labelledby="wsx-a-docs">
        <h2 id="wsx-a-docs">{t("admin.docs")}</h2>
        <div className="spx-docs fx-in">
          {(docs ?? []).map((d) => (
            <DocCard key={d.code} d={d} onSaved={load} />
          ))}
        </div>
      </section>

      <section className="spx-sec" aria-labelledby="wsx-a-att">
        <h2 id="wsx-a-att">{t("admin.att")}</h2>
        <div className="spx-atts fx-in">
          {(att ?? []).map((c) => (rawAtt[c.direction] ? <AttCard key={c.direction} c={c} raw={rawAtt[c.direction]} onSaved={load} /> : null))}
        </div>
      </section>
    </div>
  );
}

function SaleSwitch({ on, onChange, busy }: { on: boolean; onChange: (v: boolean) => void; busy: boolean }) {
  const t = useTranslations("wsos");
  return (
    <button type="button" role="switch" aria-checked={on} className="wsx-switch wsx-switch--mini spx-sale" onClick={() => onChange(!on)} disabled={busy} aria-label={t("admin.colSale")}>
      <span className="wsx-switch__sw" aria-hidden />
      <span className="wsx-switch__t">{on ? t("admin.onSale") : t("admin.offSale")}</span>
    </button>
  );
}

function SaleState({ on }: { on: boolean }) {
  const t = useTranslations("wsos");
  // Being sold is the ordinary state; only the other one is said aloud.
  return on ? <span className="sr-only">{t("admin.onSale")}</span> : <span className="fx-pill t-slate"><i aria-hidden />{t("admin.offSale")}</span>;
}

function Editor({ title, look, busy, dirty, blocked, note, saveId, onSave, onClose, children }: { title: string; look: Look; busy: boolean; dirty: boolean; blocked: boolean; note: string; saveId?: string; onSave: () => void; onClose: () => void; children: ReactNode }) {
  const t = useTranslations("wsos");
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      icon={<Tile tone={look.tone} px={44}><look.Icon /></Tile>}
      busy={busy}
      dirty={dirty}
      footer={
        <>
          <button type="button" className="btn btn--line" onClick={onClose} disabled={busy}>{t("admin.cancelEdit")}</button>
          <button type="button" className="btn btn--pri" onClick={onSave} disabled={busy || blocked || !dirty} data-ai-id={saveId}>{busy ? t("common.saving") : t("common.save")}</button>
        </>
      }
    >
      <div className="spx-form">
        {children}
        {note ? <p className="wsx-warn" role="alert">{note}</p> : null}
      </div>
    </Modal>
  );
}

function DocCard({ d, onSaved }: { d: DocOffer; onSaved: () => Promise<void> }) {
  const t = useTranslations("wsos");
  const [edit, setEdit] = useState(false);
  const look = lookOf(DOC_LOOK, d.code);
  return (
    <div className="spx-card" data-code={d.code} data-off={!d.enabled || undefined}>
      <button type="button" className="spx-card__b fx-lift" onClick={() => setEdit(true)} aria-haspopup="dialog" data-ai-id={`admin.sos-prices.edit.${d.code}`}>
        <span className="spx-card__h"><Tile tone={d.enabled ? look.tone : "slate"}><look.Icon /></Tile><SaleState on={d.enabled} /></span>
        <b>{docTitle(t, d.code, d.title)}</b>
        <span className="spx-card__p"><strong>{sum(t, d.price)}</strong><span><Clock aria-hidden />{minutesText(t, d.minutes)}</span></span>
        <Pencil className="spx-card__e" aria-hidden />
      </button>
      {edit ? <DocEditor d={d} look={look} onSaved={onSaved} onClose={() => setEdit(false)} /> : null}
    </div>
  );
}

function DocEditor({ d, look, onSaved, onClose }: { d: DocOffer; look: Look; onSaved: () => Promise<void>; onClose: () => void }) {
  const t = useTranslations("wsos");
  const [price, setPrice] = useState(str(d.price));
  const [minutes, setMinutes] = useState(str(d.minutes));
  const [enabled, setEnabled] = useState(d.enabled);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const lock = useRef(false);
  const v = { price: num(price), minutes: num(minutes), enabled };
  const issue = docPriceIssue(v);
  const dirty = price !== str(d.price) || minutes !== str(d.minutes) || enabled !== d.enabled;
  async function save() {
    if (issue || lock.current || v.price === null || v.minutes === null) return;
    lock.current = true;
    setBusy(true);
    setNote("");
    try {
      await saveDocPrice(d.code, { revision: d.revision, price: v.price, minutes: v.minutes, enabled });
      notify.success(t("admin.saved"));
      await onSaved();
      onClose();
    } catch (e) {
      if (faultOf(e) === "conflict") {
        // Old: what this edit started from; new: what the server holds now.
        const fresh = await getUrgentDocs().then((x) => x.catalog.find((c) => c.code === d.code), () => undefined);
        setNote(t("admin.conflict", { old: `${sum(t, d.price)} · ${minutesText(t, d.minutes)}`, new: fresh ? `${sum(t, fresh.price)} · ${minutesText(t, fresh.minutes)}` : "—" }));
        await onSaved();
        if (fresh) {
          setPrice(str(fresh.price));
          setMinutes(str(fresh.minutes));
          setEnabled(fresh.enabled);
        }
      } else setNote(faultText(t, e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <Editor title={docTitle(t, d.code, d.title)} look={look} busy={busy} dirty={dirty} blocked={!!issue} note={note} onSave={() => void save()} onClose={onClose}>
      <SaleSwitch on={enabled} onChange={setEnabled} busy={busy} />
      <div className="spx-two">
        <label className="wsx-field"><span className="wsx-field__l">{t("admin.colPrice")}</span><SumInput className="wsx-input wsx-input--num spx-big" value={price} onChange={setPrice} aria-invalid={issue === "price"} disabled={busy} /></label>
        <label className="wsx-field"><span className="wsx-field__l">{t("admin.colMinutes")}</span><input className="wsx-input wsx-input--num spx-big" inputMode="numeric" value={minutes} onChange={(e) => setMinutes(digits(e.target.value))} aria-invalid={issue === "minutes"} disabled={busy} /></label>
      </div>
      {issue ? <span className="wsx-err" role="alert">{t(`admin.issue.${issue}`)}</span> : null}
    </Editor>
  );
}

// How long an advocate may think over an SOS offer.
function TimeoutCard({ value, onSaved }: { value: { seconds: number; revision: number } | null; onSaved: () => Promise<void> }) {
  const t = useTranslations("wsos");
  const [sec, setSec] = useState(value ? String(value.seconds) : "");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const lock = useRef(false);
  // A new server value (after a save or a reload) replaces the field.
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    if (value) setSec(String(value.seconds));
  }
  if (!value) return null;
  const n = num(sec);
  const bad = n === null || n < OFFER_SECONDS.min || n > OFFER_SECONDS.max;
  async function save() {
    if (bad || lock.current || !value || n === null) return;
    lock.current = true;
    setBusy(true);
    setNote("");
    try {
      await saveOfferTimeout({ revision: value.revision, seconds: n });
      notify.success(t("admin.saved"));
      await onSaved();
    } catch (e) {
      if (faultOf(e) === "conflict") {
        const fresh = await getUrgentDocs().then((x) => x.offerTimeout, () => null);
        setNote(t("admin.conflict", { old: `${value.seconds} ${t("admin.seconds")}`, new: fresh ? `${fresh.seconds} ${t("admin.seconds")}` : "—" }));
        await onSaved();
      } else setNote(faultText(t, e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <section className="spx-time">
      <div className="spx-time__r wsx-atimeout">
        <Tile solid tone="rose" px={48}><Timer /></Tile>
        <label>
          <b>{t("admin.timeout")}</b>
          <span className="spx-time__f">
            <input inputMode="numeric" size={4} value={sec} onChange={(e) => setSec(digits(e.target.value).slice(0, 5))} aria-invalid={bad} disabled={busy} data-ai-id="admin.sos-prices.timeout" />
            {t("admin.seconds")}
          </span>
        </label>
        {n !== value.seconds ? (
          <span className="spx-time__a">
            <button type="button" className="btn btn--line btn--sm" onClick={() => (setSec(String(value.seconds)), setNote(""))} disabled={busy}>{t("admin.cancelEdit")}</button>
            <button type="button" className="btn btn--pri btn--sm" onClick={save} disabled={busy || bad}>{busy ? t("common.saving") : t("common.save")}</button>
          </span>
        ) : null}
      </div>
      {bad ? <span className="wsx-err" role="alert">{t("admin.issue.seconds")}</span> : null}
      {note ? <p className="wsx-warn" role="alert">{note}</p> : null}
    </section>
  );
}

type RawAtt = { enabled: boolean; fee: number | null; minutes: number | null; holdMinutes: number | null; options: VisitOption[]; revision: number };
function AttCard({ c, raw, onSaved }: { c: AttendanceOffer; raw: RawAtt; onSaved: () => Promise<void> }) {
  const t = useTranslations("wsos");
  const [edit, setEdit] = useState(false);
  const look = lookOf(DIR_LOOK, c.direction);
  const options = raw.options.filter((o) => o.label.trim());
  return (
    <div className="spx-card" data-direction={c.direction} data-off={!raw.enabled || undefined}>
      <button type="button" className="spx-card__b fx-lift" onClick={() => setEdit(true)} aria-haspopup="dialog" data-ai-id={`admin.sos-prices.visit.${c.direction}`}>
        <span className="spx-card__h"><Tile tone={raw.enabled ? look.tone : "slate"}><look.Icon /></Tile><SaleState on={raw.enabled} /></span>
        <b>{t(`dir.${c.direction}`)}</b>
        {raw.fee ? <span className="spx-card__p"><strong>{sum(t, raw.fee)}</strong><span><Clock aria-hidden />{minutesText(t, raw.minutes)}</span></span> : null}
        {options.length ? <span className="spx-opts">{options.map((o, i) => <span key={i}><MapPin aria-hidden /><span>{o.label}</span><b>{sum(t, o.price)}</b></span>)}</span> : null}
        <Pencil className="spx-card__e" aria-hidden />
      </button>
      {edit ? <AttEditor c={c} raw={raw} look={look} onSaved={onSaved} onClose={() => setEdit(false)} /> : null}
    </div>
  );
}

const formOf = (raw: RawAtt) => ({ enabled: raw.enabled, fee: str(raw.fee), minutes: str(raw.minutes), hold: str(raw.holdMinutes), options: raw.options.map((o) => ({ label: o.label, price: str(o.price) })) });
function AttEditor({ c, raw, look, onSaved, onClose }: { c: AttendanceOffer; raw: RawAtt; look: Look; onSaved: () => Promise<void>; onClose: () => void }) {
  const t = useTranslations("wsos");
  const [f, setF] = useState(() => formOf(raw));
  // The server's newer value (after a conflict) replaces the fields.
  const [seen, setSeen] = useState(raw);
  if (raw !== seen) {
    setSeen(raw);
    setF(formOf(raw));
  }
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const lock = useRef(false);
  const v = { enabled: f.enabled, fee: num(f.fee), minutes: num(f.minutes), holdMinutes: num(f.hold), options: f.options.map((o) => ({ label: o.label, price: num(o.price) })) };
  const issue = attendancePriceIssue(v);
  const dirty = JSON.stringify(f) !== JSON.stringify(formOf(raw));
  // A category nobody has filled in yet says nothing until it is touched.
  const said = dirty || f.enabled ? issue : "";
  const issueKey = said === "minutes" ? "consult" : said;
  async function save() {
    if (issue || lock.current) return;
    lock.current = true;
    setBusy(true);
    setNote("");
    try {
      await saveAttendancePrice(c.direction, {
        revision: raw.revision,
        enabled: v.enabled,
        fee: v.fee ?? 0,
        minutes: v.minutes ?? 0,
        hold_minutes: v.holdMinutes ?? 0,
        options: v.options.map((o) => ({ label: o.label.trim(), price: o.price ?? 0 })),
      });
      notify.success(t("admin.saved"));
      await onSaved();
      onClose();
    } catch (e) {
      if (faultOf(e) === "conflict") {
        const fresh = await getAttendance().then((x) => x.catalog.find((k) => k.direction === c.direction), () => undefined);
        const line = (fee: number | null, min: number | null, opts: VisitOption[]) => `${t("att.fee", { price: sum(t, fee), min: minutesText(t, min) })} · ${opts.map((o) => sum(t, o.price)).join(" / ")}`;
        setNote(t("admin.conflict", { old: line(raw.fee, raw.minutes, raw.options), new: fresh ? line(fresh.fee, fresh.minutes, fresh.options) : "—" }));
        await onSaved();
      } else setNote(faultText(t, e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const setOpt = (i: number, patch: Partial<{ label: string; price: string }>) => setF((cur) => ({ ...cur, options: cur.options.map((o, k) => (k === i ? { ...o, ...patch } : o)) }));
  return (
    <Editor title={t(`dir.${c.direction}`)} look={look} busy={busy} dirty={dirty} blocked={!!issue} note={note} saveId={`admin.sos-prices.att.${c.direction}`} onSave={() => void save()} onClose={onClose}>
      <SaleSwitch on={f.enabled} onChange={(on) => setF((cur) => ({ ...cur, enabled: on }))} busy={busy} />
      <label className="wsx-field"><span className="wsx-field__l">{t("admin.fee")}</span><SumInput className="wsx-input wsx-input--num spx-big" value={f.fee} onChange={(v) => setF((cur) => ({ ...cur, fee: v }))} disabled={busy} aria-invalid={said === "fee"} /></label>
      <div className="spx-two">
        <label className="wsx-field"><span className="wsx-field__l">{t("admin.consultMin")}</span><input className="wsx-input wsx-input--num" inputMode="numeric" value={f.minutes} onChange={(e) => setF((cur) => ({ ...cur, minutes: digits(e.target.value) }))} disabled={busy} aria-invalid={said === "minutes"} /></label>
        <label className="wsx-field"><span className="wsx-field__l">{t("admin.holdMin")}</span><input className="wsx-input wsx-input--num" inputMode="numeric" value={f.hold} onChange={(e) => setF((cur) => ({ ...cur, hold: digits(e.target.value) }))} disabled={busy} aria-invalid={said === "hold"} /></label>
      </div>
      <fieldset className="spx-visits">
        <legend>{t("att.options")}</legend>
        {f.options.map((o, i) => {
          const n = t("admin.option", { n: i + 1 });
          return (
            <div key={i}>
              <MapPin aria-hidden />
              <input className="wsx-input" value={o.label} maxLength={120} onChange={(e) => setOpt(i, { label: e.target.value })} disabled={busy} placeholder={t("admin.optLabel")} aria-label={`${n}: ${t("admin.optLabel")}`} aria-invalid={said === "options" && !o.label.trim()} />
              <SumInput className="wsx-input wsx-input--num" value={o.price} onChange={(v) => setOpt(i, { price: v })} disabled={busy} placeholder={t("admin.optPrice")} aria-label={`${n}: ${t("admin.optPrice")}`} aria-invalid={said === "options" && !(num(o.price) ?? 0)} />
            </div>
          );
        })}
      </fieldset>
      {issueKey ? <span className="wsx-err" role="alert">{t(`admin.issue.${issueKey}`)}</span> : null}
    </Editor>
  );
}
