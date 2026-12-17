"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ChevronDown, CircleDot, Grip, Headphones, Mic, MicOff, Pause, Phone, PhoneIncoming, PhoneMissed, PhoneOff, Play, RotateCw, Settings2, UserPlus, Users, Volume2 } from "lucide-react";
import { Link } from "@/i18n/navigation";
import Select from "@/components/Select";
import { prettyPhone } from "@/components/ccx/now/feed";
import { useNow } from "@/lib/crm/useCrm";
import { shortDateTime } from "@/lib/date";
import { currentTokenOwner } from "@/lib/http";
import { phone, type PhoneCall, type PhoneState } from "@/lib/phone/engine";
import { phoneEnded, type PhonePeer } from "@/lib/phone/api";
import { usePhone } from "@/lib/phone/usePhone";
import "./phone.css";

const DIGITS = "123456789*0#";
const GOOD = new Set(["saved", "adviceSent", "handedOver", "missedTaken", "talkOver"]);
// A press is heard by a robot operator only in a running call.
const talking = (c: PhoneCall) => ["active", "accepted", "transferred"].includes(c.status);

export default function PhonePanel({ owner }: { owner: string }) {
  const t = useTranslations("crm.phone");
  const s = usePhone();
  useEffect(() => {
    phone.start(owner);
    // Signed out: the phone stops at once. Otherwise the page tree is only
    // being mounted again (a language switch), and a live call goes on.
    return () => (currentTokenOwner() === owner ? phone.leave() : phone.stop());
  }, [owner]);

  if (s.elsewhere)
    return (
      <aside className="thp" aria-label={t("region")} data-layer-ignore="">
        <div className="thp-away">
          <Phone size={18} aria-hidden="true" />
          <span>
            <b>{t("elsewhere.title")}</b>
            {s.elsewhere.busy ? <small>{t("elsewhere.busy")}</small> : null}
          </span>
          {s.elsewhere.busy ? null : (
            <button type="button" className="thp-btn" onClick={phone.takeOver}>
              {t("elsewhere.take")}
            </button>
          )}
        </div>
      </aside>
    );
  if (!s.desk?.enabled && !s.call) return null;
  return (
    <aside className="thp" aria-label={t("region")} data-layer-ignore="">
      {s.open ? <Panel s={s} /> : null}
      <Launcher s={s} />
    </aside>
  );
}

function useStatusLabel() {
  const t = useTranslations("crm.phone");
  return (status: string) => t(`s.${t.has(`s.${status}`) ? status : "other"}`);
}

function Clock({ since }: { since: number }) {
  const now = useNow(1000);
  if (!since || now < since) return null;
  const sec = Math.floor((now - since) / 1000);
  return (
    <span className="thp-num">
      {Math.floor(sec / 60)}:{String(sec % 60).padStart(2, "0")}
    </span>
  );
}

function Launcher({ s }: { s: PhoneState }) {
  const t = useTranslations("crm.phone");
  const status = useStatusLabel();
  const asking = s.call ? 0 : s.rings.length + (s.desk?.ringing.length ?? 0);
  const on = !!s.call && !phoneEnded(s.call.status);
  return (
    <button type="button" className="thp-launch" data-st={asking ? "ring" : on ? "call" : s.ready ? "ready" : "break"} aria-expanded={s.open} aria-label={s.open ? t("collapse") : t("open")} onClick={() => phone.setOpen(!s.open)}>
      {asking ? <PhoneIncoming size={18} aria-hidden="true" /> : <Phone size={18} aria-hidden="true" />}
      <b>{s.call ? status(s.call.status) : t(s.ready ? "state.ready" : "state.break")}</b>
      {on && s.call ? <Clock since={s.call.since} /> : null}
      {asking ? <i className="thp-count">{asking}</i> : null}
    </button>
  );
}

function Panel({ s }: { s: PhoneState }) {
  const t = useTranslations("crm.phone");
  return (
    <section className="thp-panel">
      <header className="thp-head">
        <span>
          <b>{t("title")}</b>
          {s.desk?.extension ? <small>{t("ext", { n: s.desk.extension })}</small> : null}
        </span>
        <button type="button" className="thp-x" onClick={() => phone.setOpen(false)} aria-label={t("collapse")} title={t("collapse")}>
          <ChevronDown size={20} aria-hidden="true" />
        </button>
      </header>
      <div aria-live="polite" className="thp-live">
        {s.notice ? (
          <p className="thp-note" data-tone={GOOD.has(s.notice) ? "ok" : "warn"}>
            {t(`msg.${s.notice}`)}
          </p>
        ) : null}
      </div>
      {s.call ? phoneEnded(s.call.status) ? <Result key={s.call.id} s={s} call={s.call} /> : <InCall key={s.call.id} s={s} call={s.call} /> : <Waiting s={s} />}
    </section>
  );
}

// ── Between calls ──────────────────────────────────────────────────────
type Tab = "dial" | "missed" | "staff" | "watch";

function Waiting({ s }: { s: PhoneState }) {
  const t = useTranslations("crm.phone");
  const uid = useId();
  const desk = s.desk;
  const tabs: { key: Tab; icon: ReactNode; n?: number }[] = [
    ...(desk?.operator ? [{ key: "dial" as const, icon: <Phone size={17} /> }, { key: "missed" as const, icon: <PhoneMissed size={17} />, n: s.missed.length }] : []),
    { key: "staff", icon: <Users size={17} /> },
    ...(desk?.supervisor ? [{ key: "watch" as const, icon: <Headphones size={17} /> }] : []),
  ];
  const [want, setTab] = useState<Tab>("dial");
  const tab = tabs.some((x) => x.key === want) ? want : tabs[0].key;
  return (
    <>
      {desk?.ringing.map((r) => (
        <Asking key={r.id} what={t(`in.${["conference", "transfer"].includes(r.mode) ? r.mode : "internal"}`)} who={r.name} busy={s.working} no={t("decline")} onYes={() => phone.accept(r)} onNo={() => phone.decline(r)} />
      ))}
      {s.ready ? s.rings.map((r) => <Asking key={r.callId} what={t("in.customer")} who={r.number ? prettyPhone(r.number) : t("in.hidden")} busy={s.working} no={t("skip")} onYes={() => phone.answer(r)} onNo={() => phone.skip(r)} />) : null}

      <div className="thp-duty" data-on={s.ready || undefined}>
        {s.ready ? (
          <button type="button" className="thp-btn" disabled={s.working} onClick={() => void phone.ready(false)}>
            <Pause size={16} aria-hidden="true" />
            {t("goBreak")}
          </button>
        ) : (
          <>
            <button type="button" className="thp-btn thp-btn--main" disabled={s.working} onClick={() => void phone.ready(true)}>
              <Mic size={16} aria-hidden="true" />
              {t("goReady")}
            </button>
            {desk?.operator ? <small>{t("breakHint")}</small> : null}
          </>
        )}
      </div>

      {tabs.length > 1 ? (
        <div className="thp-tabs" role="tablist" aria-label={t("title")}>
          {tabs.map((x) => (
            <button key={x.key} type="button" role="tab" id={`${uid}${x.key}`} aria-selected={tab === x.key} aria-controls={`${uid}pane`} onClick={() => setTab(x.key)}>
              <span aria-hidden="true">{x.icon}</span>
              {t(`tabs.${x.key}`)}
              {x.n ? <i className="thp-count">{x.n}</i> : null}
            </button>
          ))}
        </div>
      ) : null}
      <div id={`${uid}pane`} role={tabs.length > 1 ? "tabpanel" : undefined} aria-labelledby={tabs.length > 1 ? `${uid}${tab}` : undefined} className="thp-pane">
        {tab === "dial" ? <Dial s={s} /> : tab === "missed" ? <Missed s={s} onTaken={() => setTab("dial")} /> : tab === "watch" ? <Watch s={s} /> : <Staff s={s} />}
      </div>
    </>
  );
}

function Asking({ what, who, busy, no, onYes, onNo }: { what: string; who: string; busy: boolean; no: string; onYes: () => void; onNo: () => void }) {
  const t = useTranslations("crm.phone");
  return (
    <div className="thp-ask" role="alert">
      <span className="thp-ask__ic" aria-hidden="true">
        <PhoneIncoming size={20} />
      </span>
      <span className="thp-ask__t">
        <small>{what}</small>
        <b className="thp-num">{who}</b>
      </span>
      <div className="thp-two">
        <button type="button" className="thp-btn" disabled={busy} onClick={onNo}>
          {no}
        </button>
        <button type="button" className="thp-btn thp-btn--ok" disabled={busy} onClick={onYes}>
          <Phone size={16} aria-hidden="true" />
          {t("answer")}
        </button>
      </div>
    </div>
  );
}

function Dial({ s }: { s: PhoneState }) {
  const t = useTranslations("crm.phone");
  return (
    <form
      className="thp-col"
      onSubmit={(e) => {
        e.preventDefault();
        void phone.dialNumber();
      }}
    >
      <label className="thp-field">
        <span>{t("number")}</span>
        <input type="tel" inputMode="tel" autoComplete="off" placeholder="+998 90 000 00 00" value={s.number} onChange={(e) => phone.setNumber(e.target.value)} maxLength={32} />
      </label>
      {s.canRetry ? (
        <>
          <button type="button" className="thp-btn thp-btn--main" disabled={s.working} onClick={() => void phone.retry()}>
            <RotateCw size={16} aria-hidden="true" />
            {t("retry")}
          </button>
          <small>{t("retryHint")}</small>
        </>
      ) : (
        <button type="submit" className="thp-btn thp-btn--main" disabled={s.working || !s.number.trim()} aria-busy={s.working || undefined}>
          <Phone size={16} aria-hidden="true" />
          {t("call")}
        </button>
      )}
    </form>
  );
}

function Missed({ s, onTaken }: { s: PhoneState; onTaken: () => void }) {
  const t = useTranslations("crm.phone");
  const locale = useLocale();
  if (!s.missed.length) return <p className="thp-none">{t("missed.none")}</p>;
  return (
    <ul className="thp-list">
      {s.missed.map((m) => (
        <li key={m.id}>
          <span>
            <b className="thp-num">••• {m.lastFour}</b>
            <small>{shortDateTime(m.when, locale)}</small>
          </span>
          <button type="button" className="thp-btn" disabled={s.working} onClick={() => void phone.takeMissed(m.id).then((ok) => ok && onTaken())}>
            {t("missed.take")}
          </button>
        </li>
      ))}
    </ul>
  );
}

function PeerLine({ p }: { p: PhonePeer }) {
  const t = useTranslations("crm.phone.peer");
  const st = ["ready", "busy", "break"].includes(p.status) ? p.status : "offline";
  return (
    <span>
      <b>{p.name || p.extension}</b>
      <small>
        <i className="thp-dot" data-st={st} aria-hidden="true" />
        {p.extension} · {t(st)}
      </small>
    </span>
  );
}

function Staff({ s }: { s: PhoneState }) {
  const t = useTranslations("crm.phone");
  const peers = s.desk?.peers ?? [];
  return (
    <>
      {s.desk?.operator ? null : <small>{t("noDial")}</small>}
      {peers.length ? (
        <ul className="thp-list">
          {peers.map((p) => (
            <li key={p.extension}>
              <PeerLine p={p} />
              <button type="button" className="thp-btn thp-btn--sq" disabled={s.working || p.status !== "ready"} onClick={() => void phone.callPeer(p)} aria-label={t("staff.call", { name: p.name || p.extension })} title={t("staff.call", { name: p.name || p.extension })}>
                <Phone size={17} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="thp-none">{t("staff.none")}</p>
      )}
    </>
  );
}

function Watch({ s }: { s: PhoneState }) {
  const t = useTranslations("crm.phone");
  const status = useStatusLabel();
  return (
    <>
      {s.live?.totals.length ? (
        <>
          <h4 className="thp-cap">{t("watch.day")}</h4>
          <dl className="thp-sum">
            {s.live.totals.map((x) => (
              <div key={x.status}>
                <dt>{t(`count.${t.has(`count.${x.status}`) ? x.status : "other"}`)}</dt>
                <dd className="thp-num">{x.count}</dd>
              </div>
            ))}
          </dl>
        </>
      ) : null}
      <h4 className="thp-cap">{t("watch.now")}</h4>
      {s.live?.live.length ? (
        <ul className="thp-list">
          {s.live.live.map((l) => (
            <li key={l.id} className="is-tall">
              <span>
                <b>{l.operator}</b>
                <small>{status(l.status)}</small>
              </span>
              <div className="thp-two">
                {(["listen", "join"] as const).map((how) => (
                  <button key={how} type="button" className="thp-btn" disabled={s.working || l.status !== "active"} onClick={() => void phone.monitor(l.id, l.operator, how)}>
                    {how === "listen" ? <Headphones size={16} aria-hidden="true" /> : <Mic size={16} aria-hidden="true" />}
                    {t(`watch.${how}`)}
                  </button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="thp-none">{t("watch.none")}</p>
      )}
    </>
  );
}

// ── In a call ──────────────────────────────────────────────────────────
type Sub = "keys" | "people" | "record" | "device";

function InCall({ s, call }: { s: PhoneState; call: PhoneCall }) {
  const t = useTranslations("crm.phone");
  const status = useStatusLabel();
  const [sub, setSub] = useState<Sub | null>(null);
  const customer = call.kind === "external";
  const open = talking(call);
  const heard = s.audio === "on" || s.audio === "blocked";
  const toggle = (k: Sub) => ({ "aria-expanded": sub === k, onClick: () => setSub((cur) => (cur === k ? null : k)) });
  return (
    <>
      <div className="thp-who">
        <b className="thp-num">{call.peer ? (customer ? prettyPhone(call.peer) : call.peer) : t("title")}</b>
        <span>
          {status(call.status)} <Clock since={call.since} />
        </span>
        {customer && call.leadId ? (
          <Link href={`/admin/crm/leads/${call.leadId}`} className="thp-link">
            {t("card")}
          </Link>
        ) : null}
      </div>

      {call.kind === "monitor" ? <p className="thp-note">{t(call.listen ? "monitor.listen" : "monitor.join")}</p> : null}
      {s.advice && customer ? (
        <p className="thp-advice" role="status">
          <small>{t("advice.from")}</small>
          {s.advice}
        </p>
      ) : null}
      <Sound s={s} call={call} />
      {s.held ? <p className="thp-note">{t("held")}</p> : null}
      {s.recording ? <p className="thp-note">{t("record.on")}</p> : null}

      {call.kind === "monitor" ? <Advise busy={s.working} /> : null}

      {heard ? (
        <div className="thp-acts">
          {call.listen ? null : (
            <>
              <button type="button" aria-pressed={s.muted} disabled={s.working || s.held} onClick={() => void phone.mute()}>
                {s.muted ? <MicOff size={20} aria-hidden="true" /> : <Mic size={20} aria-hidden="true" />}
                {t(s.muted ? "act.unmute" : "act.mute")}
              </button>
              <button type="button" aria-pressed={s.held} disabled={s.working} onClick={() => void phone.hold()}>
                {s.held ? <Play size={20} aria-hidden="true" /> : <Pause size={20} aria-hidden="true" />}
                {t(s.held ? "act.resume" : "act.hold")}
              </button>
            </>
          )}
          {customer ? (
            <>
              <button type="button" disabled={!open} {...toggle("keys")}>
                <Grip size={20} aria-hidden="true" />
                {t("act.keys")}
              </button>
              <button type="button" disabled={!open || !!s.invite} {...toggle("people")}>
                <UserPlus size={20} aria-hidden="true" />
                {t("act.people")}
              </button>
              <button type="button" disabled={!open || s.recording} {...toggle("record")}>
                <CircleDot size={20} aria-hidden="true" />
                {t("act.record")}
              </button>
            </>
          ) : null}
          {s.devices.length ? (
            <button type="button" {...toggle("device")}>
              <Settings2 size={20} aria-hidden="true" />
              {t("act.device")}
            </button>
          ) : null}
        </div>
      ) : null}

      {s.invite ? <Joining s={s} /> : null}
      {heard && sub === "keys" && customer && open ? (
        <div className="thp-keys" role="group" aria-label={t("act.keys")}>
          {[...DIGITS].map((d) => (
            <button key={d} type="button" onClick={() => phone.digit(d)}>
              {d}
            </button>
          ))}
        </div>
      ) : null}
      {heard && sub === "record" && customer && open && !s.recording ? (
        <div className="thp-box">
          <b>{t("record.title")}</b>
          <q>{t("record.say")}</q>
          <button type="button" className="thp-btn thp-btn--main" disabled={s.working} onClick={() => void phone.record().then((ok) => ok && setSub(null))}>
            <CircleDot size={16} aria-hidden="true" />
            {t("record.yes")}
          </button>
          <button type="button" className="thp-btn" onClick={() => setSub(null)}>
            {t("record.no")}
          </button>
        </div>
      ) : null}
      {heard && sub === "people" && customer && open && !s.invite ? <Colleagues s={s} /> : null}
      {heard && sub === "device" ? <Devices s={s} /> : null}

      <button type="button" className="thp-btn thp-btn--end" disabled={s.ending} aria-busy={s.ending || undefined} onClick={() => void phone.hangup()}>
        <PhoneOff size={17} aria-hidden="true" />
        {t(call.kind === "monitor" ? "monitor.leave" : "act.end")}
      </button>
    </>
  );
}

function Sound({ s, call }: { s: PhoneState; call: PhoneCall }) {
  const t = useTranslations("crm.phone.audio");
  if (s.audio === "on" || s.ending) return null;
  if (s.audio === "connecting" || s.audio === "reconnecting")
    return (
      <p className="thp-note" role="status">
        {t(s.audio)}
      </p>
    );
  // Only a customer's call or a monitored one can be joined again.
  const again = s.audio !== "blocked" && (call.kind === "external" || call.kind === "monitor");
  const redial = call.status === "prepared" && !call.inbound;
  return (
    <div className="thp-box">
      <b>{t(s.audio === "blocked" ? "blocked" : "lost")}</b>
      {s.audio === "blocked" ? (
        <button type="button" className="thp-btn thp-btn--main" disabled={s.working} onClick={() => void phone.unlock()}>
          <Volume2 size={16} aria-hidden="true" />
          {t("unlock")}
        </button>
      ) : again ? (
        <button type="button" className="thp-btn thp-btn--main" disabled={s.working} onClick={() => void phone.reconnect()}>
          <RotateCw size={16} aria-hidden="true" />
          {t(redial ? "redial" : "reconnect")}
        </button>
      ) : null}
    </div>
  );
}

function Joining({ s }: { s: PhoneState }) {
  const t = useTranslations("crm.phone.invite");
  const inv = s.invite;
  if (!inv) return null;
  return (
    <div className="thp-box">
      <b>{t(inv.accepted ? "joined" : "waiting", { name: inv.name })}</b>
      {!inv.accepted ? (
        <button type="button" className="thp-btn" disabled={s.working} onClick={() => void phone.cancelInvite()}>
          {t("cancel")}
        </button>
      ) : inv.mode === "transfer" ? (
        <>
          <small>{t("handoffHint")}</small>
          <button type="button" className="thp-btn thp-btn--main" disabled={s.working} onClick={() => void phone.handoff()}>
            {t("handoff")}
          </button>
        </>
      ) : null}
    </div>
  );
}

function Colleagues({ s }: { s: PhoneState }) {
  const t = useTranslations("crm.phone");
  const peers = s.desk?.peers ?? [];
  if (!peers.length) return <p className="thp-none">{t("staff.none")}</p>;
  return (
    <ul className="thp-list">
      {peers.map((p) => (
        <li key={p.extension} className="is-tall">
          <PeerLine p={p} />
          <div className="thp-two">
            {(["conference", "transfer"] as const).map((mode) => (
              <button key={mode} type="button" className="thp-btn" disabled={s.working || p.status !== "ready"} onClick={() => void phone.addPeer(p, mode)}>
                {t(`add.${mode}`)}
              </button>
            ))}
          </div>
        </li>
      ))}
    </ul>
  );
}

function Devices({ s }: { s: PhoneState }) {
  const t = useTranslations("crm.phone");
  const [picked, setPicked] = useState<Record<string, string>>({});
  return (
    <div className="thp-col">
      {(["audioinput", "audiooutput"] as const).map((kind) => {
        const list = s.devices.filter((d) => d.kind === kind);
        const label = t(kind === "audioinput" ? "mic" : "speaker");
        return list.length ? (
          <div key={kind} className="thp-field">
            <span>{label}</span>
            <Select
              ariaLabel={label}
              value={picked[kind] ?? list[0].id}
              disabled={s.working}
              options={list.map((d, i) => ({ value: d.id, label: d.label || t("deviceN", { n: i + 1 }) }))}
              onChange={(id) => void phone.device(kind, id).then((ok) => ok && setPicked((cur) => ({ ...cur, [kind]: id })))}
            />
          </div>
        ) : null;
      })}
    </div>
  );
}

function Advise({ busy }: { busy: boolean }) {
  const t = useTranslations("crm.phone.advice");
  const [text, setText] = useState("");
  return (
    <form
      className="thp-col"
      onSubmit={(e) => {
        e.preventDefault();
        void phone.advise(text).then((ok) => ok && setText(""));
      }}
    >
      <label className="thp-field">
        <span>{t("label")}</span>
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={500} placeholder={t("ph")} />
      </label>
      <button type="submit" className="thp-btn" disabled={busy || !text.trim()}>
        {t("send")}
      </button>
    </form>
  );
}

// ── After a customer's call ────────────────────────────────────────────
function Result({ s, call }: { s: PhoneState; call: PhoneCall }) {
  const t = useTranslations("crm.phone");
  const tc = useTranslations("crm.calls");
  const status = useStatusLabel();
  const [text, setText] = useState("");
  const [tried, setTried] = useState(false);
  // A finished talk needs its summary, as in the lead's card.
  const missing = call.status === "completed" && !text.trim();
  return (
    <form
      className="thp-col"
      onSubmit={(e) => {
        e.preventDefault();
        setTried(true);
        if (!missing) void phone.complete(text);
      }}
    >
      <div className="thp-who">
        <b className="thp-num">{call.peer ? prettyPhone(call.peer) : status(call.status)}</b>
        {call.peer ? <span>{status(call.status)}</span> : null}
        {call.leadId ? (
          <Link href={`/admin/crm/leads/${call.leadId}`} className="thp-link">
            {t("card")}
          </Link>
        ) : null}
      </div>
      <label className="thp-field" data-bad={(tried && missing) || undefined}>
        <span>{tc("summary")}</span>
        <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} maxLength={20000} placeholder={tc("summaryPh")} aria-invalid={(tried && missing) || undefined} />
        {tried && missing ? <em>{tc("summaryNeed")}</em> : null}
      </label>
      <button type="submit" className="thp-btn thp-btn--main" disabled={s.working} aria-busy={s.working || undefined}>
        {t("result.save")}
      </button>
      {s.canLeave ? (
        <button type="button" className="thp-btn" disabled={s.working} onClick={() => phone.leaveResult()}>
          {t("result.leave")}
        </button>
      ) : null}
    </form>
  );
}
