"use client";

import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useLocale, useTranslations } from "next-intl";
import {
  ChevronDown,
  ChevronUp,
  CircleCheck,
  CircleDot,
  Grip,
  Headphones,
  Info,
  Mic,
  MicOff,
  Pause,
  Phone,
  PhoneForwarded,
  PhoneIncoming,
  PhoneMissed,
  PhoneOff,
  Play,
  RotateCw,
  Settings2,
  TriangleAlert,
  UserPlus,
  Users,
  Volume2,
} from "lucide-react";
import { Link, usePathname } from "@/i18n/navigation";
import Select from "@/components/Select";
import { prettyPhone } from "@/components/ccx/now/feed";
import { useAuth } from "@/lib/auth";
import { leadCardHref } from "./phoneLinks";
import { useNow } from "@/lib/crm/useCrm";
import { shortDateTime } from "@/lib/date";
import { currentTokenOwner } from "@/lib/http";
import { phone, type PhoneCall, type PhoneState } from "@/lib/phone/engine";
import { phoneEnded, type PhonePeer } from "@/lib/phone/api";
import { usePhoneDock } from "@/lib/phone/dock";
import { usePhone } from "@/lib/phone/usePhone";
import "./phone.css";

const DIGITS = "123456789*0#";
const GOOD = new Set(["saved", "adviceSent", "handedOver", "missedTaken", "talkOver"]);
// A press is heard by a robot operator only in a running call.
const talking = (c: PhoneCall) => ["active", "accepted", "transferred"].includes(c.status);

// Small screens and short ones (a phone held sideways) get the phone as a
// sheet over a dimmed page; elsewhere it is a card beside the work.
const SHEET = "(max-width: 639px), (max-height: 559px)";
const sheetSubscribe = (fn: () => void) => {
  const m = window.matchMedia(SHEET);
  m.addEventListener("change", fn);
  return () => m.removeEventListener("change", fn);
};
const useSheet = () => useSyncExternalStore(sheetSubscribe, () => window.matchMedia(SHEET).matches, () => false);

// What else stays at the bottom-right of the screen: the assistant's robot,
// the bottom tab bars, the cookie and version banners. The floating
// launcher and the panel stand above them, never on them.
const LOW = ".ains__launch, .robot-edge-zone, .fab, .tabbar, .dock, .opx-mtabs, .hn-tabs, .ckc, .verwatch";
// The landing fades its chat button in past the hero: its place is kept, so
// the phone does not jump when it comes.
const KEEP = ".fab";
function place(dock: HTMLElement | null): { bottom: number; right: number; top: number } {
  const vw = document.documentElement.clientWidth;
  const vh = window.innerHeight;
  let bottom = 16;
  let right = 16;
  let top = 12;
  for (const el of document.querySelectorAll<HTMLElement>(LOW)) {
    if (el.closest(".thp")) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || r.top >= vh || r.bottom <= 0 || r.right < vw - 260 || r.top < vh * 0.4) continue;
    const s = getComputedStyle(el);
    if (s.display === "none") continue;
    if (!el.matches(KEEP) && (s.visibility === "hidden" || Number(s.opacity) < 0.05)) continue;
    // Its full size, not the shrunk one it fades in from.
    const top = r.top + (r.height - (el.offsetHeight || r.height)) / 2;
    bottom = Math.max(bottom, Math.ceil(vh - top + 12));
  }
  // The assistant's open side panel: the phone keeps to its left.
  const ai = document.querySelector<HTMLElement>(".ains");
  if (ai) {
    const r = ai.getBoundingClientRect();
    if (r.width > 0 && r.left > vw * 0.35) right = Math.max(right, Math.ceil(vw - r.left + 12));
  }
  if (dock) {
    const bar = (dock.closest("header") ?? dock.parentElement ?? dock).getBoundingClientRect();
    // A bar scrolled away: the open panel keeps to the top of the screen.
    top = Math.max(12, Math.ceil(bar.bottom + 10));
    right = Math.max(right, Math.round(vw - bar.right));
  }
  return { bottom, right, top };
}

// A top bar that scrolls with its page (the sales supervisor's) keeps the
// launcher between calls, scrolled away or not. A ring or a call there,
// with the bar out of sight, floats at the bottom corner instead, so it
// stays in view and one press away.
function useDockInSight(dock: HTMLElement | null, idle: boolean): HTMLElement | null {
  // The dock whose bar is out of sight, if any.
  const [away, setAway] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const bar = dock?.closest("header") ?? dock?.parentElement;
    if (!dock || !bar) return;
    const io = new IntersectionObserver(([e]) => setAway(e.intersectionRatio < 0.5 ? dock : null), { threshold: [0, 0.5, 1] });
    io.observe(bar);
    return () => io.disconnect();
  }, [dock]);
  return dock && (idle || away !== dock) ? dock : null;
}

export default function PhonePanel({ owner }: { owner: string }) {
  const t = useTranslations("crm.phone");
  const s = usePhone();
  const dock = useDockInSight(usePhoneDock(), launchState(s).idle);
  const sheet = useSheet();
  const path = usePathname();
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    phone.start(owner);
    // Signed out: the phone stops at once. Otherwise the page tree is only
    // being mounted again (a language switch), and a live call goes on.
    return () => (currentTokenOwner() === owner ? phone.leave() : phone.stop());
  }, [owner]);

  const shown = !!s.elsewhere || !!s.desk?.enabled || !!s.call;
  // Keep clear of the robot, the tab bars and the top bar, as they move
  // (a resize, a scroll, a button that comes or fades in, another page).
  useEffect(() => {
    const el = root.current;
    if (!shown || !el) return;
    const html = document.documentElement;
    const put = (to: HTMLElement, k: string, v: string | null) => {
      if (v === null) to.style.removeProperty(k);
      else if (to.style.getPropertyValue(k) !== v) to.style.setProperty(k, v);
    };
    let frame = 0;
    let later = 0;
    const run = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const p = place(dock);
        put(el, "--thp-bottom", `${p.bottom}px`);
        put(el, "--thp-right", `${p.right}px`);
        put(el, "--thp-top", `${p.top}px`);
        // Room at the page's end, so its last row can scroll out from under
        // a floating launcher (kept while docked: a call can float it).
        if (html.dataset.thpClear === undefined) html.dataset.thpClear = "";
        put(html, "--thp-clear", `${p.bottom + 64}px`);
      });
    };
    const settle = () => {
      run();
      window.clearTimeout(later);
      later = window.setTimeout(run, 400);
    };
    settle();
    const id = window.setInterval(run, 1000);
    const seen = new MutationObserver(run);
    seen.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", settle);
    window.addEventListener("scroll", settle, { capture: true, passive: true });
    document.addEventListener("transitionend", run, true);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(later);
      window.clearInterval(id);
      seen.disconnect();
      window.removeEventListener("resize", settle);
      window.removeEventListener("scroll", settle, { capture: true });
      document.removeEventListener("transitionend", run, true);
      delete html.dataset.thpClear;
      html.style.removeProperty("--thp-clear");
    };
  }, [shown, dock, path, s.open]);

  // Hung from the top bar, the panel is one of its menus: another one of
  // them opening (the status, the account) folds it, or it would cover it.
  useEffect(() => {
    const bar = dock?.closest("header");
    if (!bar || !s.open) return;
    const seen = new MutationObserver((list) => {
      if (list.some((m) => m.target instanceof Element && m.target.getAttribute("aria-expanded") === "true" && !m.target.closest(".thp-launch"))) phone.setOpen(false);
    });
    seen.observe(bar, { attributes: true, attributeFilter: ["aria-expanded"], subtree: true });
    return () => seen.disconnect();
  }, [dock, s.open]);

  const close = useCallback(() => {
    phone.setOpen(false);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(".thp-launch")?.focus());
  }, []);
  const toggle = useCallback(() => {
    const open = !phone.get().open;
    phone.setOpen(open);
    if (open) requestAnimationFrame(() => document.querySelector<HTMLElement>(".thp-panel .thp-head h2")?.focus());
  }, []);

  if (!shown) return null;
  const launcher = <Launcher s={s} docked={!!dock} onClick={toggle} />;
  return (
    <aside ref={root} className="thp" aria-label={t("region")} data-layer-ignore="" data-mode={dock ? "dock" : "float"} data-open={s.open || undefined} data-sheet={sheet || undefined}>
      {dock ? createPortal(launcher, dock) : launcher}
      {s.open && sheet ? <div className="thp-scrim" aria-hidden="true" onClick={close} /> : null}
      {s.open ? <Panel s={s} docked={!!dock} sheet={sheet} onClose={close} /> : null}
    </aside>
  );
}

function useStatusLabel() {
  const t = useTranslations("crm.phone");
  return (status: string) => t(`s.${t.has(`s.${status}`) ? status : "other"}`);
}

// A call's time. Its first second shows 0:00 at once: the clock never
// blinks out while the page's minute hand catches up.
function Clock({ since }: { since: number }) {
  const now = useNow(1000);
  if (!since) return null;
  const sec = now > since ? Math.floor((now - since) / 1000) : 0;
  const h = Math.floor(sec / 3600);
  const m = Math.floor(sec / 60) % 60;
  const ss = String(sec % 60).padStart(2, "0");
  return <span className="thp-num thp-clock">{h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`}</span>;
}

// What the launcher shows: a ring, a call, its end, or (between calls) the duty.
function launchState(s: PhoneState) {
  const asking = s.call ? 0 : s.rings.length + (s.desk?.ringing.length ?? 0);
  const on = !!s.call && !phoneEnded(s.call.status);
  const st = s.elsewhere ? "away" : asking ? "ring" : on ? (s.held ? "hold" : "call") : s.call ? "ended" : s.ready ? "ready" : "break";
  return { asking, on, st, idle: st === "ready" || st === "break" || st === "away" };
}

function Launcher({ s, docked, onClick }: { s: PhoneState; docked: boolean; onClick: () => void }) {
  const t = useTranslations("crm.phone");
  const status = useStatusLabel();
  // Between calls the launcher is a round button: its dot tells the duty.
  const { asking, on, st, idle } = launchState(s);
  const label = st === "away" ? t("launch.away") : asking ? t("launch.ring") : s.call ? (on && s.held ? t("flag.held") : status(s.call.status)) : t(s.ready ? "state.ready" : "state.break");
  const Icon = st === "ring" ? PhoneIncoming : st === "away" ? PhoneForwarded : Phone;
  // Nothing but its icon once a narrow bar drops the word: no time yet (a
  // call still dialing), no count, no mute. Round then, like between calls.
  const timed = on && !!s.call?.since;
  const bare = !idle && !asking && !timed && !(on && s.muted);
  return (
    <button type="button" className={`thp-launch${docked ? " is-dock" : ""}${idle ? " is-idle" : ""}${bare ? " is-bare" : ""}${timed ? " is-timed" : ""}`} data-st={st} data-layer-ignore="" aria-expanded={s.open} aria-label={`${t("title")}: ${label}`} title={`${t("title")}: ${label}`} onClick={onClick}>
      <span className="thp-launch__ic" aria-hidden="true">
        <Icon size={idle ? 19 : 17} />
        {idle ? <i className="thp-launch__dot" /> : null}
      </span>
      {idle ? null : <b className="thp-launch__t">{label}</b>}
      {timed && s.call ? <Clock since={s.call.since} /> : null}
      {on && s.muted ? <MicOff className="thp-launch__mute" size={15} aria-hidden="true" /> : null}
      {asking ? <i className="thp-count">{asking}</i> : null}
    </button>
  );
}

// A sheet lies over a dimmed page: Tab goes round inside it, never behind it.
function keepIn(e: KeyboardEvent<HTMLElement>) {
  const box = e.currentTarget;
  if (!box.contains(document.activeElement)) return;
  const all = [...box.querySelectorAll<HTMLElement>("a[href], button, input, textarea, select, [tabindex]")].filter((el) => el.tabIndex >= 0 && !el.matches(":disabled") && el.getClientRects().length > 0);
  if (!all.length) return;
  const first = all[0];
  const last = all[all.length - 1];
  // The title takes the focus when the panel opens: Shift+Tab from it goes round too.
  const at = document.activeElement;
  const round = e.shiftKey ? at === first || at === box.querySelector("h2") : at === last;
  if (round) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
  }
}

function Panel({ s, docked, sheet, onClose }: { s: PhoneState; docked: boolean; sheet: boolean; onClose: () => void }) {
  const t = useTranslations("crm.phone");
  const uid = useId();
  // Escape folds the panel. Only from inside it: the open list of a device
  // select lives in a portal and takes its own Escape first.
  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === "Tab" && sheet) keepIn(e);
    if (e.key !== "Escape" || e.defaultPrevented || !e.currentTarget.contains(e.target as Node)) return;
    e.preventDefault();
    onClose();
  };
  const body = s.elsewhere ? (
    <Away s={s} />
  ) : s.call ? (
    phoneEnded(s.call.status) ? (
      <Result key={s.call.id} s={s} call={s.call} />
    ) : (
      <InCall key={s.call.id} s={s} call={s.call} />
    )
  ) : (
    <Waiting s={s} />
  );
  return (
    <section className="thp-panel" role="dialog" aria-modal={sheet || undefined} aria-labelledby={`${uid}t`} onKeyDown={onKey}>
      <header className="thp-head">
        <span className="thp-head__ic" aria-hidden="true">
          <Phone size={18} />
        </span>
        <span className="thp-head__t">
          <h2 id={`${uid}t`} tabIndex={-1}>
            {t("title")}
          </h2>
          {s.desk?.extension ? <small>{t("ext", { n: s.desk.extension })}</small> : null}
        </span>
        <button type="button" className="thp-x" onClick={onClose} aria-label={t("collapse")} title={t("collapse")}>
          {docked && !sheet ? <ChevronUp size={20} aria-hidden="true" /> : <ChevronDown size={20} aria-hidden="true" />}
        </button>
      </header>
      {body}
    </section>
  );
}

// The scrolling middle of the panel, and the actions that always stay in sight under it.
function Body({ children, foot }: { children: ReactNode; foot?: ReactNode }) {
  return (
    <>
      <div className="thp-body">{children}</div>
      {foot ? <div className="thp-foot">{foot}</div> : null}
    </>
  );
}

function Note({ tone, children }: { tone?: "ok" | "warn"; children: ReactNode }) {
  const Icon = tone === "ok" ? CircleCheck : tone === "warn" ? TriangleAlert : Info;
  return (
    <p className="thp-note" data-tone={tone}>
      <Icon size={17} aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

function Notice({ s }: { s: PhoneState }) {
  const t = useTranslations("crm.phone");
  return (
    <div aria-live="polite" className="thp-live">
      {s.notice ? <Note tone={GOOD.has(s.notice) ? "ok" : "warn"}>{t(`msg.${s.notice}`)}</Note> : null}
    </div>
  );
}

function Empty({ icon, text }: { icon: ReactNode; text: string }) {
  return (
    <div className="thp-none">
      <span aria-hidden="true">{icon}</span>
      <p>{text}</p>
    </div>
  );
}

// ── Another tab holds the phone ────────────────────────────────────────
function Away({ s }: { s: PhoneState }) {
  const t = useTranslations("crm.phone");
  const busy = !!s.elsewhere?.busy;
  return (
    <Body
      foot={
        busy ? null : (
          <button type="button" className="thp-btn thp-btn--main" onClick={phone.takeOver}>
            <PhoneForwarded size={16} aria-hidden="true" />
            {t("elsewhere.take")}
          </button>
        )
      }
    >
      <div className="thp-away">
        <span className="thp-away__ic" aria-hidden="true">
          <PhoneForwarded size={22} />
        </span>
        <b>{t("elsewhere.title")}</b>
        <small>{t(busy ? "elsewhere.busy" : "elsewhere.hint")}</small>
      </div>
    </Body>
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
  const onTabsKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = tabs.findIndex((x) => x.key === tab);
    const n = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : null;
    if (n === null) return;
    e.preventDefault();
    const next = tabs[(n + tabs.length) % tabs.length].key;
    setTab(next);
    requestAnimationFrame(() => document.getElementById(`${uid}${next}`)?.focus());
  };
  return (
    <Body>
      <Notice s={s} />
      {desk?.ringing.map((r) => (
        <Asking key={r.id} what={t(`in.${["conference", "transfer"].includes(r.mode) ? r.mode : "internal"}`)} who={r.name} busy={s.working} no={t("decline")} onYes={() => phone.accept(r)} onNo={() => phone.decline(r)} />
      ))}
      {s.ready ? s.rings.map((r) => <Asking key={r.callId} what={t("in.customer")} who={r.number ? prettyPhone(r.number) : t("in.hidden")} number brief={r} busy={s.working} no={t("skip")} onYes={() => phone.answer(r)} onNo={() => phone.skip(r)} />) : null}

      <div className="thp-duty" data-on={s.ready || undefined}>
        <p className="thp-duty__st">
          <i className="thp-dot" data-st={s.ready ? "ready" : "break"} aria-hidden="true" />
          <b>{t(s.ready ? "state.ready" : "state.break")}</b>
          {desk?.operator ? <small>{t(s.ready ? "readyHint" : "breakHint")}</small> : null}
        </p>
        {s.ready ? (
          <button type="button" className="thp-btn" disabled={s.working} onClick={() => void phone.ready(false)}>
            <Pause size={16} aria-hidden="true" />
            {t("goBreak")}
          </button>
        ) : (
          <button type="button" className="thp-btn thp-btn--main" disabled={s.working} aria-busy={s.working || undefined} onClick={() => void phone.ready(true)}>
            <Mic size={16} aria-hidden="true" />
            {t("goReady")}
          </button>
        )}
      </div>

      {tabs.length > 1 ? (
        <div className="thp-tabs" role="tablist" aria-label={t("title")} onKeyDown={onTabsKey}>
          {tabs.map((x) => (
            <button key={x.key} type="button" role="tab" id={`${uid}${x.key}`} aria-selected={tab === x.key} aria-controls={`${uid}pane`} tabIndex={tab === x.key ? 0 : -1} onClick={() => setTab(x.key)}>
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
    </Body>
  );
}

// Why TH AI handed the customer over, and what was said before (guide
// 2026-12-26 §8). A call for help is named first.
type Brief = { urgent: boolean; reason: string; turns: { question: string; answer: string }[] };
function Handoff({ b }: { b: Brief }) {
  const t = useTranslations("crm.phone.ai");
  const th = useTranslations("svc.help");
  if (!b.urgent && !b.reason && !b.turns.length) return null;
  return (
    <div className="thp-brief" data-ai-private>
      {b.urgent ? <strong className="thp-sos">{t("sos")}</strong> : null}
      {b.reason && !(b.urgent && b.reason === "sos") ? <p>{th("reasonIs", { reason: th(`reason.${th.has(`reason.${b.reason}`) ? b.reason : "other"}`) })}</p> : null}
      {b.turns.length ? (
        <details>
          <summary>{th("before")}</summary>
          <ol>
            {b.turns.map((x, i) => (
              <li key={i}>
                {x.question ? <p><b>{t("client")}</b> {x.question}</p> : null}
                {x.answer ? <p><b>TH AI:</b> {x.answer}</p> : null}
              </li>
            ))}
          </ol>
        </details>
      ) : null}
    </div>
  );
}

function Asking({ what, who, number, busy, no, brief, onYes, onNo }: { what: string; who: string; number?: boolean; brief?: Brief; busy: boolean; no: string; onYes: () => void; onNo: () => void }) {
  const t = useTranslations("crm.phone");
  return (
    <div className="thp-ask" role="alert" data-sos={brief?.urgent || undefined}>
      <span className="thp-ask__ic" aria-hidden="true">
        <PhoneIncoming size={20} />
      </span>
      <span className="thp-ask__t">
        <small>{what}</small>
        <b className={number ? "thp-num" : undefined}>{who}</b>
      </span>
      {brief ? <Handoff b={brief} /> : null}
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
  const id = useId();
  return (
    <form
      className="thp-col"
      onSubmit={(e) => {
        e.preventDefault();
        void phone.dialNumber();
      }}
    >
      <div className="thp-field">
        <label htmlFor={`${id}n`}>{t("number")}</label>
        <input id={`${id}n`} type="tel" inputMode="tel" autoComplete="off" placeholder="+998 90 000 00 00" value={s.number} onChange={(e) => phone.setNumber(e.target.value)} maxLength={32} aria-invalid={s.notice === "badNumber" || undefined} />
      </div>
      {s.taken && s.taken.number === s.number ? <Handoff b={s.taken} /> : null}
      {s.canRetry ? (
        <>
          <button type="button" className="thp-btn thp-btn--main" disabled={s.working} aria-busy={s.working || undefined} onClick={() => void phone.retry()}>
            <RotateCw size={16} aria-hidden="true" />
            {t("retry")}
          </button>
          <small className="thp-hint">{t("retryHint")}</small>
        </>
      ) : (
        <button type="submit" className="thp-btn thp-btn--ok" disabled={s.working || !s.number.trim()} aria-busy={s.working || undefined}>
          <Phone size={16} aria-hidden="true" />
          {t("call")}
        </button>
      )}
    </form>
  );
}

function Missed({ s, onTaken }: { s: PhoneState; onTaken: () => void }) {
  const th = useTranslations("svc.help");
  const t = useTranslations("crm.phone");
  const locale = useLocale();
  if (!s.missed.length) return <Empty icon={<PhoneMissed size={20} />} text={t("missed.none")} />;
  return (
    <ul className="thp-list">
      {s.missed.map((m) => (
        <li key={m.id}>
          <span className="thp-row__ic" data-tone="miss" aria-hidden="true">
            <PhoneMissed size={16} />
          </span>
          <span className="thp-row__t">
            <b className="thp-num">••• {m.lastFour}</b>
            <small>{shortDateTime(m.when, locale)}</small>
            {m.urgent ? <strong className="thp-sos">{t("ai.sos")}</strong> : m.reason ? <small>{th.has(`reason.${m.reason}`) ? th(`reason.${m.reason}`) : th("reason.other")}</small> : null}
          </span>
          <button type="button" className="thp-btn thp-btn--sm" disabled={s.working} onClick={() => void phone.takeMissed(m.id).then((ok) => ok && onTaken())}>
            {t("missed.take")}
          </button>
        </li>
      ))}
    </ul>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");

function PeerLine({ p }: { p: PhonePeer }) {
  const t = useTranslations("crm.phone.peer");
  const st = ["ready", "busy", "break"].includes(p.status) ? p.status : "offline";
  return (
    <>
      <span className="thp-row__av" aria-hidden="true">
        {initials(p.name) || <Users size={15} />}
        <i className="thp-dot" data-st={st} />
      </span>
      <span className="thp-row__t">
        <b>{p.name || p.extension}</b>
        <small>
          <span className="thp-num">{p.extension}</span> · {t(st)}
        </small>
      </span>
    </>
  );
}

function Staff({ s }: { s: PhoneState }) {
  const t = useTranslations("crm.phone");
  const peers = s.desk?.peers ?? [];
  return (
    <>
      {s.desk?.operator ? null : <Note>{t("noDial")}</Note>}
      {peers.length ? (
        <ul className="thp-list">
          {peers.map((p) => (
            <li key={p.extension}>
              <PeerLine p={p} />
              <button type="button" className="thp-btn thp-btn--sq thp-btn--ok" disabled={s.working || p.status !== "ready"} onClick={() => void phone.callPeer(p)} aria-label={t("staff.call", { name: p.name || p.extension })} title={t("staff.call", { name: p.name || p.extension })}>
                <Phone size={17} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <Empty icon={<Users size={20} />} text={t("staff.none")} />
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
          <h3 className="thp-cap">{t("watch.day")}</h3>
          <dl className="thp-sum">
            {s.live.totals.map((x) => (
              <div key={x.status} data-st={x.status}>
                <dt>{t(`count.${t.has(`count.${x.status}`) ? x.status : "other"}`)}</dt>
                <dd className="thp-num">{x.count}</dd>
              </div>
            ))}
          </dl>
        </>
      ) : null}
      <h3 className="thp-cap">{t("watch.now")}</h3>
      {s.live?.live.length ? (
        <ul className="thp-list">
          {s.live.live.map((l) => (
            <li key={l.id} className="is-tall">
              <span className="thp-row__av" aria-hidden="true">
                {initials(l.operator) || <Headphones size={15} />}
                <i className="thp-dot" data-st={l.status === "active" ? "busy" : "break"} />
              </span>
              <span className="thp-row__t">
                <b>{l.operator}</b>
                <small>{status(l.status)}</small>
              </span>
              <div className="thp-two">
                {(["listen", "join"] as const).map((how) => (
                  <button key={how} type="button" className="thp-btn thp-btn--sm" disabled={s.working || l.status !== "active"} onClick={() => void phone.monitor(l.id, l.operator, how)}>
                    {how === "listen" ? <Headphones size={16} aria-hidden="true" /> : <Mic size={16} aria-hidden="true" />}
                    {t(`watch.${how}`)}
                  </button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <Empty icon={<Headphones size={20} />} text={t("watch.none")} />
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
  // A tool opened under the buttons is brought into sight in the panel.
  const subBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (sub) subBox.current?.scrollIntoView({ block: "nearest" });
  }, [sub]);
  const [pressed, setPressed] = useState("");
  const customer = call.kind === "external";
  const open = talking(call);
  const heard = s.audio === "on" || s.audio === "blocked";
  const toggle = (k: Sub) => ({ "aria-expanded": sub === k, onClick: () => setSub((cur) => (cur === k ? null : k)) });
  return (
    <Body
      foot={
        <button type="button" className="thp-btn thp-btn--end" disabled={s.ending} aria-busy={s.ending || undefined} onClick={() => void phone.hangup()}>
          <PhoneOff size={17} aria-hidden="true" />
          {t(call.kind === "monitor" ? "monitor.leave" : "act.end")}
        </button>
      }
    >
      <Notice s={s} />
      <Who call={call}>
        <span className="thp-who__st" data-on={open || undefined}>
          {status(call.status)}
          <Clock since={call.since} />
        </span>
        {s.recording || s.held || s.muted ? (
          <span className="thp-flags">
            {s.recording ? (
              <em data-tone="rec">
                <i aria-hidden="true" />
                {t("flag.rec")}
              </em>
            ) : null}
            {s.held ? <em data-tone="hold">{t("flag.held")}</em> : null}
            {s.muted ? <em>{t("flag.muted")}</em> : null}
          </span>
        ) : null}
      </Who>

      {call.kind === "monitor" ? <Note>{t(call.listen ? "monitor.listen" : "monitor.join")}</Note> : null}
      {s.advice && customer ? (
        <p className="thp-advice" role="status">
          <small>{t("advice.from")}</small>
          {s.advice}
        </p>
      ) : null}
      {call.brief ? <Handoff b={call.brief} /> : null}
      <Sound s={s} call={call} />
      {s.held ? <Note>{t("held")}</Note> : null}
      {s.recording ? <Note tone="ok">{t("record.on")}</Note> : null}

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
              <button type="button" disabled={!open || s.recording} data-rec={s.recording || undefined} {...toggle("record")}>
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
      <div ref={subBox} className="thp-sub">
        {heard && sub === "keys" && customer && open ? (
          <div className="thp-keys" role="group" aria-label={t("act.keys")}>
            <output className="thp-keys__out thp-num" aria-live="polite">
              {pressed}
            </output>
            {[...DIGITS].map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => {
                  setPressed((cur) => (cur + d).slice(-24));
                  phone.digit(d);
                }}
              >
                {d}
              </button>
            ))}
          </div>
        ) : null}
        {heard && sub === "record" && customer && open && !s.recording ? (
          <div className="thp-box">
            <b>{t("record.title")}</b>
            <q>{t("record.say")}</q>
            <button type="button" className="thp-btn thp-btn--main" disabled={s.working} aria-busy={s.working || undefined} onClick={() => void phone.record().then((ok) => ok && setSub(null))}>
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
      </div>
    </Body>
  );
}

// The customer's card: the workspace's own lead view inside the operator's
// workspace, else the CRM's lead page (components/crm/phoneLinks).
function useLeadLink(id: string | null | undefined): string | null {
  const dock = usePhoneDock();
  const { session } = useAuth();
  return leadCardHref(id, !!dock?.closest(".opx"), session);
}

function Who({ call, children }: { call: PhoneCall; children?: ReactNode }) {
  const t = useTranslations("crm.phone");
  const customer = call.kind === "external";
  const card = useLeadLink(customer ? call.leadId : null);
  const name = call.peer ? (customer ? prettyPhone(call.peer) : call.peer) : t(customer ? "in.hidden" : "title");
  return (
    <div className="thp-who">
      <span className="thp-who__av" aria-hidden="true">
        {customer || !call.peer ? <Phone size={22} /> : initials(call.peer)}
      </span>
      <b className={customer ? "thp-num" : undefined}>{name}</b>
      {children}
      {card ? (
        <Link href={card} className="thp-link">
          {t("card")}
        </Link>
      ) : null}
    </div>
  );
}

function Sound({ s, call }: { s: PhoneState; call: PhoneCall }) {
  const t = useTranslations("crm.phone.audio");
  if (s.audio === "on" || s.ending) return null;
  if (s.audio === "connecting" || s.audio === "reconnecting")
    return (
      <p className="thp-note thp-note--wait" role="status">
        <span className="thp-spin" aria-hidden="true" />
        <span>{t(s.audio)}</span>
      </p>
    );
  // Only a customer's call or a monitored one can be joined again.
  const again = s.audio !== "blocked" && (call.kind === "external" || call.kind === "monitor");
  const redial = call.status === "prepared" && !call.inbound;
  return (
    <div className="thp-box" data-tone="warn">
      <b>
        <TriangleAlert size={17} aria-hidden="true" />
        {t(s.audio === "blocked" ? "blocked" : "lost")}
      </b>
      {s.audio === "blocked" ? (
        <button type="button" className="thp-btn thp-btn--main" disabled={s.working} onClick={() => void phone.unlock()}>
          <Volume2 size={16} aria-hidden="true" />
          {t("unlock")}
        </button>
      ) : again ? (
        <button type="button" className="thp-btn thp-btn--main" disabled={s.working} aria-busy={s.working || undefined} onClick={() => void phone.reconnect()}>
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
    <div className="thp-box" data-tone={inv.accepted ? "ok" : undefined}>
      <b>
        {inv.accepted ? <CircleCheck size={17} aria-hidden="true" /> : <span className="thp-spin" aria-hidden="true" />}
        {t(inv.accepted ? "joined" : "waiting", { name: inv.name })}
      </b>
      {!inv.accepted ? (
        <button type="button" className="thp-btn" disabled={s.working} onClick={() => void phone.cancelInvite()}>
          {t("cancel")}
        </button>
      ) : inv.mode === "transfer" ? (
        <>
          <small>{t("handoffHint")}</small>
          <button type="button" className="thp-btn thp-btn--main" disabled={s.working} aria-busy={s.working || undefined} onClick={() => void phone.handoff()}>
            <PhoneForwarded size={16} aria-hidden="true" />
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
  if (!peers.length) return <Empty icon={<Users size={20} />} text={t("staff.none")} />;
  return (
    <ul className="thp-list">
      {peers.map((p) => (
        <li key={p.extension} className="is-tall">
          <PeerLine p={p} />
          <div className="thp-two">
            {(["conference", "transfer"] as const).map((mode) => (
              <button key={mode} type="button" className="thp-btn thp-btn--sm" disabled={s.working || p.status !== "ready"} onClick={() => void phone.addPeer(p, mode)}>
                {mode === "conference" ? <UserPlus size={16} aria-hidden="true" /> : <PhoneForwarded size={16} aria-hidden="true" />}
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
  const uid = useId();
  return (
    <div className="thp-box thp-col">
      {(["audioinput", "audiooutput"] as const).map((kind) => {
        const list = s.devices.filter((d) => d.kind === kind);
        const label = t(kind === "audioinput" ? "mic" : "speaker");
        return list.length ? (
          <div key={kind} className="thp-field">
            <span id={`${uid}${kind}`}>{label}</span>
            <Select
              ariaLabel={label}
              labelId={`${uid}${kind}`}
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
  const id = useId();
  return (
    <form
      className="thp-col"
      onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim()) return;
        void phone.advise(text).then((ok) => ok && setText(""));
      }}
    >
      <div className="thp-field">
        <label htmlFor={`${id}a`}>{t("label")}</label>
        <input id={`${id}a`} value={text} onChange={(e) => setText(e.target.value)} maxLength={500} placeholder={t("ph")} autoComplete="off" />
      </div>
      <button type="submit" className="thp-btn thp-btn--main" disabled={busy || !text.trim()} aria-busy={busy || undefined}>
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
  const id = useId();
  const area = useRef<HTMLTextAreaElement>(null);
  // A finished talk needs its summary, as in the lead's card.
  const need = call.status === "completed";
  const bad = tried && need && !text.trim();
  return (
    <form
      className="thp-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setTried(true);
        if (need && !text.trim()) area.current?.focus();
        else void phone.complete(text);
      }}
    >
      <Body
        foot={
          <>
            <button type="submit" className="thp-btn thp-btn--main" disabled={s.working} aria-busy={s.working || undefined}>
              <CircleCheck size={16} aria-hidden="true" />
              {t("result.save")}
            </button>
            {s.canLeave ? (
              <button type="button" className="thp-btn" disabled={s.working} onClick={() => phone.leaveResult()}>
                {t("result.leave")}
              </button>
            ) : null}
          </>
        }
      >
        <Notice s={s} />
        <Who call={call}>
          <span className="thp-who__st" data-end={call.status}>
            {status(call.status)}
          </span>
        </Who>
        <div className="thp-field" data-bad={bad || undefined}>
          <label htmlFor={`${id}s`}>
            {tc("summary")}
            {need ? <i aria-hidden="true"> *</i> : null}
          </label>
          <textarea ref={area} id={`${id}s`} rows={4} value={text} onChange={(e) => setText(e.target.value)} maxLength={20000} placeholder={tc("summaryPh")} required={need} aria-invalid={bad || undefined} aria-describedby={bad ? `${id}e` : undefined} />
          {bad ? (
            <em id={`${id}e`} role="alert">
              {tc("summaryNeed")}
            </em>
          ) : null}
        </div>
      </Body>
    </form>
  );
}
