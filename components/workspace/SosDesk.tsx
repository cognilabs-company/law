"use client";

import "@/components/sos/wsos.css";
import "./workspace.css";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { ArrowLeft, CloudOff, HeartHandshake, MapPin, Phone, RotateCcw, Siren, Star } from "lucide-react";
import CallRoom from "@/components/chat/CallRoom";
import Select from "@/components/Select";
import PersonName from "@/components/ui/PersonName";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { WsxEmpty, WsxSkeleton } from "@/components/sos/WsxState";
import { useNow } from "@/components/sos/useNow";
import { fmtAge, fmtNum, fmtRating } from "@/lib/date";
import { ApiError, isAborted, logApiError } from "@/lib/http";
import { regionLabel } from "@/lib/labels";
import { notify } from "@/lib/toast";
import { joinCall, normCall, type LiveKitJoin } from "@/lib/services/backend";
import { fmtCountdown, secondsLeft } from "@/lib/services/workspaceSos";
import { ROUTE_FIELDS } from "@/lib/services/workspaceDocuments";
import {
  askSosLocation,
  claimSos,
  closeSos,
  deskStage,
  getSosCandidates,
  getSosCase,
  offerSos,
  sendSosPayment,
  setSosArea,
  SOS_PROVIDERS,
  SOS_SUM_MAX,
  takeable,
  type Candidate,
  type DeskCase,
  type DeskItem,
  type SosProvider,
} from "@/lib/services/workspaceSosDesk";
import MoneyField from "./MoneyField";
import { useSosDesk } from "./useSosDesk";
import { useSosKind, useSpecialtyName } from "./sosText";

type Call = { roomId: string; callId: string; lk: LiveKitJoin | null; caller: boolean };
const TONE = { take: "red", talk: "blue", pay: "warn", assign: "warn", offered: "blue", working: "ok" } as const;

// The operator's SOS desk: take the call, name the practice area, send the
// payment link, pass the paid case to an advocate. Cases wait in one queue
// shared by every operator; a taken one stays with whoever took it.
export default function SosDesk() {
  const t = useTranslations("ws.sosDesk");
  const te = useTranslations("enums");
  const locale = useLocale();
  const kindOf = useSosKind();
  const asked = useSearchParams().get("sos") ?? "";
  const { queue, failed, read } = useSosDesk(true);
  const [openId, setOpenId] = useState(asked);
  const [seen, setSeen] = useState(asked);
  if (asked !== seen) {
    setSeen(asked);
    if (asked) setOpenId(asked);
  }
  const [call, setCall] = useState<Call | null>(null);
  const [busy, setBusy] = useState("");
  const now = useNow(true, 30_000);
  const items = queue?.items ?? [];
  const open = items.find((x) => x.id === openId) ?? null;

  async function take(x: DeskItem) {
    if (busy) return;
    setBusy(x.id);
    setOpenId(x.id);
    try {
      const { call: raw } = await claimSos(x.id);
      if (raw) {
        const c = normCall(raw);
        if (c.id && c.roomId) setCall({ roomId: c.roomId, callId: c.id, caller: true, lk: c.livekitToken ? { url: c.livekitUrl, room: c.livekitRoom, token: c.livekitToken, hints: c.hints, quality: c.quality } : null });
      }
    } catch (e) {
      logApiError("sos.claim", e);
      const s = e instanceof ApiError ? e.status : 0;
      notify.error(t(s === 409 ? "takenByOther" : s === 403 ? "denied" : "failedAct"));
    } finally {
      setBusy("");
      void read();
    }
  }

  return (
    <div className="wsx-admin ws" data-ai-id="call_center.sos">
      <header className="wsx-ahead">
        <span className="wsx-ahead__ic" aria-hidden><Siren /></span>
        <div className="wsx-ahead__m">
          <h1 className="wsx-ahead__t">{t("title")}</h1>
          <p className="wsx-lead">{t("lead")}</p>
        </div>
      </header>
      {failed && queue ? <div className="wsx-warn wsx-warn--row" role="alert"><span>{t("stale")}</span><button type="button" className="btn btn--line btn--sm" onClick={() => void read()}><RotateCcw />{t("retry")}</button></div> : null}
      {failed && !queue ? <WsxEmpty icon={<CloudOff />} tone="err" title={t(failed === "denied" ? "denied" : "failed")}>{failed === "denied" ? null : <button type="button" className="btn btn--line btn--sm" onClick={() => void read()}><RotateCcw />{t("retry")}</button>}</WsxEmpty> : null}
      {!queue && !failed ? <WsxSkeleton label={t("loading")} rows={3} /> : null}
      {queue && !items.length ? <WsxEmpty icon={<HeartHandshake />} title={t("none")} text={t("noneText")} /> : null}
      {items.length ? (
        <div className={`ws-desk${open ? " is-open" : ""}`}>
          <ul className="ws-list ws-desk__list">
            {items.map((x) => {
              const st = deskStage(x);
              return (
                <li key={x.id}>
                  <div className="ws-row ws-row--static" aria-current={x.id === openId || undefined} data-sos={x.id}>
                    <button type="button" className="ws-row__open" onClick={() => setOpenId(x.id)}>
                      <b>{kindOf(x.kind)}</b>
                      <span className="ws-row__s">{[x.region ? regionLabel(te, x.region) : "", x.createdAt ? fmtAge(x.createdAt, locale, now) : ""].filter(Boolean).join(" · ")}</span>
                      <span className={`wsx-pill wsx-pill--${TONE[st]}`}>{t(`stages.${st}`)}</span>
                    </button>
                    {st === "take" && takeable(x) ? <button type="button" className="btn btn--pri btn--sm" disabled={!!busy} aria-busy={busy === x.id} onClick={() => void take(x)}>{t(x.kind === "urgent_document" ? "takeDoc" : "take")}</button> : null}
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="ws-desk__doc">
            {open ? (
              <>
                <button type="button" className="btn btn--line btn--sm ws-desk__back" onClick={() => setOpenId("")}><ArrowLeft />{t("toList")}</button>
                {open.mine ? (
                  <Case key={open.id} x={open} specialties={queue?.specialties ?? []} onChanged={() => void read()} onCall={setCall} />
                ) : (
                  <section className="wsx-asec">
                    <h2 className="cx-h3">{kindOf(open.kind)}</h2>
                    <p className="wsx-note">{t(takeable(open) ? "takeFirst" : "managerOnly")}</p>
                    {takeable(open) ? <div className="ws-doc__acts"><button type="button" className="btn btn--pri btn--sm" disabled={!!busy} onClick={() => void take(open)}>{t(open.kind === "urgent_document" ? "takeDoc" : "take")}</button></div> : null}
                  </section>
                )}
              </>
            ) : (
              <WsxEmpty icon={<Siren />} title={t("pick")} text={t("pickText")} />
            )}
          </div>
        </div>
      ) : null}
      {call ? createPortal(<CallRoom roomId={call.roomId} callId={call.callId} callType="audio" isCaller={call.caller} title={t("callTitle")} lk={call.lk} onEnd={() => { setCall(null); void read(); }} />, document.body) : null}
    </div>
  );
}

function Case({ x, specialties, onChanged, onCall }: { x: DeskItem; specialties: string[]; onChanged: () => void; onCall: (c: Call) => void }) {
  const t = useTranslations("ws.sosDesk");
  const td = useTranslations("wsos.dir");
  const te = useTranslations("enums");
  const kindOf = useSosKind();
  const spec = useSpecialtyName();
  const [full, setFull] = useState<DeskCase | null>(null);
  const [lost, setLost] = useState(false);
  const [tries, setTries] = useState(0);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [area, setArea] = useState(x.direction);
  const [narrow, setNarrow] = useState(x.specialty);
  const [sum, setSum] = useState<number | undefined>(undefined);
  const [provider, setProvider] = useState<SosProvider>("click");
  const stage = deskStage(x);
  const talking = stage === "talk" && !full?.hasPayment;
  const named = !!x.direction && area === x.direction && narrow === x.specialty;
  const sumOk = !!sum && Number.isInteger(sum) && sum > 0 && sum <= SOS_SUM_MAX;

  useEffect(() => {
    const ctl = new AbortController();
    getSosCase(x.id, ctl.signal)
      .then((c) => {
        setFull(c);
        setLost(false);
      })
      .catch((e) => {
        if (isAborted(e)) return;
        logApiError("sos.case", e);
        setLost(true);
      });
    return () => ctl.abort();
  }, [x.id, x.status, tries]);

  async function run(what: string, fn: () => Promise<unknown>, done: string) {
    if (busy) return;
    setBusy(what);
    setErr("");
    try {
      await fn();
      if (done) notify.success(done);
    } catch (e) {
      logApiError(`sos.${what}`, e);
      const s = e instanceof ApiError ? e.status : 0;
      setErr(t(s === 403 ? "denied" : s === 409 ? "moved" : "failedAct"));
    } finally {
      setBusy("");
      setTries((n) => n + 1);
      onChanged();
    }
  }
  async function pay() {
    if (!sumOk || !sum) return;
    if (await confirmDialog({ title: t("payAsk"), text: t("payAskText"), confirmLabel: t("paySend"), cancelLabel: t("back"), tone: "primary" })) await run("payment", () => sendSosPayment(x.id, sum, provider), t("paySent"));
  }
  async function close(status: "cancelled" | "false_alarm") {
    if (await confirmDialog({ title: t(`close.${status}`), text: t("closeText"), confirmLabel: t("closeOk"), cancelLabel: t("back"), tone: "danger" })) await run("close", () => closeSos(x.id, status), t("closed"));
  }
  async function rejoin() {
    if (!full?.roomId || !full.callId) return;
    await run("join", async () => onCall({ roomId: full.roomId, callId: full.callId, lk: await joinCall(full.roomId, full.callId), caller: false }), "");
  }

  const closable = x.kind !== "urgent_document" && x.kind !== "urgent_attendance";
  return (
    <section className="wsx-asec" aria-label={kindOf(x.kind)} data-stage={stage}>
      <div className="ws-doc__h">
        <div className="ws-doc__t">
          <h2 className="cx-h3">{kindOf(x.kind)}</h2>
          {full?.clientId ? <p className="wsx-note"><PersonName id={full.clientId} withPhone /></p> : null}
        </div>
        <span className={`wsx-pill wsx-pill--${TONE[stage]}`}>{t(`stages.${stage}`)}</span>
      </div>
      {lost ? <div className="wsx-warn wsx-warn--row" role="alert"><span>{t("caseFailed")}</span><button type="button" className="btn btn--line btn--sm" onClick={() => setTries((n) => n + 1)}><RotateCcw />{t("retry")}</button></div> : null}
      {full?.description ? <p className="ws-note">{full.description}</p> : null}
      <dl className="ws-facts">
        {([[t("region"), x.region ? regionLabel(te, x.region) : ""], [t("destination"), full?.destination ?? ""], [t("area"), !talking && x.direction ? td(x.direction) : ""], [t("spec"), !talking && x.specialty ? spec(x.specialty) : ""], [t("payment"), x.paid ? t("paid") : ""]] as const).filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
        {full?.advocateId ? <div><dt>{t("advocate")}</dt><dd><PersonName id={full.advocateId} /></dd></div> : null}
      </dl>

      {full && (stage === "talk" || stage === "pay") ? (
        <div className="ws-edit__acts">
          {full.callId && full.roomId ? <button type="button" className="btn btn--line btn--sm" disabled={!!busy} onClick={() => void rejoin()}><Phone />{t("rejoin")}</button> : null}
          {full.location === "granted" ? <span className="wsx-pill wsx-pill--ok"><MapPin aria-hidden />{t("located")}</span> : <button type="button" className="btn btn--line btn--sm" disabled={!!busy} onClick={() => void run("location", () => askSosLocation(x.id), t("locationAsked"))}><MapPin />{t(full.location === "requested" ? "locationAgain" : "locationAsk")}</button>}
        </div>
      ) : null}

      {talking ? (
        <>
          <div className="ws-step">
            <h3 className="wsx-field__l">{t("step1")}</h3>
            <div className="ws-two">
              <Select value={area} onChange={setArea} ariaLabel={t("area")} placeholder={t("areaPick")} disabled={!!busy} options={ROUTE_FIELDS.map((f) => ({ value: f, label: td(f) }))} />
              <Select value={narrow} onChange={setNarrow} ariaLabel={t("spec")} disabled={!!busy} options={[{ value: "", label: t("anySpec") }, ...specialties.map((s) => ({ value: s, label: spec(s) }))]} />
            </div>
            <div className="ws-doc__acts"><button type="button" className={`btn btn--sm ${named ? "btn--line" : "btn--pri"}`} disabled={!area || named || !!busy} onClick={() => void run("area", () => setSosArea(x.id, area, narrow), t("areaSaved"))}>{t(named ? "areaDone" : "areaSave")}</button></div>
          </div>
          <div className="ws-step" aria-disabled={!named}>
            <h3 className="wsx-field__l">{t("step2")}</h3>
            {named ? (
              <>
                <div className="ws-two">
                  <MoneyField value={sum} onChange={setSum} label={t("sum")} placeholder={t("sum")} disabled={!!busy} invalid={sum !== undefined && !sumOk} />
                  <Select value={provider} onChange={(v) => setProvider(v as SosProvider)} ariaLabel={t("provider")} disabled={!!busy} options={SOS_PROVIDERS.map((p) => ({ value: p, label: { click: "Click", atmos: "ATMOS" }[p] }))} />
                </div>
                <div className="ws-doc__acts"><button type="button" className="btn btn--pri btn--sm" disabled={!sumOk || !!busy} onClick={() => void pay()}>{t("paySend")}</button></div>
              </>
            ) : (
              <p className="wsx-note">{t("areaFirst")}</p>
            )}
          </div>
        </>
      ) : null}
      {stage === "pay" ? <p className="wsx-info"><span>{t("payWait")}</span></p> : null}
      {stage === "assign" ? <Candidates id={x.id} busy={!!busy} onOffer={(c) => void run("offer", () => offerSos(x.id, c.id), t("offered", { name: c.name }))} /> : null}
      {stage === "offered" ? <Countdown at={x.deadlineAt} onOver={onChanged} /> : null}
      {stage === "working" ? <p className="wsx-info"><span>{t(x.kind === "urgent_document" ? "docLate" : "workingText")}</span></p> : null}

      {err ? <p className="wsx-err" role="alert">{err}</p> : null}
      {closable ? (
        <div className="ws-doc__acts">
          <button type="button" className="btn btn--line btn--sm" disabled={!!busy} onClick={() => void close("false_alarm")}>{t("falseAlarm")}</button>
          <button type="button" className="btn btn--line btn--sm" disabled={!!busy} onClick={() => void close("cancelled")}>{t("cancelCase")}</button>
        </div>
      ) : null}
    </section>
  );
}

function Countdown({ at, onOver }: { at: string; onOver: () => void }) {
  const t = useTranslations("ws.sosDesk");
  const now = useNow(true);
  const left = at ? secondsLeft(at, now) : 0;
  const over = left <= 0;
  useEffect(() => {
    if (over) onOver();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the time runs out
  }, [over]);
  return <p className="wsx-info" role="timer"><span>{over ? t("offerOver") : t("offerWait", { time: fmtCountdown(left) })}</span></p>;
}

function Candidates({ id, busy, onOffer }: { id: string; busy: boolean; onOffer: (c: Candidate) => void }) {
  const t = useTranslations("ws.sosDesk");
  const te = useTranslations("enums");
  const locale = useLocale();
  const [list, setList] = useState<Candidate[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    const ctl = new AbortController();
    getSosCandidates(id, ctl.signal)
      .then((c) => {
        setList(c);
        setFailed(false);
      })
      .catch((e) => {
        if (isAborted(e)) return;
        logApiError("sos.candidates", e);
        setFailed(true);
      });
    return () => ctl.abort();
  }, [id, tries]);
  const again = <button type="button" className="btn btn--line btn--sm" onClick={() => setTries((n) => n + 1)}><RotateCcw />{t("refresh")}</button>;
  return (
    <div className="ws-step">
      <div className="ws-req__h"><h3 className="wsx-field__l">{t("step3")}</h3>{again}</div>
      {failed ? <p className="wsx-err" role="alert">{t("candFailed")}</p> : null}
      {!list && !failed ? <WsxSkeleton label={t("loading")} rows={2} /> : null}
      {list && !list.length ? <p className="wsx-note">{t("noCand")}</p> : null}
      {list?.length ? (
        <ul className="ws-req">
          {list.map((c) => (
            <li key={c.id} data-candidate={c.id}>
              <div className="ws-req__m">
                <b>{c.name}</b> {c.internal ? <span className="wsx-pill wsx-pill--blue">{t("internal")}</span> : null}
                <p>
                  {[c.region ? regionLabel(te, c.region) : "", c.km !== null ? t("km", { n: fmtNum(c.km, locale, 1) }) : "", c.years ? t("years", { n: c.years }) : ""].filter(Boolean).join(" · ")}
                  {c.rating ? <span className="ws-star"><Star aria-hidden />{fmtRating(c.rating, locale)}</span> : null}
                </p>
              </div>
              <button type="button" className="btn btn--pri btn--sm" disabled={busy} onClick={() => onOffer(c)}>{t("offer")}</button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
