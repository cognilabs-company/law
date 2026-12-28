"use client";

import "@/components/sos/wsos.css";
import "./workspace.css";
import "./marketingInbox.css";
import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowLeft, Bot, CloudOff, Headset, MessagesSquare, PenLine, RotateCcw } from "lucide-react";
import Modal from "@/components/admin/Modal";
import Segmented from "@/components/ui/Segmented";
import ListPager, { PAGE_STEP } from "@/components/ui/ListPager";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { WsxEmpty, WsxSkeleton } from "@/components/sos/WsxState";
import { dateOnly, fmtAge, timeOnly } from "@/lib/date";
import { ApiError, isAborted, logApiError } from "@/lib/http";
import { notify } from "@/lib/toast";
import { useCan } from "@/lib/useCan";
import { getSpaces } from "@/lib/services/workspaceReports";
import { CHANNELS, decidePolicy, getInbox, inForce, POLICY_MAX, submitPolicy, type Inbox, type InboxThread, type Policy } from "@/lib/services/workspaceInbox";
import { Compare } from "./DocumentDesk";
import ChannelIcon from "./ChannelIcon";

const TONE = { pending: "warn", approved: "ok", rejected: "gray" } as const;
type Space = "marketing" | "developer";

// Marketing reads how the AI talks to clients (masked, never answered from
// here) and writes how it should talk; a developer other than the author
// approves the text, and until then the previous one stays in force. Each
// has its own address; `only` is the department it was opened at.
export default function MarketingInbox({ only = "" }: { only?: string }) {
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
  const [openId, setOpenId] = useState("");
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
        const both = (await getSpaces(ctl.signal)).filter((s): s is Space => s === "marketing" || s === "developer");
        const mine = both.some((s) => s === only) ? both.filter((s) => s === only) : both;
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
  }, [space, tries, only]);

  const here = data && (!space || data.space === space) ? data : null;
  const review = here?.space === "developer";
  const view = review ? "rules" : tab;
  const threads = here?.inbox.threads ?? [];
  const policies = here?.inbox.policies ?? [];
  const write = can("workspace.marketing") ? <button type="button" className="btn btn--pri btn--sm" onClick={() => setWriting(true)}><PenLine />{t("write")}</button> : null;

  const channel = (k: string) => (t.has(`channels.${k}`) ? t(`channels.${k}`) : t("channels.other"));
  // Connected first; the rest stay as dim marks.
  const chans = here ? [...here.inbox.channels].sort((a, b) => Number(b.connected) - Number(a.connected)) : [];
  const talk = threads.find((x) => x.id === openId);

  return (
    <div className="wsx-admin ws" data-ai-id="admin.marketingInbox">
      <h2 className="sr-only">{t("title")}</h2>
      {here ? (
        <header className="mki-top">
          {review ? null : <Segmented value={tab} onChange={setTab} label={t("title")} options={[{ value: "chats", label: t("chats"), count: threads.length }, { value: "rules", label: t("rules"), count: policies.length }]} />}
          {chans.length ? (
            <ul className="ws-chans mki-chans" aria-label={t("channelsLabel")}>
              {chans.map((c) => (
                <li key={c.channel} data-on={c.connected || undefined} title={`${channel(c.channel)}: ${t(c.connected ? "on" : "off").toLowerCase()}`}>
                  <ChannelIcon channel={c.channel} px={c.connected ? 28 : 34} />
                  {c.connected ? <b>{channel(c.channel)}</b> : <span className="sr-only">{channel(c.channel)}: {t("off")}</span>}
                </li>
              ))}
            </ul>
          ) : null}
          {write}
        </header>
      ) : null}
      {spaces && spaces.length > 1 ? <Segmented value={space || null} options={spaces.map((s) => ({ value: s, label: t(`spaces.${s}`) }))} onChange={(s) => { setFailed(""); setSpace(s); }} label={t("spacesLabel")} /> : null}
      {failed ? <WsxEmpty icon={<CloudOff />} tone="err" title={t(failed === "denied" ? "denied" : "failed")}>{failed === "denied" ? null : <button type="button" className="btn btn--line btn--sm" onClick={() => { setFailed(""); reload(); }}><RotateCcw />{t("retry")}</button>}</WsxEmpty> : null}
      {!here && !failed ? <WsxSkeleton label={t("loading")} rows={3} /> : null}
      {here && view === "chats" ? (
        threads.length ? (
          <div className={`mki-desk${talk ? " is-open" : ""}`}>
            <div className="mki-list">
              <ul>
                {threads.slice(0, count).map((x, i) => <ThreadRow key={x.id} x={x} n={i + 1} current={(talk ?? threads[0]).id === x.id} onOpen={() => setOpenId(x.id)} />)}
              </ul>
              <ListPager count={Math.min(count, threads.length)} total={threads.length} onMore={() => setCount(count + PAGE_STEP)} onLess={() => setCount(PAGE_STEP)} />
            </div>
            {/* A wide screen always has a conversation open; a phone opens one from the list. */}
            <Talk key={(talk ?? threads[0]).id} x={talk ?? threads[0]} onBack={() => setOpenId("")} />
          </div>
        ) : (
          <WsxEmpty icon={<MessagesSquare />} title={t("noChats")} text={t("noChatsText")} />
        )
      ) : null}
      {here && view === "rules" ? (
        policies.length ? (
          <div className="mki-rules fx-in">{[...policies].sort((a, b) => Number(b.status === "pending") - Number(a.status === "pending")).map((p) => <Rule key={p.id} p={p} now={inForce(policies, p.channel)} review={review} onDone={reload} />)}</div>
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

const lastOf = (x: InboxThread) => x.messages[x.messages.length - 1];

// What the client came with names the conversation; no name or number is known here.
function ThreadRow({ x, n, current, onOpen }: { x: InboxThread; n: number; current: boolean; onOpen: () => void }) {
  const t = useTranslations("ws.inbox");
  const locale = useLocale();
  const channel = useChannel();
  const last = lastOf(x);
  const asked = x.messages.find((m) => m.from === "client");
  return (
    <li>
      <button type="button" className="mki-row" data-thread={n} aria-current={current || undefined} onClick={onOpen}>
        <span className="mki-row__i" data-by={x.paused ? "person" : "ai"}>
          <ChannelIcon channel={x.channel} px={46} />
          <i aria-hidden>{x.paused ? <Headset /> : <Bot />}</i>
        </span>
        <span className="mki-row__m">
          <b>{asked?.text || t("chatN", { n })}</b>
          <span>{last ? <><em>{t(`from.${last.from}`)}:</em> {last.text}</> : t("noMessages")}</span>
          <span className="sr-only">{channel(x.channel)}. {t(x.paused ? "byPerson" : "byAi")}</span>
        </span>
        {last?.at ? <time dateTime={last.at}>{fmtAge(last.at, locale)}</time> : null}
      </button>
    </li>
  );
}

function Talk({ x, onBack }: { x: InboxThread; onBack: () => void }) {
  const t = useTranslations("ws.inbox");
  const locale = useLocale();
  const channel = useChannel();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, []);
  const day = (at: string) => (at ? dateOnly(at, locale) : "");
  return (
    <section className="mki-talk" aria-label={t("chats")}>
      <header>
        <button type="button" className="mki-back" onClick={onBack} aria-label={t("back")}><ArrowLeft /></button>
        <ChannelIcon channel={x.channel} px={40} />
        <div>
          <h3>{channel(x.channel)}</h3>
          <span className={`fx-pill t-${x.paused ? "amber" : "blue"}`}>{x.paused ? <Headset aria-hidden /> : <Bot aria-hidden />}{t(x.paused ? "byPerson" : "byAi")}</span>
        </div>
      </header>
      <div className="mki-talk__b" ref={box} tabIndex={0} role="group" aria-label={t("chats")}>
        {x.messages.length ? (
          <ul>
            {x.messages.map((m, i) => {
              const before = x.messages[i - 1];
              return (
                <li key={i} data-from={m.from} data-more={before?.from === m.from || undefined}>
                  {day(m.at) && day(m.at) !== day(before?.at ?? "") ? <time className="mki-day" dateTime={m.at}>{day(m.at)}</time> : null}
                  <b>{t(`from.${m.from}`)}</b>
                  <p>{m.text}{m.at ? <time dateTime={m.at}>{timeOnly(m.at, locale)}</time> : null}</p>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="wsx-note">{t("noMessages")}</p>
        )}
      </div>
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
    <section className="mki-rule" data-policy={p.id} data-state={p.status === "approved" && now?.id !== p.id ? "old" : p.status}>
      <div className="mki-rule__h">
        <ChannelIcon channel={p.channel} />
        <h3>{channel(p.channel)}</h3>
        <span className={`wsx-pill wsx-pill--${TONE[p.status]}`}>{t(p.status === "approved" && now?.id !== p.id ? "replaced" : `status.${p.status}`)}</span>
      </div>
      {waiting && now ? <Compare a={{ name: t("nowText"), title: "", body: now.text }} b={{ name: t("newText"), title: "", body: p.text }} /> : <p className="ws-note">{p.text}</p>}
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
        <div className="mki-pick" role="radiogroup" aria-label={t("channel")}>
          {CHANNELS.map((c) => (
            <button key={c} type="button" role="radio" aria-checked={at === c} data-off={!connected.includes(c) || undefined} onClick={() => { if (!touched) setText(current(c)); setAt(c); }}>
              <ChannelIcon channel={c} px={40} />
              <b>{channel(c)}</b>
            </button>
          ))}
        </div>
        {connected.includes(at) ? null : <p className="mki-off">{t("offHint")}</p>}
        <label className="wsx-field">
          <span className="wsx-field__l">{t("ruleText")}</span>
          <textarea className="wsx-input wsx-input--area ws-text" rows={9} maxLength={POLICY_MAX} value={text} onChange={(e) => setText(e.target.value)} placeholder={t("rulePh")} />
        </label>
        {err ? <p className="wsx-err" role="alert">{err}</p> : null}
      </div>
    </Modal>
  );
}
