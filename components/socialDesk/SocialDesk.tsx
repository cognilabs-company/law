"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactElement } from "react";
import { useLocale } from "next-intl";
import { Link } from "@/i18n/navigation";
import { errDetail, isForbidden, isAborted, parseServerTime } from "@/lib/http";
import { notify } from "@/lib/toast";
import {
  clampMinutes,
  decidePolicy,
  getInbox,
  maskText,
  pauseOf,
  postInboxAction,
  submitPolicy,
  whoOf,
  type DeskPolicy,
  type DeskThread,
  type Inbox,
  type InboxAction,
} from "./api";
import { copyFor, type Copy, type Space } from "./copy";
import "./socialDesk.css";

const POLL_MS = 20_000;
const TICK_MS = 30_000;
const POLICY_MAX = 2000;
const REPLY_MAX = 4000;

type Load = { status: "loading" } | { status: "ready"; inbox: Inbox } | { status: "forbidden" } | { status: "error" };

const labelChannel = (c: string) => (c ? c.charAt(0).toUpperCase() + c.slice(1).replace(/[_-]+/g, " ") : "—");

function fmt(at: string | number, locale: string, now: number): string {
  const t = typeof at === "number" ? at : parseServerTime(at);
  if (!Number.isFinite(t)) return "";
  const d = new Date(t);
  const sameDay = new Date(now).toDateString() === d.toDateString();
  try {
    return new Intl.DateTimeFormat(locale, sameDay ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(d);
  } catch {
    return d.toLocaleString();
  }
}

const lastOf = (t: DeskThread) => t.messages[t.messages.length - 1];

export default function SocialDesk({ space }: { space: Space }): ReactElement {
  const locale = useLocale();
  const c = copyFor(locale);
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [now, setNow] = useState(() => Date.now());
  const [tab, setTab] = useState<"threads" | "policies">("threads");
  const [channel, setChannel] = useState("");
  const [activeId, setActiveId] = useState("");
  const [pane, setPane] = useState<"list" | "thread">("list");
  const alive = useRef(true);

  const fetchNow = useCallback(
    async (silent: boolean) => {
      try {
        const inbox = await getInbox(space);
        if (alive.current) setLoad({ status: "ready", inbox });
      } catch (e) {
        if (!alive.current || isAborted(e)) return;
        if (isForbidden(e)) setLoad({ status: "forbidden" });
        else if (!silent) setLoad({ status: "error" });
      }
    },
    [space],
  );

  useEffect(() => {
    alive.current = true;
    const first = window.setTimeout(() => void fetchNow(false), 0);
    const poll = window.setInterval(() => {
      if (!document.hidden) void fetchNow(true);
    }, POLL_MS);
    const tick = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => {
      alive.current = false;
      window.clearTimeout(first);
      window.clearInterval(poll);
      window.clearInterval(tick);
    };
  }, [fetchNow]);

  const inbox = load.status === "ready" ? load.inbox : null;
  const hasPolicies = space !== "crm";

  const threads = useMemo(() => {
    const list = inbox ? inbox.threads : [];
    const filtered = channel ? list.filter((t) => t.channel === channel) : list;
    return [...filtered].sort((a, b) => {
      const ta = lastOf(a) ? parseServerTime(lastOf(a).at) : 0;
      const tb = lastOf(b) ? parseServerTime(lastOf(b).at) : 0;
      return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
    });
  }, [inbox, channel]);

  const active = inbox ? inbox.threads.find((t) => t.id === activeId) ?? null : null;
  const pendingCount = inbox ? inbox.policies.filter((p) => p.status !== "approved" && p.status !== "rejected").length : 0;
  const connected = inbox ? inbox.channels.filter((x) => x.connected) : [];

  const act = useCallback(
    async (id: string, body: InboxAction, ok: string): Promise<boolean> => {
      try {
        await postInboxAction(id, body);
        notify.success(ok);
        void fetchNow(true);
        return true;
      } catch (e) {
        notify.error(errDetail(e) || c.actionFailed, { error: e });
        return false;
      }
    },
    [fetchNow, c.actionFailed],
  );

  const pick = (id: string) => {
    setActiveId(id);
    setPane("thread");
  };

  return (
    <div className="sd" data-space={space}>
      <header className="sd-head">
        <Link className="sd-back" href={`/workspace/${space}`}>
          <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M12 4 6 10l6 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
          {c.back}
        </Link>
        <div className="sd-head__row">
          <div className="sd-head__txt">
            <h1>{c.title[space]}</h1>
            <p>{c.lead[space]}</p>
          </div>
          <button type="button" className="sd-btn sd-btn--ghost" onClick={() => void fetchNow(true)} disabled={load.status === "loading"}>{c.refresh}</button>
        </div>
      </header>

      {load.status === "loading" ? (
        <div className="sd-skel" role="status" aria-live="polite" aria-label={c.loading}>
          <span /><span /><span /><span />
        </div>
      ) : load.status === "forbidden" ? (
        <State title={c.forbiddenTitle} text={c.forbiddenText} />
      ) : load.status === "error" ? (
        <State title={c.loadFailed} action={<button type="button" className="sd-btn" onClick={() => { setLoad({ status: "loading" }); void fetchNow(false); }}>{c.retry}</button>} />
      ) : inbox ? (
        <>
          <section className="sd-channels" aria-label={c.channels}>
            <button type="button" className="sd-chip" aria-pressed={channel === ""} onClick={() => setChannel("")}>{c.channelAll}</button>
            {inbox.channels.map((ch) => (
              <button
                key={ch.channel}
                type="button"
                className="sd-chip"
                data-off={ch.connected ? undefined : "1"}
                aria-pressed={channel === ch.channel}
                onClick={() => setChannel(channel === ch.channel ? "" : ch.channel)}
              >
                <i className="sd-dot" aria-hidden="true" />
                {labelChannel(ch.channel)}
                <span className="sd-chip__s">{ch.connected ? c.connected : c.notConnected}</span>
              </button>
            ))}
          </section>

          {hasPolicies ? (
            <div className="sd-tabs" role="tablist" aria-label={c.title[space]}>
              <button type="button" role="tab" id="sd-t-threads" aria-selected={tab === "threads"} aria-controls="sd-p-threads" onClick={() => setTab("threads")}>{c.tabThreads}</button>
              <button type="button" role="tab" id="sd-t-policies" aria-selected={tab === "policies"} aria-controls="sd-p-policies" onClick={() => setTab("policies")}>
                {c.tabPolicies}
                {pendingCount && space === "developer" ? <b className="sd-count">{pendingCount}</b> : null}
              </button>
            </div>
          ) : null}

          {tab === "threads" || !hasPolicies ? (
            <div id="sd-p-threads" role={hasPolicies ? "tabpanel" : undefined} aria-labelledby={hasPolicies ? "sd-t-threads" : undefined}>
              {connected.length === 0 && inbox.threads.length === 0 ? (
                <State title={c.noChannelsTitle} text={c.noChannelsText[space]} />
              ) : (
                <div className="sd-grid" data-pane={pane}>
                  <aside className="sd-list" aria-label={c.tabThreads}>
                    {threads.length === 0 ? (
                      <p className="sd-list__empty">
                        <b>{channel ? c.noThreadsFilter : c.noThreadsTitle}</b>
                        {channel ? null : <span>{c.noThreadsText}</span>}
                      </p>
                    ) : (
                      <ul>
                        {threads.map((t) => {
                          const last = lastOf(t);
                          const p = pauseOf(t, now);
                          return (
                            <li key={t.id}>
                              <button type="button" className="sd-row" aria-current={t.id === activeId ? "true" : undefined} onClick={() => pick(t.id)}>
                                <span className="sd-row__top">
                                  <b>{t.title || labelChannel(t.channel)}</b>
                                  <time>{last ? fmt(last.at, locale, now) : ""}</time>
                                </span>
                                <span className="sd-row__msg">{last ? (space === "marketing" ? maskText(last.text) : last.text) : c.noMessages}</span>
                                <span className="sd-row__meta">
                                  <span className="sd-tag">{labelChannel(t.channel)}</span>
                                  {p.kind !== "active" ? <span className="sd-tag sd-tag--warn">{c.status.paused}</span> : null}
                                </span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </aside>
                  <section className="sd-thread" aria-label={c.messages}>
                    {active ? (
                      <ThreadView key={active.id} thread={active} space={space} c={c} locale={locale} now={now} act={act} onBack={() => setPane("list")} />
                    ) : (
                      <div className="sd-thread__none"><p>{c.pickThread}</p></div>
                    )}
                  </section>
                </div>
              )}
            </div>
          ) : (
            <div id="sd-p-policies" role="tabpanel" aria-labelledby="sd-t-policies">
              <Policies
                space={space}
                c={c}
                policies={inbox.policies}
                channels={inbox.channels.map((x) => x.channel)}
                onChanged={() => void fetchNow(true)}
              />
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}

function State({ title, text, action }: { title: string; text?: string; action?: ReactElement }): ReactElement {
  return (
    <div className="sd-state" role="status">
      <span className="sd-state__ic" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="22" height="22"><path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H11l-4 3.5V16h-.5A2.5 2.5 0 0 1 4 13.5z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /></svg>
      </span>
      <b>{title}</b>
      {text ? <p>{text}</p> : null}
      {action}
    </div>
  );
}

type ActFn = (id: string, body: InboxAction, ok: string) => Promise<boolean>;

function ThreadView({ thread, space, c, locale, now, act, onBack }: { thread: DeskThread; space: Space; c: Copy; locale: string; now: number; act: ActFn; onBack: () => void }): ReactElement {
  const isCrm = space === "crm";
  const logRef = useRef<HTMLDivElement>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [custom, setCustom] = useState(false);
  const [minutes, setMinutes] = useState("30");
  const pause = pauseOf(thread, now);
  const count = thread.messages.length;

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [count, thread.id]);

  const send = async (e: FormEvent) => {
    e.preventDefault();
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true);
    const ok = await act(thread.id, { action: "reply", text: body }, c.sent);
    setBusy(false);
    if (ok) setText("");
  };

  const doPause = async (m: number | null) => {
    if (busy) return;
    setBusy(true);
    const ok = await act(thread.id, { action: "pause", minutes: m }, c.paused);
    setBusy(false);
    if (ok) setCustom(false);
  };

  const doResume = async () => {
    if (busy) return;
    setBusy(true);
    await act(thread.id, { action: "resume" }, c.resumed);
    setBusy(false);
  };

  const state =
    pause.kind === "until" ? c.aiPausedUntil(fmt(pause.at, locale, now)) : pause.kind === "forever" ? c.aiPausedForever : c.aiActive;
  const customValid = /^\d+$/.test(minutes.trim()) && Number(minutes) >= 1;

  return (
    <div className="sd-view">
      <div className="sd-view__head">
        <button type="button" className="sd-view__back" onClick={onBack}>
          <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M12 4 6 10l6 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
          {c.backToList}
        </button>
        <div className="sd-view__title">
          <h2>{thread.title || labelChannel(thread.channel)}</h2>
          <span className="sd-tag">{labelChannel(thread.channel)}</span>
        </div>
      </div>

      <div className="sd-ai" data-paused={pause.kind === "active" ? undefined : "1"}>
        <div className="sd-ai__state">
          <i className="sd-pulse" aria-hidden="true" />
          <span>{state}</span>
        </div>
        {isCrm ? (
          <>
            <div className="sd-ai__acts">
              {pause.kind === "active" ? (
                <>
                  <button type="button" className="sd-btn sd-btn--sm" disabled={busy} onClick={() => void doPause(15)}>{c.pause15}</button>
                  <button type="button" className="sd-btn sd-btn--sm" disabled={busy} onClick={() => void doPause(60)}>{c.pause60}</button>
                  <button type="button" className="sd-btn sd-btn--sm" disabled={busy} aria-expanded={custom} onClick={() => setCustom((v) => !v)}>{c.pauseCustom}</button>
                  <button type="button" className="sd-btn sd-btn--sm" disabled={busy} onClick={() => void doPause(null)}>{c.pauseForever}</button>
                </>
              ) : (
                <>
                  <button type="button" className="sd-btn sd-btn--sm sd-btn--pri" disabled={busy} onClick={() => void doResume()}>{c.resume}</button>
                  <button type="button" className="sd-btn sd-btn--sm" disabled={busy} aria-expanded={custom} onClick={() => setCustom((v) => !v)}>{c.pauseCustom}</button>
                  {pause.kind === "until" ? <button type="button" className="sd-btn sd-btn--sm" disabled={busy} onClick={() => void doPause(null)}>{c.pauseForever}</button> : null}
                </>
              )}
            </div>
            {custom ? (
              <form
                className="sd-ai__custom"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (customValid) void doPause(clampMinutes(Number(minutes)));
                }}
              >
                <label htmlFor={`sd-min-${thread.id}`}>{c.pauseMinutes}</label>
                <input id={`sd-min-${thread.id}`} className="sd-input" inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value.replace(/\D/g, "").slice(0, 5))} />
                <button type="submit" className="sd-btn sd-btn--sm sd-btn--pri" disabled={busy || !customValid}>{c.pauseApply}</button>
              </form>
            ) : null}
            <p className="sd-ai__hint">{c.aiPauseHint}</p>
          </>
        ) : null}
      </div>

      {space === "marketing" ? <p className="sd-note"><svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><rect x="4" y="9" width="12" height="8" rx="2" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M7 9V6.5a3 3 0 0 1 6 0V9" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>{c.masked}</p> : null}

      <div className="sd-log" ref={logRef} role="log" aria-live="polite" aria-label={c.messages} tabIndex={0}>
        {thread.messages.length === 0 ? (
          <p className="sd-log__empty">{c.noMessages}</p>
        ) : (
          thread.messages.map((m, i) => {
            const who = whoOf(m.sender);
            const shown = space === "marketing" ? maskText(m.text) : m.text;
            return (
              <div key={`${i}-${m.at}`} className="sd-msg" data-who={who}>
                <div className="sd-msg__b">
                  <span className="sd-msg__who">{c.who[who]}</span>
                  <p>{shown}</p>
                  <time>{fmt(m.at, locale, now)}</time>
                </div>
              </div>
            );
          })
        )}
      </div>

      {isCrm ? (
        <form className="sd-compose" onSubmit={send}>
          <label htmlFor={`sd-reply-${thread.id}`}>{c.composer}</label>
          <textarea
            id={`sd-reply-${thread.id}`}
            className="sd-input"
            rows={3}
            maxLength={REPLY_MAX}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void send(e as unknown as FormEvent);
            }}
          />
          <div className="sd-compose__row">
            <span>{c.composerHint}</span>
            <button type="submit" className="sd-btn sd-btn--pri" disabled={busy || !text.trim()}>{busy ? c.sending : c.send}</button>
          </div>
        </form>
      ) : (
        <p className="sd-note sd-note--bar">{c.observeOnly}</p>
      )}
    </div>
  );
}

function Policies({ space, c, policies, channels, onChanged }: { space: Space; c: Copy; policies: DeskPolicy[]; channels: string[]; onChanged: () => void }): ReactElement {
  const [channel, setChannel] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState("");
  const isMarketing = space === "marketing";
  const isDev = space === "developer";

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const body = text.trim();
    if (!body || busy) return;
    setBusy("new");
    try {
      await submitPolicy(channel, body);
      notify.success(c.policySubmitted);
      setText("");
      onChanged();
    } catch (err) {
      notify.error(errDetail(err) || c.actionFailed, { error: err });
    } finally {
      setBusy("");
    }
  };

  const decide = async (id: string, status: "approved" | "rejected") => {
    if (busy) return;
    setBusy(id);
    try {
      await decidePolicy(id, status);
      notify.success(status === "approved" ? c.approved : c.rejected);
      onChanged();
    } catch (err) {
      notify.error(errDetail(err) || c.actionFailed, { error: err });
    } finally {
      setBusy("");
    }
  };

  const statusOf = (s: string): "pending" | "approved" | "rejected" => (s === "approved" ? "approved" : s === "rejected" ? "rejected" : "pending");
  const sorted = [...policies].sort((a, b) => Number(statusOf(a.status) !== "pending") - Number(statusOf(b.status) !== "pending"));
  const pending = policies.filter((p) => statusOf(p.status) === "pending").length;

  return (
    <div className="sd-pol">
      <div className="sd-pol__head">
        <h2>{c.policiesTitle[space]}</h2>
        {isDev && pending ? <span className="sd-tag sd-tag--warn">{c.pendingCount(pending)}</span> : null}
      </div>
      {c.policiesLead[space] ? <p className="sd-pol__lead">{c.policiesLead[space]}</p> : null}

      {isMarketing ? (
        <form className="sd-pol__form" onSubmit={submit}>
          <div className="sd-field">
            <label htmlFor="sd-pol-ch">{c.policyChannel}</label>
            <select id="sd-pol-ch" className="sd-input" value={channel} onChange={(e) => setChannel(e.target.value)}>
              <option value="">{c.policyAllChannels}</option>
              {channels.map((ch) => <option key={ch} value={ch}>{labelChannel(ch)}</option>)}
            </select>
          </div>
          <div className="sd-field sd-field--grow">
            <label htmlFor="sd-pol-tx">{c.policyText}</label>
            <textarea id="sd-pol-tx" className="sd-input" rows={4} maxLength={POLICY_MAX} placeholder={c.policyPlaceholder} value={text} onChange={(e) => setText(e.target.value)} />
          </div>
          <div className="sd-pol__send">
            <span className="sd-count-hint">{text.length}/{POLICY_MAX}</span>
            <button type="submit" className="sd-btn sd-btn--pri" disabled={busy === "new" || !text.trim()}>{c.policySubmit.marketing}</button>
          </div>
        </form>
      ) : null}

      {sorted.length === 0 ? (
        <State title={c.policyEmpty} text={c.policyEmptyText[space]} />
      ) : (
        <ul className="sd-pol__list">
          {sorted.map((p) => {
            const st = statusOf(p.status);
            return (
              <li key={p.id} className="sd-pol__item" data-st={st}>
                <div className="sd-pol__meta">
                  <span className="sd-tag">{p.channel ? labelChannel(p.channel) : c.policyAllChannels}</span>
                  <span className="sd-tag" data-st={st}>{c.policyStatus[st]}</span>
                </div>
                <p>{p.text}</p>
                {isDev && st === "pending" ? (
                  <div className="sd-pol__acts">
                    <button type="button" className="sd-btn sd-btn--pri sd-btn--sm" disabled={Boolean(busy)} onClick={() => void decide(p.id, "approved")}>{c.approve}</button>
                    <button type="button" className="sd-btn sd-btn--sm" disabled={Boolean(busy)} onClick={() => void decide(p.id, "rejected")}>{c.reject}</button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
