"use client";

import "./wsos.css";
import "@/components/portal/dash/dash1920.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Clock, FileText, Gavel, Timer } from "lucide-react";
import { isAborted, logApiError } from "@/lib/http";
import { fmtUzs } from "@/lib/money";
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
import { faultText, minutesText, sum } from "./format";

const num = (v: string): number | null => (v.trim() === "" || !/^\d+$/.test(v.trim()) ? null : Number(v.trim()));
const str = (n: number | null) => (n === null ? "" : String(n));

// §6 "SOS configuration" for staff with workspace.sos_prices: the urgent
// document prices and preparation minutes, the advocate's response window
// in seconds, and per practice area the consultation fee and minutes, the
// visit reservation and the three visit options. Each editor sends its own
// revision; a 409 shows the old and the new value and loads the new one.
// A live preview shows what the client will see; an entry off sale reads
// "Not available yet". Units are named on every field.
export default function SosPricesAdmin() {
  const t = useTranslations("wsos");
  const [docs, setDocs] = useState<DocOffer[] | null>(null);
  const [timeout, setTimeoutVal] = useState<{ seconds: number; revision: number } | null>(null);
  const [att, setAtt] = useState<AttendanceOffer[] | null>(null);
  const [rawAtt, setRawAtt] = useState<Record<string, { enabled: boolean; fee: number | null; minutes: number | null; holdMinutes: number | null; options: VisitOption[]; revision: number }>>({});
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

  if (state === "loading") return <div className="wsx-admin"><p className="wsx-note">{t("common.loading")}</p></div>;
  if (state === "denied") return <div className="wsx-admin"><p className="wsx-warn" role="alert">{t("admin.denied")}</p></div>;
  if (state === "failed")
    return (
      <div className="wsx-admin">
        <p className="wsx-err" role="alert">{t("common.unavailable")}</p>
        <button type="button" className="btn btn--line btn--sm wsx-self" onClick={() => void load()}>{t("common.retry")}</button>
      </div>
    );

  return (
    <div className="wsx-admin" data-ai-id="admin.sos-prices">
      <p className="wsx-lead">{t("admin.lead")}</p>

      <section className="lx-card wsx-asec" aria-labelledby="wsx-a-docs">
        <div className="wsx-asec__h">
          <span className="wsx-duty__ic" aria-hidden><FileText /></span>
          <div>
            <h2 className="cx-h3" id="wsx-a-docs">{t("admin.docs")}</h2>
            <p className="wsx-note">{t("admin.docsLead")}</p>
          </div>
        </div>
        <div className="wsx-arows" role="table" aria-labelledby="wsx-a-docs">
          <div className="wsx-arow wsx-arow--head" role="row">
            <span role="columnheader">{t("admin.colDoc")}</span>
            <span role="columnheader">{t("admin.colPrice")}</span>
            <span role="columnheader">{t("admin.colMinutes")}</span>
            <span role="columnheader">{t("admin.colSale")}</span>
            <span role="columnheader" className="sr-only">{t("admin.edit")}</span>
          </div>
          {(docs ?? []).map((d) => (
            <DocRow key={d.code} d={d} onSaved={load} />
          ))}
        </div>
      </section>

      <TimeoutCard value={timeout} onSaved={load} />

      <section className="lx-card wsx-asec" aria-labelledby="wsx-a-att">
        <div className="wsx-asec__h">
          <span className="wsx-duty__ic" aria-hidden><Gavel /></span>
          <div>
            <h2 className="cx-h3" id="wsx-a-att">{t("admin.att")}</h2>
            <p className="wsx-note">{t("admin.attLead")}</p>
          </div>
        </div>
        <div className="wsx-adirs">
          {(att ?? []).map((c) => (rawAtt[c.direction] ? <AttCard key={c.direction} c={c} raw={rawAtt[c.direction]} onSaved={load} /> : null))}
        </div>
      </section>
    </div>
  );
}

function DocRow({ d, onSaved }: { d: DocOffer; onSaved: () => Promise<void> }) {
  const t = useTranslations("wsos");
  const [edit, setEdit] = useState(false);
  const [price, setPrice] = useState(str(d.price));
  const [minutes, setMinutes] = useState(str(d.minutes));
  const [enabled, setEnabled] = useState(d.enabled);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const lock = useRef(false);
  const v = { price: num(price), minutes: num(minutes), enabled };
  const issue = docPriceIssue(v);
  const reset = () => {
    setPrice(str(d.price));
    setMinutes(str(d.minutes));
    setEnabled(d.enabled);
    setNote("");
  };
  async function save() {
    if (issue || lock.current || v.price === null || v.minutes === null) return;
    lock.current = true;
    setBusy(true);
    setNote("");
    try {
      await saveDocPrice(d.code, { revision: d.revision, price: v.price, minutes: v.minutes, enabled });
      notify.success(t("admin.saved"));
      setEdit(false);
      await onSaved();
    } catch (e) {
      if (faultOf(e) === "conflict") {
        // Old: what this edit started from; new: what the server holds now.
        const fresh = await getUrgentDocs().then((x) => x.catalog.find((c) => c.code === d.code), () => undefined);
        setNote(t("admin.conflict", { old: `${sum(t, d.price)} · ${minutesText(t, d.minutes)}`, new: fresh ? `${sum(t, fresh.price)} · ${minutesText(t, fresh.minutes)}` : "—" }));
        setEdit(false);
        await onSaved();
      } else setNote(faultText(t, e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <div className={`wsx-arow${edit ? " is-edit" : ""}`} role="row" data-code={d.code}>
      <span role="cell" className="wsx-arow__name">{d.title || d.code}</span>
      {edit ? (
        <>
          <span role="cell"><input className="wsx-input wsx-input--num" inputMode="numeric" value={price} onChange={(e) => setPrice(e.target.value.replace(/[^\d]/g, ""))} aria-label={t("admin.colPrice")} aria-invalid={issue === "price"} disabled={busy} /></span>
          <span role="cell"><input className="wsx-input wsx-input--num" inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value.replace(/[^\d]/g, ""))} aria-label={t("admin.colMinutes")} aria-invalid={issue === "minutes"} disabled={busy} /></span>
          <span role="cell">
            <button type="button" role="switch" aria-checked={enabled} className="wsx-switch wsx-switch--mini" onClick={() => setEnabled(!enabled)} disabled={busy} aria-label={t("admin.colSale")}>
              <span className="wsx-switch__sw" aria-hidden />
              <span className="wsx-switch__t">{enabled ? t("admin.onSale") : t("admin.offSale")}</span>
            </button>
          </span>
          <span role="cell" className="wsx-arow__acts">
            <button type="button" className="btn btn--line btn--sm" onClick={() => (reset(), setEdit(false))} disabled={busy}>{t("admin.cancelEdit")}</button>
            <button type="button" className="btn btn--pri btn--sm" onClick={save} disabled={busy || !!issue}>{busy ? t("common.saving") : t("common.save")}</button>
          </span>
          {issue ? <span className="wsx-err wsx-arow__full" role="alert">{t(`admin.issue.${issue}`)}</span> : null}
          <span className="wsx-arow__full wsx-preview">
            <b>{t("admin.preview")}:</b>{" "}
            {enabled && !issue ? `${d.title} — ${sum(t, v.price)} · ${t("doc.prep", { time: minutesText(t, v.minutes) })}` : t("admin.previewOff")}
          </span>
        </>
      ) : (
        <>
          <span role="cell" className="wsx-arow__v">{sum(t, d.price)}</span>
          <span role="cell" className="wsx-arow__v">{minutesText(t, d.minutes)}</span>
          <span role="cell"><span className={`wsx-pill wsx-pill--${d.enabled ? "ok" : "gray"}`}>{d.enabled ? t("admin.onSale") : t("admin.offSale")}</span></span>
          <span role="cell" className="wsx-arow__acts">
            <button type="button" className="btn btn--line btn--sm" onClick={() => (reset(), setEdit(true))} data-ai-id={`admin.sos-prices.edit.${d.code}`}>{t("admin.edit")}</button>
          </span>
        </>
      )}
      {note ? <span className="wsx-warn wsx-arow__full" role="alert">{note}</span> : null}
    </div>
  );
}

function TimeoutCard({ value, onSaved }: { value: { seconds: number; revision: number } | null; onSaved: () => Promise<void> }) {
  const t = useTranslations("wsos");
  const [sec, setSec] = useState(value ? String(value.seconds) : "");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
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
    if (bad || busy || !value || n === null) return;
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
      setBusy(false);
    }
  }
  return (
    <section className="lx-card wsx-asec" aria-labelledby="wsx-a-to">
      <div className="wsx-asec__h">
        <span className="wsx-duty__ic" aria-hidden><Timer /></span>
        <div>
          <h2 className="cx-h3" id="wsx-a-to">{t("admin.timeout")}</h2>
          <p className="wsx-note">{t("admin.timeoutLead")}</p>
        </div>
      </div>
      <div className="wsx-atimeout">
        <label className="wsx-field">
          <span className="wsx-field__l">{t("admin.seconds")}</span>
          <input className="wsx-input wsx-input--num" inputMode="numeric" value={sec} onChange={(e) => setSec(e.target.value.replace(/[^\d]/g, ""))} aria-invalid={bad} disabled={busy} data-ai-id="admin.sos-prices.timeout" />
        </label>
        <button type="button" className="btn btn--pri" onClick={save} disabled={busy || bad || n === value.seconds}>{busy ? t("common.saving") : t("common.save")}</button>
      </div>
      {bad ? <span className="wsx-err" role="alert">{t("admin.issue.seconds")}</span> : null}
      {note ? <p className="wsx-warn" role="alert">{note}</p> : null}
    </section>
  );
}

type RawAtt = { enabled: boolean; fee: number | null; minutes: number | null; holdMinutes: number | null; options: VisitOption[]; revision: number };
function AttCard({ c, raw, onSaved }: { c: AttendanceOffer; raw: RawAtt; onSaved: () => Promise<void> }) {
  const t = useTranslations("wsos");
  const init = () => ({ enabled: raw.enabled, fee: str(raw.fee), minutes: str(raw.minutes), hold: str(raw.holdMinutes), options: raw.options.map((o) => ({ label: o.label, price: str(o.price) })) });
  const [f, setF] = useState(init);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const v = { enabled: f.enabled, fee: num(f.fee), minutes: num(f.minutes), holdMinutes: num(f.hold), options: f.options.map((o) => ({ label: o.label, price: num(o.price) })) };
  const issue = attendancePriceIssue(v);
  const dirty = JSON.stringify(f) !== JSON.stringify(init());
  const issueKey = issue === "minutes" ? "consult" : issue;
  async function save() {
    if (issue || busy) return;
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
    } catch (e) {
      if (faultOf(e) === "conflict") {
        const fresh = await getAttendance().then((x) => x.catalog.find((k) => k.direction === c.direction), () => undefined);
        const line = (fee: number | null, min: number | null, opts: VisitOption[]) => `${t("att.fee", { price: sum(t, fee), min: minutesText(t, min) })} · ${opts.map((o) => fmtUzs(o.price ?? 0)).join(" / ")}`;
        setNote(t("admin.conflict", { old: line(raw.fee, raw.minutes, raw.options), new: fresh ? line(fresh.fee, fresh.minutes, fresh.options) : "—" }));
        await onSaved();
      } else setNote(faultText(t, e));
    } finally {
      setBusy(false);
    }
  }
  const setOpt = (i: number, patch: Partial<{ label: string; price: string }>) => setF((cur) => ({ ...cur, options: cur.options.map((o, k) => (k === i ? { ...o, ...patch } : o)) }));
  return (
    <div className="wsx-adir" data-direction={c.direction}>
      <div className="wsx-adir__h">
        <b>{t(`dir.${c.direction}`)}</b>
        <button type="button" role="switch" aria-checked={f.enabled} className="wsx-switch wsx-switch--mini" onClick={() => setF((cur) => ({ ...cur, enabled: !cur.enabled }))} disabled={busy}>
          <span className="wsx-switch__sw" aria-hidden />
          <span className="wsx-switch__t">{f.enabled ? t("admin.onSale") : t("admin.offSale")}</span>
        </button>
      </div>
      <div className="wsx-adir__nums">
        <label className="wsx-field"><span className="wsx-field__l">{t("admin.fee")}</span><input className="wsx-input wsx-input--num" inputMode="numeric" value={f.fee} onChange={(e) => setF((cur) => ({ ...cur, fee: e.target.value.replace(/[^\d]/g, "") }))} disabled={busy} aria-invalid={issue === "fee"} /></label>
        <label className="wsx-field"><span className="wsx-field__l">{t("admin.consultMin")}</span><input className="wsx-input wsx-input--num" inputMode="numeric" value={f.minutes} onChange={(e) => setF((cur) => ({ ...cur, minutes: e.target.value.replace(/[^\d]/g, "") }))} disabled={busy} aria-invalid={issue === "minutes"} /></label>
        <label className="wsx-field"><span className="wsx-field__l">{t("admin.holdMin")}</span><input className="wsx-input wsx-input--num" inputMode="numeric" value={f.hold} onChange={(e) => setF((cur) => ({ ...cur, hold: e.target.value.replace(/[^\d]/g, "") }))} disabled={busy} aria-invalid={issue === "hold"} /></label>
      </div>
      <div className="wsx-adir__opts">
        {f.options.map((o, i) => (
          <fieldset key={i} className="wsx-adir__opt">
            <legend>{t("admin.option", { n: i + 1 })}</legend>
            <label className="wsx-field"><span className="wsx-field__l">{t("admin.optLabel")}</span><input className="wsx-input" value={o.label} maxLength={120} onChange={(e) => setOpt(i, { label: e.target.value })} disabled={busy} /></label>
            <label className="wsx-field"><span className="wsx-field__l">{t("admin.optPrice")}</span><input className="wsx-input wsx-input--num" inputMode="numeric" value={o.price} onChange={(e) => setOpt(i, { price: e.target.value.replace(/[^\d]/g, "") })} disabled={busy} /></label>
          </fieldset>
        ))}
      </div>
      <div className="wsx-preview">
        <b>{t("admin.preview")}:</b>{" "}
        {f.enabled && !issue ? (
          <>
            {t("att.fee", { price: sum(t, v.fee), min: minutesText(t, v.minutes) })} · <Clock aria-hidden className="wsx-ic-inline" /> {minutesText(t, v.holdMinutes)} ·{" "}
            {v.options.map((o) => `${o.label.trim()} — ${fmtUzs(o.price ?? 0)}`).join(" / ")}
          </>
        ) : (
          t("admin.previewOff")
        )}
      </div>
      {issue && issueKey ? <span className="wsx-err" role="alert">{t(`admin.issue.${issueKey}`)}</span> : null}
      {note ? <p className="wsx-warn" role="alert">{note}</p> : null}
      <div className="wsx-adir__foot">
        <button type="button" className="btn btn--line btn--sm" onClick={() => (setF(init()), setNote(""))} disabled={busy || !dirty}>{t("admin.cancelEdit")}</button>
        <button type="button" className="btn btn--pri btn--sm" onClick={save} disabled={busy || !dirty || !!issue} data-ai-id={`admin.sos-prices.att.${c.direction}`}>{busy ? t("common.saving") : t("common.save")}</button>
      </div>
    </div>
  );
}
