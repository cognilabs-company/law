"use client";

import "./lawyerAi.css";
import { Suspense, useEffect, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { FileText, MessageCircleQuestion, Mic, Plus, Trash2 } from "lucide-react";
import { useRouter } from "@/i18n/navigation";
import { useAuth } from "@/lib/auth";
import { useUrlTab } from "@/lib/useUrlTab";
import { shortDateTime } from "@/lib/date";
import { notify } from "@/lib/toast";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import InlineAlert from "@/components/ui/InlineAlert";
import { ErrorState, Skeleton } from "@/components/portal/DataState";
import { deleteIntakeSession, listIntakeSessions, type IntakeStep } from "@/lib/lawyerAi/api";
import { laiAllKnown, noteLaiError, type LaiFeature } from "@/lib/lawyerAi/gate";
import { useLaiFeature, useLaiProbe } from "@/lib/lawyerAi/useLai";
import TemplatesPanel from "./TemplatesPanel";
import IntakePanel from "./IntakePanel";
import RecordingsPanel from "./RecordingsPanel";
import { useLaiErrorText, useOptionLabel } from "./bits";

const TABS = ["templates", "intake", "recordings"] as const;
type Tab = (typeof TABS)[number];
const FEATURE: Record<Tab, LaiFeature> = { templates: "replies", intake: "intake", recordings: "recordings" };

export default function LawyerAiPage(): ReactElement {
  return (
    <Suspense>
      <Page />
    </Suspense>
  );
}

function Page(): ReactElement {
  const t = useTranslations("lawyerAi.page");
  const { session } = useAuth();
  const router = useRouter();
  const sp = useSearchParams();
  // The tab and the open recording live in the address, so a notification
  // clicked while this page is open leads to its recording too.
  const [tab, setTab] = useUrlTab(TABS, "templates");
  const openRec = sp.get("rec") ?? "";
  const probe = useLaiProbe();
  const st: Record<Tab, string> = {
    templates: useLaiFeature("replies"),
    intake: useLaiFeature("intake"),
    recordings: useLaiFeature("recordings"),
  };
  const visible = TABS.filter((k) => st[k] === "on");
  const asked = st[tab] === "unknown" && !probe.failed;
  const active: Tab | null = asked ? null : visible.includes(tab) ? tab : visible[0] ?? null;
  const bar = useRef<HTMLDivElement>(null);

  // Not in the pilot (or every flag off): this page does not exist for the
  // account. No error screen: back to the dashboard.
  useEffect(() => {
    if (!session) return;
    if (!visible.length && laiAllKnown()) router.replace(`/portal/${session.role}`);
  }, [visible.length, session, router]);

  const openRecording = (id: string) => {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("rec", id);
    else url.searchParams.delete("rec");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  };
  const onKey = (e: KeyboardEvent, i: number) => {
    const n = visible.length;
    const to = e.key === "ArrowRight" ? (i + 1) % n : e.key === "ArrowLeft" ? (i - 1 + n) % n : -1;
    if (to < 0) return;
    e.preventDefault();
    setTab(visible[to]);
    bar.current?.querySelectorAll<HTMLButtonElement>("[role=tab]")[to]?.focus();
  };

  const icons: Record<Tab, ReactElement> = { templates: <FileText aria-hidden />, intake: <MessageCircleQuestion aria-hidden />, recordings: <Mic aria-hidden /> };

  return (
    <div className="lai-page" data-ai-id="lawyer-ai.page">
      <p className="lai-page__lead">{t("lead")}</p>
      {!active ? (
        <div className="lx-card lai-card">{probe.failed ? <ErrorState title={t("loadFailed")} onRetry={probe.retry} /> : <Skeleton rows={4} />}</div>
      ) : (
        <>
          {probe.failed ? (
            <InlineAlert tone="warn" action={{ label: t("retry"), onClick: probe.retry }}>
              {t("someFailed")}
            </InlineAlert>
          ) : null}
          {visible.length > 1 ? (
            <div ref={bar} className="lai-tabs" role="tablist" aria-label={t("title")} style={{ gridTemplateColumns: `repeat(${visible.length}, minmax(0, 1fr))` }}>
              {visible.map((k, i) => (
                <button key={k} type="button" role="tab" id={`lai-tab-${k}`} aria-controls={`lai-panel-${k}`} aria-selected={active === k} tabIndex={active === k ? 0 : -1} onClick={() => setTab(k)} onKeyDown={(e) => onKey(e, i)}>
                  {icons[k]}
                  <span>{t(`tabs.${k}`)}</span>
                </button>
              ))}
            </div>
          ) : null}
          <div role="tabpanel" id={`lai-panel-${active}`} aria-labelledby={visible.length > 1 ? `lai-tab-${active}` : undefined} aria-label={visible.length > 1 ? undefined : t(`tabs.${active}`)} className="lai-page__body" data-feature={FEATURE[active]}>
            {active === "templates" ? <TemplatesPanel /> : active === "intake" ? <IntakeTab /> : <RecordingsPanel openId={openRec} onOpen={openRecording} />}
          </div>
        </>
      )}
    </div>
  );
}

function IntakeTab(): ReactElement {
  const t = useTranslations("lawyerAi.intake");
  const locale = useLocale();
  const areaLabel = useOptionLabel("areas");
  const errText = useLaiErrorText();
  const top = useRef<HTMLDivElement>(null);
  const [sessions, setSessions] = useState<IntakeStep[] | null>(null);
  const [fail, setFail] = useState<unknown>(null);
  const [current, setCurrent] = useState("");
  const [picked, setPicked] = useState("");
  const [fresh, setFresh] = useState(0);
  const [reload, setReload] = useState(0);
  const [removing, setRemoving] = useState("");

  useEffect(() => {
    let alive = true;
    listIntakeSessions()
      .then((x) => {
        if (!alive) return;
        setSessions(x);
        setFail(null);
      })
      .catch((e) => {
        if (alive && !noteLaiError("intake", e)) setFail(e);
      });
    return () => {
      alive = false;
    };
  }, [reload]);

  function startNew() {
    setCurrent("");
    setPicked("");
    setFresh((n) => n + 1);
  }
  function open(id: string) {
    setCurrent(id);
    setPicked(id);
    // The list sits under the questions while one is open: show the top.
    top.current?.scrollIntoView({ block: "start" });
  }
  async function remove(s: IntakeStep) {
    if (removing) return;
    const ok = await confirmDialog({ title: t("deleteTitle"), text: s.title || areaLabel(s.practiceArea), tone: "danger", confirmLabel: t("delete") });
    if (!ok) return;
    setRemoving(s.sessionId);
    try {
      await deleteIntakeSession(s.sessionId);
      if (current === s.sessionId) startNew();
      setSessions((xs) => xs?.filter((x) => x.sessionId !== s.sessionId) ?? xs);
      notify.success(t("deleted"));
    } catch (e) {
      if (!noteLaiError("intake", e)) notify.error(errText(e));
    } finally {
      setRemoving("");
    }
  }

  return (
    <div ref={top} className="lai-intake-tab" data-open={current ? "" : undefined}>
      <div className="lx-card lai-card">
        {/* A session picked from the list is loaded; a new one keeps its
            panel when the server gives it an id. */}
        <IntakePanel
          key={picked || `new-${fresh}`}
          sessionId={picked || undefined}
          onRestart={startNew}
          onSession={(id) => {
            setCurrent(id);
            setReload((n) => n + 1);
          }}
        />
      </div>
      <aside className="lx-card lai-card lai-sessions" aria-label={t("sessions")}>
        <div className="lai-sessions__h">
          <h2 className="lai-h">{t("sessions")}</h2>
          {current ? (
            <button type="button" className="btn btn--line btn--sm" onClick={() => { startNew(); top.current?.scrollIntoView({ block: "start" }); }}>
              <Plus aria-hidden />
              {t("new")}
            </button>
          ) : null}
        </div>
        {fail && !sessions?.length ? (
          <ErrorState title={t("sessionsFailed")} onRetry={() => setReload((n) => n + 1)} compact />
        ) : sessions === null ? (
          <Skeleton rows={2} />
        ) : !sessions.length ? (
          <p className="lai-hint">{t("noSessions")}</p>
        ) : (
          <ul>
            {sessions.map((s) => (
              <li key={s.sessionId} className="lai-session" data-on={current === s.sessionId ? "" : undefined}>
                <button type="button" className="lai-session__open" aria-current={current === s.sessionId || undefined} onClick={() => open(s.sessionId)}>
                  <b>{s.title || areaLabel(s.practiceArea) || t("untitled")}</b>
                  <small>{[s.practiceArea && s.title ? areaLabel(s.practiceArea) : "", s.progress.ready ? t("readyShort") : "", s.updatedAt ? shortDateTime(s.updatedAt, locale) : ""].filter(Boolean).join(" · ")}</small>
                </button>
                <button type="button" className="lai-ib lai-session__del" onClick={() => void remove(s)} disabled={removing === s.sessionId} aria-label={`${t("delete")}: ${s.title || areaLabel(s.practiceArea) || t("untitled")}`} title={t("delete")}>
                  <Trash2 aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
      </aside>
    </div>
  );
}
