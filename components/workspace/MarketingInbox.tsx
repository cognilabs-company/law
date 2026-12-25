"use client";

import "@/components/sos/wsos.css";
import "./workspace.css";
import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { CircleCheck, CircleDashed, CloudOff, MessagesSquare, PenLine, RotateCcw } from "lucide-react";
import Modal from "@/components/admin/Modal";
import Select from "@/components/Select";
import Segmented from "@/components/ui/Segmented";
import ListPager, { PAGE_STEP } from "@/components/ui/ListPager";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { WsxEmpty, WsxSkeleton } from "@/components/sos/WsxState";
import { fmtDateTime } from "@/lib/date";
import { ApiError, isAborted, logApiError } from "@/lib/http";
import { notify } from "@/lib/toast";
import { useCan } from "@/lib/useCan";
import { getSpaces } from "@/lib/services/workspaceReports";
import { CHANNELS, decidePolicy, getInbox, inForce, POLICY_MAX, submitPolicy, type Inbox, type InboxThread, type Policy } from "@/lib/services/workspaceInbox";
import { Compare } from "./DocumentDesk";

const TONE = { pending: "warn", approved: "ok", rejected: "gray" } as const;
type Space = "marketing" | "developer";

// Marketing reads how the AI talks to clients (masked, never answered from
// here) and writes how it should talk; a developer other than the author
// approves the text, and until then the previous one stays in force.
export default function MarketingInbox() {
  const t = useTranslations("ws.inbox");
  const can = useCan();
  const [spaces, setSpaces] = useState<Space[] | null>(null);
  const [space, setSpace] = useState<Space | "">("");
  const [data, setData] = useState<{ space: Space; inbox: Inbox } | null>(null);
  const [failed, setFailed] = useState<"" | "load" | "denied">("");
  const [tries, setTries] = useState(0);
  const [tab, setTab] = useState<"chats" | "rules">("chats");
  const [writing, setWriting] = useState(false);
  const [count, setCount] = useState(PAGE_STEP);
  const reload = () => setTries((n) => n + 1);

  useEffect(() => {
    const ctl = new AbortController();
    const fail = (e: unknown) => {
      if (isAborted(e)) return;
      logApiError("workspace.inbox", e);
      const denied = e instanceof ApiError && (e.status === 401 || e.status === 403);
      if (denied) setData(null);
      setFailed(denied ? "denied" : "load");
    };
    void (async () => {
      try {
        const mine = (await getSpaces(ctl.signal)).filter((s): s is Space => s === "marketing" || s === "developer");
        setSpaces(mine);
        const at = space && mine.includes(space) ? space : mine[0];
        if (!at) return setFailed("denied");
        const inbox = await getInbox(at, ctl.signal);
        setSpace(at);
        setData({ space: at, inbox });
        setFailed("");
      } catch (e) {
        fail(e);
      }
    })();
    return () => ctl.abort();
  }, [space, tries]);

  const here = data && (!space || data.space === space) ? data : null;
  const review = here?.space === "developer";
  const view = review ? "rules" : tab;
  const threads = here?.inbox.threads ?? [];
  const policies = here?.inbox.policies ?? [];
  const write = can("workspace.marketing") ? <button type="button" className="btn btn--pri btn--sm" onClick={() => setWriting(true)}><PenLine />{t("write")}</button> : null;

  return (
    <div className="wsx-admin ws" data-ai-id="admin.marketingInbox">
      <header className="wsx-ahead ws-head">
        <span className="wsx-ahead__ic" aria-hidden><MessagesSquare /></span>
        <div className="wsx-ahead__m">
          <h1 className="wsx-ahead__t">{t("title")}</h1>
          <p className="wsx-lead">{t("lead")}</p>
        </div>
        {here && write ? <div className="ws-head__acts">{write}</div> : null}
      </header>
      {spaces && spaces.length > 1 ? <Segmented value={space || null} options={spaces.map((s) => ({ value: s, label: t(`spaces.${s}`) }))} onChange={(s) => { setFailed(""); setSpace(s); }} label={t("spacesLabel")} /> : null}
      {failed ? <WsxEmpty icon={<CloudOff />} tone="err" title={t(failed === "denied" ? "denied" : "failed")}>{failed === "denied" ? null : <button type="button" className="btn btn--line btn--sm" onClick={() => { setFailed(""); reload(); }}><RotateCcw />{t("retry")}</button>}</WsxEmpty> : null}
      {!here && !failed ? <WsxSkeleton label={t("loading")} rows={3} /> : null}
      {here && here.inbox.channels.length ? (
        <ul className="ws-chans" aria-label={t("channelsLabel")}>
          {here.inbox.channels.map((c) => (
            <li key={c.channel} data-on={c.connected}>
              {c.connected ? <CircleCheck aria-hidden /> : <CircleDashed aria-hidden />}
              <b>{t.has(`channels.${c.channel}`) ? t(`channels.${c.channel}`) : t("channels.other")}</b>
              <span>{t(c.connected ? "on" : "off")}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {here && !review ? <Segmented value={tab} onChange={setTab} label={t("title")} options={[{ value: "chats", label: t("chats"), count: threads.length }, { value: "rules", label: t("rules"), count: policies.length }]} /> : null}

      {here && view === "chats" ? (
        threads.length ? (
          <>
            {threads.slice(0, count).map((x, i) => <Thread key={x.id} x={x} n={i + 1} />)}
            <ListPager count={Math.min(count, threads.length)} total={threads.length} onMore={() => setCount(count + PAGE_STEP)} onLess={() => setCount(PAGE_STEP)} />
          </>
        ) : (
          <WsxEmpty icon={<MessagesSquare />} title={t("noChats")} text={t("noChatsText")} />
        )
      ) : null}
      {here && view === "rules" ? (
        policies.length ? (
          policies.map((p) => <Rule key={p.id} p={p} now={inForce(policies, p.channel)} review={review} onDone={reload} />)
        ) : (
          <WsxEmpty icon={<PenLine />} title={t("noRules")} text={t(review ? "noRulesReview" : "noRulesText")} />
        )
      ) : null}
      {writing ? <NewRule connected={(here?.inbox.channels ?? []).filter((c) => c.connected).map((c) => c.channel)} current={(ch) => inForce(policies, ch)?.text ?? ""} onClose={() => setWriting(false)} onSaved={() => { setWriting(false); setTab("rules"); reload(); }} /> : null}
    </div>
  );
}

function useChannel() {
  const t = useTranslations("ws.inbox.channels");
  return (c: string) => (t.has(c) ? t(c) : t("other"));
}

function Thread({ x, n }: { x: InboxThread; n: number }) {
  const t = useTranslations("ws.inbox");
  const locale = useLocale();
  const channel = useChannel();
  return (
    <section className="wsx-asec" data-thread={n}>
      <div className="ws-doc__h">
        <h2 className="cx-h3">{t("chatN", { n })}</h2>
        <span className="ws-row__pills"><span className="wsx-pill wsx-pill--gray">{channel(x.channel)}</span><span className={`wsx-pill wsx-pill--${x.paused ? "warn" : "blue"}`}>{t(x.paused ? "byPerson" : "byAi")}</span></span>
      </div>
      {x.messages.length ? (
        <ul className="ws-msgs">
          {x.messages.map((m, i) => (
            <li key={i} data-from={m.from}>
              <b>{t(`from.${m.from}`)}</b>
              <p>{m.text}</p>
              {m.at ? <small>{fmtDateTime(m.at, locale)}</small> : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="wsx-note">{t("noMessages")}</p>
      )}
    </section>
  );
}

function Rule({ p, now, review, onDone }: { p: Policy; now: Policy | null; review: boolean; onDone: () => void }) {
  const t = useTranslations("ws.inbox");
  const channel = useChannel();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const waiting = p.status === "pending";
  async function decide(status: "approved" | "rejected") {
    if (busy || !(await confirmDialog({ title: t(`ask.${status}`, { channel: channel(p.channel) }), text: status === "approved" ? t("askText") : undefined, confirmLabel: t(status === "approved" ? "approve" : "reject"), cancelLabel: t("back"), tone: status === "approved" ? "primary" : "danger" }))) return;
    setBusy(true);
    setErr("");
    try {
      await decidePolicy(p.id, status);
      notify.success(t(`done.${status}`));
      onDone();
    } catch (e) {
      logApiError("workspace.policy", e);
      const s = e instanceof ApiError ? e.status : 0;
      // The author may not approve their own text.
      setErr(t(s === 403 ? "own" : s === 409 ? "decided" : "saveFailed"));
      if (s === 409) onDone();
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="wsx-asec" data-policy={p.id}>
      <div className="ws-doc__h">
        <h2 className="cx-h3">{channel(p.channel)}</h2>
        <span className={`wsx-pill wsx-pill--${TONE[p.status]}`}>{t(p.status === "approved" && now?.id !== p.id ? "replaced" : `status.${p.status}`)}</span>
      </div>
      {waiting && now ? <Compare a={{ name: t("nowText"), title: "", body: now.text }} b={{ name: t("newText"), title: "", body: p.text }} /> : <p className="ws-note">{p.text}</p>}
      {waiting && now ? <p className="wsx-note">{t("until")}</p> : null}
      {err ? <p className="wsx-err" role="alert">{err}</p> : null}
      {review && waiting ? (
        <div className="ws-doc__acts">
          <button type="button" className="btn btn--line btn--sm" disabled={busy} onClick={() => void decide("rejected")}>{t("reject")}</button>
          <button type="button" className="btn btn--pri btn--sm" disabled={busy} onClick={() => void decide("approved")}>{t("approve")}</button>
        </div>
      ) : null}
    </section>
  );
}

function NewRule({ connected, current, onClose, onSaved }: { connected: string[]; current: (channel: string) => string; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations("ws.inbox");
  const channel = useChannel();
  const [at, setAt] = useState<string>("web");
  const [text, setText] = useState(() => current("web"));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const touched = text !== current(at);
  async function save() {
    if (busy || !text.trim() || !touched) return;
    setBusy(true);
    setErr("");
    try {
      await submitPolicy(at, text.trim());
      notify.success(t("sent"));
      onSaved();
    } catch (e) {
      logApiError("workspace.policy.new", e);
      setErr(t(e instanceof ApiError && e.status === 403 ? "denied" : "saveFailed"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={t("write")}
      description={t("writeText")}
      busy={busy}
      dirty={touched}
      footer={
        <>
          <button type="button" className="btn btn--line" onClick={onClose} disabled={busy}>{t("back")}</button>
          <button type="button" className="btn btn--pri" onClick={() => void save()} disabled={busy || !text.trim() || !touched}>{t("submit")}</button>
        </>
      }
    >
      <div className="ws-form">
        <div className="wsx-field">
          <span className="wsx-field__l">{t("channel")}</span>
          <Select value={at} onChange={(v) => { if (!touched) setText(current(v)); setAt(v); }} ariaLabel={t("channel")} options={CHANNELS.map((c) => ({ value: c, label: channel(c), hint: connected.includes(c) ? undefined : t("off") }))} />
          {connected.includes(at) ? null : <span className="wsx-field__hint">{t("offHint")}</span>}
        </div>
        <label className="wsx-field">
          <span className="wsx-field__l">{t("ruleText")}</span>
          <textarea className="wsx-input wsx-input--area ws-text" rows={9} maxLength={POLICY_MAX} value={text} onChange={(e) => setText(e.target.value)} placeholder={t("rulePh")} />
        </label>
        {err ? <p className="wsx-err" role="alert">{err}</p> : null}
      </div>
    </Modal>
  );
}
