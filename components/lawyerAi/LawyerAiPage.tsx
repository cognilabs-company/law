"use client";

import "./lawyerAi.css";
import { Suspense, useEffect, useState, type ReactElement } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { FileText, MessageCircleQuestion, Mic, Plus, Trash2 } from "lucide-react";
import { useRouter } from "@/i18n/navigation";
import { useAuth } from "@/lib/auth";
import { useUrlTab } from "@/lib/useUrlTab";
import { shortDateTime } from "@/lib/date";
import { notify } from "@/lib/toast";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { Skeleton } from "@/components/portal/DataState";
import { deleteIntakeSession, listIntakeSessions, type IntakeStep } from "@/lib/lawyerAi/api";
import { laiAllKnown, noteLaiError, type LaiFeature } from "@/lib/lawyerAi/gate";
import { useLaiFeature } from "@/lib/lawyerAi/useLai";
import TemplatesPanel from "./TemplatesPanel";
import IntakePanel from "./IntakePanel";
import RecordingsPanel from "./RecordingsPanel";
import { useLaiErrorText } from "./bits";
import { useOptionLabel } from "./ChatReplyAssist";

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
  const [tabRaw, setTabRaw] = useUrlTab(TABS, "templates");
  const [tab, setTabState] = useState<Tab>(tabRaw);
  const [openRec, setOpenRec] = useState(sp.get("rec") ?? "");
  const st: Record<Tab, string> = {
    templates: useLaiFeature("replies"),
    intake: useLaiFeature("intake"),
    recordings: useLaiFeature("recordings"),
  };
  const visible = TABS.filter((k) => st[k] === "on");
  const loading = TABS.some((k) => st[k] === "unknown") && !visible.length;
  const active: Tab | null = visible.includes(tab) ? tab : visible[0] ?? null;

  // Not in the pilot (or every flag off): this page does not exist for the
  // account. No error screen: back to the dashboard.
  useEffect(() => {
    if (!session) return;
    if (!visible.length && laiAllKnown()) router.replace(`/portal/${session.role}`);
  }, [visible.length, session, router]);

  const pick = (k: Tab) => {
    setTabState(k);
    setTabRaw(k);
  };
  const openRecording = (id: string) => {
    setOpenRec(id);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("rec", id);
    else url.searchParams.delete("rec");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  };

  const icons: Record<Tab, ReactElement> = { templates: <FileText aria-hidden />, intake: <MessageCircleQuestion aria-hidden />, recordings: <Mic aria-hidden /> };

  return (
    <div className="ppanel lai-page" data-ai-id="lawyer-ai.page">
      <div className="ppanel__h lai-page__h">
        <b>{t("title")}</b>
        <span className="advmuted">{t("lead")}</span>
      </div>
      {loading ? (
        <Skeleton rows={4} />
      ) : !active ? null : (
        <>
          <div className="segs lai-tabs" role="tablist" aria-label={t("title")}>
            {visible.map((k) => (
              <button key={k} type="button" role="tab" id={`lai-tab-${k}`} aria-controls={`lai-panel-${k}`} className="seg" aria-selected={active === k} onClick={() => pick(k)}>
                {icons[k]}
                {t(`tabs.${k}`)}
              </button>
            ))}
          </div>
          <div role="tabpanel" id={`lai-panel-${active}`} aria-labelledby={`lai-tab-${active}`} className="lai-page__body" data-feature={FEATURE[active]}>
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
  const [sessions, setSessions] = useState<IntakeStep[] | null>(null);
  const [current, setCurrent] = useState("");
  const [picked, setPicked] = useState("");
  const [fresh, setFresh] = useState(0);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    listIntakeSessions()
      .then((x) => alive && setSessions(x))
      .catch((e) => {
        if (!alive) return;
        noteLaiError("intake", e);
        setSessions([]);
      });
    return () => {
      alive = false;
    };
  }, [reload]);

  async function remove(s: IntakeStep) {
    const ok = await confirmDialog({ title: t("deleteTitle"), text: s.title || areaLabel(s.practiceArea), tone: "danger", confirmLabel: t("delete") });
    if (!ok) return;
    try {
      await deleteIntakeSession(s.sessionId);
      if (current === s.sessionId) {
        setCurrent("");
        setPicked("");
        setFresh((n) => n + 1);
      }
      setSessions((xs) => xs?.filter((x) => x.sessionId !== s.sessionId) ?? xs);
      notify.success(t("deleted"));
    } catch (e) {
      if (!noteLaiError("intake", e)) notify.error(errText(e));
    }
  }

  return (
    <div className="lai-intake-tab">
      <div className="lai-intake-tab__main">
        {/* A session picked from the list is loaded; a new one keeps its
            panel when the server gives it an id. */}
        <IntakePanel
          key={picked || `new-${fresh}`}
          sessionId={picked || undefined}
          onSession={(id) => {
            setCurrent(id);
            setReload((n) => n + 1);
          }}
        />
      </div>
      <aside className="lai-sessions" aria-label={t("sessions")}>
        <div className="lai-sessions__h">
          <b>{t("sessions")}</b>
          <button
            type="button"
            className="btn btn--line btn--sm"
            onClick={() => {
              setCurrent("");
              setPicked("");
              setFresh((n) => n + 1);
            }}
          >
            <Plus aria-hidden />
            {t("new")}
          </button>
        </div>
        {sessions === null ? (
          <Skeleton rows={2} />
        ) : !sessions.length ? (
          <p className="lai-rp__hint">{t("noSessions")}</p>
        ) : (
          <ul>
            {sessions.map((s) => (
              <li key={s.sessionId} className="lai-session" data-on={current === s.sessionId ? "" : undefined}>
                <button type="button" className="lai-session__open" onClick={() => { setCurrent(s.sessionId); setPicked(s.sessionId); }}>
                  <b>{s.title || areaLabel(s.practiceArea) || t("untitled")}</b>
                  <small>{[s.practiceArea && s.title ? areaLabel(s.practiceArea) : "", s.progress.ready ? t("readyShort") : "", s.updatedAt ? shortDateTime(s.updatedAt, locale) : ""].filter(Boolean).join(" · ")}</small>
                </button>
                <button type="button" className="mxr__ib lai-session__del" onClick={() => void remove(s)} aria-label={t("delete")} title={t("delete")}>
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
