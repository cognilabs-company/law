"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLocale, useTranslations } from "next-intl";
import { usePathname, useRouter } from "@/i18n/navigation";
import { useAuth } from "@/lib/auth";
import { toast } from "@/lib/toast";
import { isAborted, logApiError } from "@/lib/http";
import { aiField, aiModalOpener } from "@/lib/ai/registry";
import { openModalRoot } from "@/lib/ai/dom";
import { findTarget, focusInput, revealTarget, waitForTarget } from "@/lib/guide/targets";
import { guideHref } from "@/lib/guide/routes";
import { focusApproval } from "@/lib/agentBus";
import { AgentVoiceSession, type VoiceSnapshot } from "@/lib/agentVoice";
import RobotAvatar from "@/components/guide/RobotAvatar";
import { agentChat, agentContract, agentErrorKind, agentUiResult, normReply, probeAgent, resetAgentContract } from "@/lib/agent/api";
import { buildUi } from "@/lib/agent/capabilities";
import { buildUiContext } from "@/lib/agent/context";
import { agentFilters, agentSelection } from "@/lib/agent/selection";
import { executeRender, isHere, type ExecDeps } from "@/lib/agent/executor";
import { announceAgentUrl } from "@/lib/agent/useAgentQuery";
import { cardHref, screenHref, screenOfPath, stripLocale } from "@/lib/agent/registry";
import { agentMsgId, agentState, closeAgent, openAgent, patchAgent, pushAgentMsg, resetAgent, useAgent, type AgentMsg } from "@/lib/agent/store";
import type { AgentCard, AgentReply, AgentRoleTree, AgentUiContract, TourStep, UiResultCode } from "@/lib/agent/types";
import AgentWindow from "./AgentWindow";
import TourOverlay from "./TourOverlay";
import "./agent.css";

const ROUTE_WAIT_MS = 3000;
const LIVE = new Set(["connecting", "listening", "thinking", "speaking", "reconnecting"]);

// In-app navigations since the page loaded: "back" has somewhere to go.
let navs = 0;
let lastHref = "";
// One probe per signed-in account and page load.
let probed: { user: string; p: Promise<void> } | null = null;

// The window is a bottom sheet that hides most of the page (agent.css).
const narrow = () => window.matchMedia("(max-width: 900px)").matches;
const onNarrow = (fn: () => void) => {
  const mq = window.matchMedia("(max-width: 900px)");
  mq.addEventListener("change", fn);
  return () => mq.removeEventListener("change", fn);
};
// Render steps that live in the chat; everything else happens on the page.
const IN_CHAT = new Set(["show_card", "show_results", "confirm_ui", "toast"]);

const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));
const here = () => `${stripLocale(window.location.pathname)}${window.location.search}`;

// The user is typing somewhere on the page (not in the agent window).
function typing(): boolean {
  const a = document.activeElement;
  if (!(a instanceof HTMLElement) || a.closest(".agt")) return false;
  return a.matches("input:not([type=button]):not([type=submit]):not([type=checkbox]):not([type=radio]),textarea,[contenteditable=true],[contenteditable='']");
}

function setNative(el: HTMLElement, value: string): boolean {
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return false;
  if (el.disabled || el.readOnly || (el instanceof HTMLInputElement && /^(password|hidden|file)$/.test(el.type))) return false;
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

const agentMsg = (r: AgentReply, voice = false): AgentMsg => ({
  kind: "agent",
  id: agentMsgId(),
  text: r.reply,
  runId: r.runId,
  mode: r.mode,
  cards: r.cards,
  results: r.uiStatus === "ok" ? r.results : [],
  suggestions: r.suggestions,
  approvalIds: r.approvalIds,
  voice,
});

// The one agent window of the lawyer cabinet (LexGo Agent web guide §I),
// mounted once by the portal shells next to the system assistant: probes
// availability, keeps the conversation in lib/agent/store across pages,
// sends `ui` + `ui_context` with every message and runs the web renderings.
// Hidden entirely for anyone outside the pilot (404 agent_not_in_pilot).
export default function AgentHost({ role, launcher = "auto", onOpen, onGuide }: { role: string; launcher?: "auto" | "always" | "none"; onOpen?: () => void; onGuide?: () => void }) {
  const tree: AgentRoleTree | null = role === "advocate" || role === "lawyer" ? role : null;
  const { session } = useAuth();
  const user = session?.id ?? "";
  const st = useAgent();
  const small = useSyncExternalStore(onNarrow, narrow, () => false);
  const t = useTranslations("agent.win");
  const te = useTranslations("agent.err");
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const [voice, setVoice] = useState<VoiceSnapshot | null>(null);
  const sess = useRef<AgentVoiceSession | null>(null);
  const mirrored = useRef(0);
  const ctrl = useRef<AbortController | null>(null);
  const contract = useRef<AgentUiContract | null>(null);

  // The store outlives this component: another account signing in on the
  // same page load must not see the previous one's conversation.
  useLayoutEffect(() => {
    if (!user || !probed || probed.user === user) return;
    probed = null;
    resetAgent();
    resetAgentContract();
  }, [user]);

  // ── Availability (section B) ── a probe that failed (no network) is
  // tried again on the next page.
  useEffect(() => {
    if (!tree || !user) return;
    if (probed?.user === user) return;
    const p = (async () => {
      try {
        const r = await probeAgent();
        patchAgent({ avail: r.available ? "on" : "off", voice: r.voice });
        if (r.available) contract.current = await agentContract();
      } catch {
        probed = null;
      }
    })();
    probed = { user, p };
  }, [tree, user, pathname]);
  useEffect(() => {
    if (st.avail === "on" && !contract.current) void agentContract().then((c) => (contract.current = c));
  }, [st.avail]);

  // ── Where the lawyer is ──
  useEffect(() => {
    const h = `${pathname}${window.location.search}`;
    if (lastHref && lastHref !== h && stripLocale(lastHref) !== stripLocale(h)) navs += 1;
    lastHref = h;
  }, [pathname]);

  const canOpen = useCallback((path: string) => Boolean(tree && guideHref(path, tree)), [tree]);
  const uiPayload = useCallback(() => {
    if (!tree) return null;
    const ui = buildUi({ role: tree, locale, canOpen, contract: contract.current });
    const ui_context = buildUiContext({ role: tree, pathname: window.location.pathname, search: window.location.search, selected: agentSelection(), filters: agentFilters(), canGoBack: navs > 0, maxFilters: contract.current?.maxFilters });
    return { ui, ui_context };
  }, [tree, locale, canOpen]);

  // ── The executor's browser side (section I.2) ──
  const navigate = useCallback(
    async (href: string) => {
      router.push(href);
      const t0 = Date.now();
      while (Date.now() - t0 < ROUTE_WAIT_MS) {
        await sleep(80);
        if (isHere(href, here())) {
          announceAgentUrl();
          return true;
        }
      }
      return false;
    },
    [router],
  );

  const deps = useCallback(
    (report: (key: string, code: UiResultCode) => void): ExecDeps | null => {
      if (!tree) return null;
      return {
        role: tree,
        resolveHref: (raw) => {
          const to = guideHref(raw, tree);
          return to.startsWith(`/portal/${tree}`) ? to : "";
        },
        here,
        navigate,
        back: async () => {
          const before = here();
          router.back();
          const t0 = Date.now();
          while (Date.now() - t0 < ROUTE_WAIT_MS) {
            await sleep(80);
            if (here() !== before) {
              announceAgentUrl();
              return true;
            }
          }
          return false;
        },
        canGoBack: () => navs > 0,
        reveal: async (id) => {
          if (!findTarget(id, true, false)) await revealTarget(id);
        },
        waitTarget: async (id, ms) => Boolean(await waitForTarget(id, ms, undefined, false)),
        highlight: (id, ms) => {
          const el = findTarget(id, true, false);
          if (!el) return;
          const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
          const win = narrow() ? null : document.querySelector(".agt.ains")?.getBoundingClientRect();
          if (win) {
            // Keep the item visible: the window takes the other side when it
            // lies over the item's middle.
            const r = el.getBoundingClientRect();
            const mid = r.left + r.width / 2;
            if (mid > win.left - 8 && mid < win.right + 8) patchAgent({ side: mid > window.innerWidth / 2 ? "left" : "right" });
          }
          el.scrollIntoView({ block: "center", inline: "nearest", behavior: reduce ? "auto" : "smooth" });
          el.classList.add("agt-focus");
          el.setAttribute("data-agent-focus", "");
          window.setTimeout(() => {
            el.classList.remove("agt-focus");
            el.removeAttribute("data-agent-focus");
          }, ms);
        },
        focusInput: (id) => {
          const el = findTarget(id, true, false);
          return el ? focusInput(el) : false;
        },
        openModal: async (id) => {
          // The page that registers the opener may still be arriving.
          let opener = aiModalOpener(id);
          for (let t0 = Date.now(); !opener && Date.now() - t0 < ROUTE_WAIT_MS; opener = aiModalOpener(id)) await sleep(100);
          if (opener) opener();
          else if (!(await revealTarget(id))) return false;
          const t0 = Date.now();
          while (Date.now() - t0 < ROUTE_WAIT_MS) {
            if (openModalRoot() || findTarget(id, true, false)) return true;
            await sleep(100);
          }
          return false;
        },
        fill: async (fields) => {
          const filled: string[] = [];
          const ids = Object.keys(fields).slice(0, 12);
          // The form may still be opening.
          const t0 = Date.now();
          while (Date.now() - t0 < 1500 && !ids.some((id) => aiField(id) || findTarget(id, true, false))) await sleep(100);
          for (const id of ids) {
            const value = fields[id];
            if (value == null || value.length > 2000) continue;
            const reg = aiField(id);
            if (reg) {
              if (reg.disabled || reg.fillable === false) continue;
              try {
                reg.set(value);
                filled.push(id);
              } catch {
                /* the page refused the value */
              }
              continue;
            }
            const el = findTarget(id, true, false);
            const field = el?.matches("input,textarea") ? el : el?.querySelector<HTMLElement>("input,textarea");
            if (field && setNative(field, value)) filled.push(id);
          }
          return filled;
        },
        prefilled: (form) => {
          patchAgent({ prefill: form });
          void (async () => {
            const submit = (await waitForTarget(`${form}.submit`, 1500, undefined, false)) as HTMLElement | null;
            if (!submit) return;
            // Let the dialog place its own first focus, then move it to Save
            // — focus only, never a press (rule 3). Someone typing elsewhere
            // on the page keeps their caret (rule 5).
            await sleep(250);
            const host = submit.closest("form, [role=dialog], .amodal");
            // The lawyer reads the form from its top, the agent's note first.
            const note = host?.querySelector<HTMLElement>(".agt-prefill");
            (note ?? submit).scrollIntoView({ block: "nearest" });
            if (!typing() || (host && host.contains(document.activeElement))) submit.focus({ preventScroll: true });
          })();
        },
        tour: (steps) => patchAgent({ tour: { steps, index: 0 }, open: false }),
        toast: (text, missing) => toast(text, { tone: missing ? "err" : "info" }),
        report,
      };
    },
    [tree, navigate, router],
  );

  const runReply = useCallback(
    async (r: AgentReply, report: (key: string, code: UiResultCode) => void) => {
      if (agentState().uiOff || r.uiStatus !== "ok" || !r.web.length) return;
      const d = deps(report);
      if (!d) return;
      if (narrow() && agentState().open && r.web.some((a) => !IN_CHAT.has(a.type))) patchAgent({ peek: true });
      await executeRender(r.runId || "local", r.web, d, t("notFound"));
    },
    [deps, t],
  );

  const httpReport = useCallback(
    (runId: string) => (key: string, code: UiResultCode) => {
      if (!runId) return;
      void agentUiResult({ runId, actionId: key, status: "failed", code, locale })
        .then((f) => {
          if (f) pushAgentMsg({ kind: "note", id: agentMsgId(), text: f.text, cards: f.cards });
        })
        .catch((e) => logApiError("agent ui result", e));
    },
    [locale],
  );

  const send = useCallback(
    async (message: string) => {
      if (!tree || agentState().busy) return;
      pushAgentMsg({ kind: "me", id: agentMsgId(), text: message });
      patchAgent({ busy: true, progress: "" });
      ctrl.current?.abort();
      const c = new AbortController();
      ctrl.current = c;
      const ask = async (withUi: boolean) => {
        const p = withUi ? uiPayload() : null;
        const sel = agentSelection() ?? (p?.ui_context.selected || null);
        return agentChat(
          { message, order_id: sel?.type === "order" ? sel.id : null, stream: false, ...(p ? { ui: p.ui, ui_context: p.ui_context } : {}) },
          { signal: c.signal, locale, onProgress: (label) => patchAgent({ progress: label }) },
        );
      };
      try {
        let r: AgentReply;
        try {
          r = await ask(!agentState().uiOff);
        } catch (e) {
          if (agentErrorKind(e) !== "ui_disabled") throw e;
          // Screen driving is off for this account: plain chat from now on.
          patchAgent({ uiOff: true });
          r = await ask(false);
        }
        if (c.signal.aborted) return;
        pushAgentMsg(agentMsg(r));
        patchAgent({ busy: false, progress: "" });
        await runReply(r, httpReport(r.runId));
      } catch (e) {
        if (isAborted(e)) return;
        const kind = agentErrorKind(e);
        if (kind === "hidden") {
          patchAgent({ avail: "off", open: false, peek: false, busy: false });
          return;
        }
        if (kind === "other") logApiError("agent chat", e);
        const key = kind === "kill_switch" ? "kill" : kind === "daily_limit" ? "limit" : kind === "invalid" ? "invalid" : kind === "offline" ? "offline" : "generic";
        pushAgentMsg({ kind: "err", id: agentMsgId(), text: te(key), retry: kind === "daily_limit" || kind === "kill_switch" ? "" : message });
      } finally {
        if (ctrl.current === c) {
          ctrl.current = null;
          patchAgent({ busy: false, progress: "" });
        }
      }
    },
    [tree, locale, uiPayload, runReply, httpReport, te],
  );

  // ── Cards: Open shows the item on its screen ──
  const openCard = useCallback(
    async (card: AgentCard) => {
      const d = deps(() => undefined);
      if (!tree || !d) return;
      const href = cardHref(card, tree);
      if (!href) return;
      if (narrow()) closeAgent();
      await executeRender(`card-${agentMsgId()}`, [{ key: "open", id: "open", type: "navigate", href, screen: "", params: {}, target: "", modal: "", form: "", text: "", action: "", fields: {}, steps: [], items: [], durationMs: 0, requiresConfirmation: false }], d, t("notFound"));
    },
    [deps, tree, t],
  );

  const openApproval = useCallback(
    (id: string) => {
      if (!tree) return;
      if (narrow()) closeAgent();
      router.push(`/portal/${tree}/assistant?approval=${encodeURIComponent(id)}`);
      window.setTimeout(() => focusApproval(id), 400);
    },
    [router, tree],
  );

  // ── Tour steps that live on another screen ──
  const goToStep = useCallback(
    async (step: TourStep) => {
      if (!tree || !step.screen) return;
      const cur = screenOfPath(window.location.pathname, window.location.search, tree).screen;
      if (cur === step.screen) return;
      const href = guideHref(screenHref(step.screen, tree), tree);
      if (href) await navigate(href);
    },
    [tree, navigate],
  );

  // ── Voice (section E, I.6) ──
  const onUiAction = useCallback(
    (raw: Record<string, unknown>) => {
      const r = normReply({ ...raw, ui_actions: raw.actions, ui_render: raw.render, ui_status: raw.ui_status ?? "ok", reply: "" }, locale);
      if (r.cards.length || r.results.length || r.suggestions.length) pushAgentMsg(agentMsg(r, true));
      void runReply(r, (key, code) => sess.current?.sendUiResult(key, "failed", code));
    },
    [locale, runReply],
  );

  const toggleVoice = useCallback(() => {
    const live = sess.current && LIVE.has(sess.current.snap.status);
    if (live) {
      sess.current?.stop();
      return;
    }
    const info = agentState().voice;
    if (!info) return;
    const lang = locale === "ru" && info.languages.includes("ru") ? "ru" : info.languages.includes("uz") ? "uz" : info.languages[0];
    const s = new AgentVoiceSession({
      wsPath: info.wsPath,
      language: lang,
      ttsRate: info.ttsRate,
      onApproval: (id) => focusApproval(id),
      ui: () => (agentState().uiOff ? null : uiPayload()),
      onUiAction,
    });
    sess.current?.stop();
    sess.current = s;
    mirrored.current = 0;
    // One "waiting for your approval" box per approval, not one per sentence.
    const asked = (id: string) => agentState().msgs.some((m) => m.kind === "agent" && m.approvalIds.includes(id));
    s.subscribe((snap) => {
      if (sess.current !== s) return;
      setVoice(snap);
      for (const l of snap.lines) {
        if (l.id <= mirrored.current) continue;
        mirrored.current = l.id;
        if (l.who === "me") pushAgentMsg({ kind: "me", id: agentMsgId(), text: l.text, voice: true });
        else pushAgentMsg({ kind: "agent", id: agentMsgId(), text: l.text, runId: "", mode: "", cards: [], results: [], suggestions: [], approvalIds: snap.approval && !asked(snap.approval.id) ? [snap.approval.id] : [], voice: true });
      }
    });
    void s.start();
  }, [locale, uiPayload, onUiAction]);

  // The screen changed during a conversation: tell the server.
  useEffect(() => {
    const s = sess.current;
    if (!s || !LIVE.has(s.snap.status) || agentState().uiOff) return;
    const p = uiPayload();
    if (p) s.sendUiContext(p.ui_context as unknown as Record<string, unknown>);
  }, [pathname, uiPayload]);

  useEffect(
    () => () => {
      ctrl.current?.abort();
      sess.current?.stop();
      sess.current = null;
    },
    [],
  );

  // Esc / the shortcut close and open the window from anywhere.
  useEffect(() => {
    if (st.avail !== "on") return;
    const onKey = (e: KeyboardEvent) => {
      // A dialog on top of the page takes its own Escape first.
      if (e.key === "Escape" && !e.defaultPrevented && agentState().open && !agentState().tour && !openModalRoot()) closeAgent();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [st.avail]);

  if (!tree || st.avail !== "on") return null;

  const open = () => {
    onOpen?.();
    openAgent();
  };
  const fresh = () => {
    ctrl.current?.abort();
    const s = sess.current;
    sess.current = null;
    s?.stop();
    setVoice(null);
    patchAgent({ msgs: [], busy: false, progress: "" });
  };
  const stop = () => {
    ctrl.current?.abort();
    patchAgent({ busy: false, progress: "" });
  };

  return (
    <>
      {!st.open && launcher !== "none" && !st.tour ? (
        <button type="button" className={`agt-launch${launcher === "always" ? " agt-launch--always" : ""}`} onClick={open} aria-label={t("open")} title={t("title")} data-ai-id="agent.window.open">
          <RobotAvatar size={34} mood="idle" />
          <span className="agt-launch__t">{t("title")}</span>
        </button>
      ) : null}
      {st.open ? (
        <AgentWindow
          msgs={st.msgs}
          busy={st.busy}
          progress={st.progress}
          uiOff={st.uiOff}
          peek={st.peek && small}
          side={st.side}
          voiceOn={Boolean(st.voice)}
          voice={voice}
          onSend={(m) => void send(m)}
          onStop={stop}
          onExpand={openAgent}
          onClose={closeAgent}
          onNew={fresh}
          onGuide={
            onGuide
              ? () => {
                  closeAgent();
                  onGuide();
                }
              : undefined
          }
          onOpenCard={(c) => void openCard(c)}
          onApproval={openApproval}
          onVoice={toggleVoice}
          onMute={() => sess.current?.setMuted(!sess.current.snap.muted)}
        />
      ) : null}
      <TourOverlay goTo={goToStep} />
    </>
  );
}
