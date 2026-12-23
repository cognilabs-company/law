"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { usePathname, useRouter } from "@/i18n/navigation";
import Tabs from "@/components/ui/Tabs";
import AgentApprovals from "@/components/portal/AgentApprovals";
import AiAssistant from "@/components/portal/AiAssistant";
import { IconSparkle, IconMic } from "@/components/icons";
import { useAuth } from "@/lib/auth";
import { isAborted, logApiError } from "@/lib/http";
import { watchAgentCalls } from "@/lib/agentBus";
import { useAgentOn } from "@/lib/agent/store";
import { getAgentAnalytics, type AgentAnalytics } from "@/lib/services/lawyerAgent";
import AgentControls from "./AgentControls";
import AgentHub from "./AgentHub";

type Tab = "assistant" | "agent";

// The AI page of an advocate or lawyer: the agent's approvals on top, then the
// case assistant and — once the owner switches the agent on (analytics
// answers) — an "AI agent" tab beside it. With the agent off nothing changes.
export default function SellerAssistant({ role }: { role: "advocate" | "lawyer" }) {
  const t = useTranslations("agentHub");
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { session } = useAuth();
  const me = session?.id ?? "";
  const [analytics, setAnalytics] = useState<AgentAnalytics | null>(null);
  const [load, setLoad] = useState<"loading" | "ready" | "off" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  const agentOn = useAgentOn();
  const [seenAgent, setSeenAgent] = useState(false);

  useEffect(() => {
    if (!me) return;
    const ac = new AbortController();
    getAgentAnalytics(ac.signal).then(
      (a) => {
        setAnalytics(a);
        setLoad(a ? "ready" : "off");
      },
      (e) => {
        if (isAborted(e)) return;
        logApiError("agent analytics", e);
        setLoad("failed");
      },
    );
    return () => ac.abort();
  }, [me, attempt]);

  // A link to the agent's tab (its answered call, a notification) opens it
  // at once, also while the figures load or when they cannot be read.
  const wants = sp.get("tab") === "agent";
  const show = load === "ready" || (load === "failed" && (agentOn || wants)) || (load === "loading" && wants);
  const tab: Tab = wants && show ? "agent" : "assistant";
  // The voice card stays mounted after the first visit, so a conversation
  // goes on while the lawyer looks at the case assistant.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { if (tab === "agent") setSeenAgent(true); }, [tab]);

  // An agent call answered on this page while the other tab is open.
  useEffect(() => {
    if (load === "off") return;
    return watchAgentCalls(() => {
      router.replace(`${pathname}?tab=agent`, { scroll: false });
    });
  }, [load, pathname, router]);

  const pick = (k: Tab) => router.replace(k === "agent" ? `${pathname}?tab=agent` : pathname, { scroll: false });

  return (
    <>
      <AgentApprovals role={role} agentOn={agentOn || load === "ready"} />
      {show ? (
        <Tabs<Tab>
          items={[
            { key: "assistant", label: t("tabs.assistant"), icon: <IconSparkle /> },
            { key: "agent", label: t("tabs.agent"), icon: <IconMic /> },
          ]}
          value={tab}
          onChange={pick}
          label={t("tabs.label")}
          aiId="agent"
          className="agh-tabs"
        />
      ) : null}
      <div hidden={tab !== "assistant"}>
        <AiAssistant />
        {/* Workflows, saved commands, scoped authority, document packages:
            hides itself while the agent pilot is off. */}
        <AgentControls />
      </div>
      {show && (seenAgent || tab === "agent") ? (
        <div hidden={tab !== "agent"}>
          <AgentHub
            role={role}
            analytics={analytics}
            analyticsFailed={load === "failed"}
            onRetry={() => {
              setLoad("loading");
              setAttempt((n) => n + 1);
            }}
          />
        </div>
      ) : null}
    </>
  );
}
