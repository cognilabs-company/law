"use client";

import "@/components/sos/wsos.css";
import "./workspace.css";
import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { CloudOff, FileCheck2, RotateCcw, Route } from "lucide-react";
import CheckBox from "@/components/CheckBox";
import Select from "@/components/Select";
import ListPager, { PAGE_STEP } from "@/components/ui/ListPager";
import { WsxEmpty, WsxSkeleton } from "@/components/sos/WsxState";
import { fmtDateTime } from "@/lib/date";
import { ApiError, isAborted, logApiError } from "@/lib/http";
import { notify } from "@/lib/toast";
import { alwaysProcedural, getRouting, ROUTE_FIELDS, routeDocument, type RouteField, type Routing, type Unrouted } from "@/lib/services/workspaceDocuments";
import { specialtyKey } from "@/lib/services/workspaceSos";

// Clients' document requests the catalogue could not place: someone reads
// what is needed and names the practice area, and only then do matching
// specialists see it. Until that no lawyer is offered the work.
export default function DocumentRouting() {
  const t = useTranslations("ws.routing");
  const [data, setData] = useState<Routing | null>(null);
  const [failed, setFailed] = useState<"" | "load" | "denied">("");
  const [tries, setTries] = useState(0);
  const [count, setCount] = useState(PAGE_STEP);
  const reload = () => setTries((n) => n + 1);

  useEffect(() => {
    const ctl = new AbortController();
    getRouting(ctl.signal)
      .then((d) => {
        setData(d);
        setFailed("");
      })
      .catch((e) => {
        if (isAborted(e)) return;
        logApiError("workspace.routing", e);
        setFailed(e instanceof ApiError && (e.status === 401 || e.status === 403) ? "denied" : "load");
      });
    return () => ctl.abort();
  }, [tries]);
  const retry = <button type="button" className="btn btn--line btn--sm" onClick={reload}><RotateCcw />{t("retry")}</button>;

  return (
    <div className="wsx-admin ws" data-ai-id="admin.documentRouting">
      <header className="wsx-ahead">
        <span className="wsx-ahead__ic" aria-hidden><Route /></span>
        <div className="wsx-ahead__m">
          <h1 className="wsx-ahead__t">{t("title")}</h1>
          <p className="wsx-lead">{t("lead")}</p>
        </div>
      </header>
      {failed && data ? <div className="wsx-warn wsx-warn--row" role="alert"><span>{t("stale")}</span>{retry}</div> : null}
      {failed && !data ? <WsxEmpty icon={<CloudOff />} tone="err" title={t(failed === "denied" ? "denied" : "failed")}>{failed === "denied" ? null : retry}</WsxEmpty> : null}
      {!data && !failed ? <WsxSkeleton label={t("loading")} rows={3} /> : null}
      {data && !data.items.length ? <WsxEmpty icon={<FileCheck2 />} title={t("none")} text={t("noneText")} /> : null}
      {data?.items.slice(0, count).map((x) => (
        <Request key={x.id} x={x} specialties={data.specialties} onGone={() => setData((d) => (d ? { ...d, items: d.items.filter((i) => i.id !== x.id) } : d))} onReload={reload} />
      ))}
      {data?.items.length ? <ListPager count={Math.min(count, data.items.length)} total={data.items.length} onMore={() => setCount(count + PAGE_STEP)} onLess={() => setCount(PAGE_STEP)} /> : null}
    </div>
  );
}

function Request({ x, specialties, onGone, onReload }: { x: Unrouted; specialties: string[]; onGone: () => void; onReload: () => void }) {
  const t = useTranslations("ws.routing");
  const td = useTranslations("wsos");
  const locale = useLocale();
  const [field, setField] = useState<RouteField | "">("");
  const [spec, setSpec] = useState("");
  const [court, setCourt] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const fixed = alwaysProcedural(field);
  const name = (v: string) => {
    const k = specialtyKey(v);
    return k ? td(`pro.spec.${k}`) : v;
  };

  async function send() {
    if (!field || busy) return;
    setBusy(true);
    setErr("");
    try {
      const r = await routeDocument(x, { direction: field, specialty: spec, procedural: court });
      if (r.eligible) notify.success(t(r.procedural ? "sentAdvocates" : "sent", { n: r.eligible }));
      else notify.warning(t("nobody"));
      onGone();
    } catch (e) {
      logApiError("workspace.routing.save", e);
      const s = e instanceof ApiError ? e.status : 0;
      setErr(t(s === 403 ? "denied" : s === 404 || s === 409 ? "changed" : "saveFailed"));
      if (s === 404 || s === 409 || s === 0 || s >= 500) onReload();
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="wsx-asec" aria-label={x.title} data-request={x.id}>
      <div className="ws-doc__h">
        <div className="ws-doc__t">
          <h2 className="cx-h3">{x.title}</h2>
          <p className="wsx-note">{[x.kind && x.kind !== x.title ? x.kind : "", x.at ? fmtDateTime(x.at, locale) : ""].filter(Boolean).join(" · ")}</p>
        </div>
      </div>
      {x.need ? <p className="ws-note">{x.need}</p> : <p className="wsx-note">{t("noNeed")}</p>}
      <div className="ws-two">
        <div className="wsx-field">
          <span className="wsx-field__l">{t("field")}</span>
          <Select value={field} onChange={(v) => setField(v as RouteField)} ariaLabel={t("field")} placeholder={t("choose")} options={ROUTE_FIELDS.map((f) => ({ value: f, label: td(`dir.${f}`) }))} />
        </div>
        <div className="wsx-field">
          <span className="wsx-field__l">{t("spec")}</span>
          <Select value={spec} onChange={setSpec} ariaLabel={t("spec")} options={[{ value: "", label: t("anySpec") }, ...specialties.map((s) => ({ value: s, label: name(s) }))]} />
        </div>
      </div>
      <CheckBox checked={fixed || court} onChange={setCourt} disabled={fixed || busy} hint={t(fixed ? "courtFixed" : "courtHint")}>{t("court")}</CheckBox>
      {err ? <p className="wsx-err" role="alert">{err}</p> : null}
      <div className="ws-doc__acts">
        <button type="button" className="btn btn--pri btn--sm" onClick={() => void send()} disabled={!field || busy} aria-busy={busy}>{t(busy ? "sending" : "send")}</button>
      </div>
    </section>
  );
}
