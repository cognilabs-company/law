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
import { getAgentAnalytics, type AgentAnalytics } from "@/lib/services/lawyerAgent";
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
  const [seenAgent, setSeenAgent] = useState(false);

  useEffect(() => {
    if (!me) return;
    const ac = new AbortController();
    getAgentAnalytics(ac.signal).then(setAnalytics, (e) => {
      if (!isAborted(e)) logApiError("agent analytics", e);
    });
    return () => ac.abort();
  }, [me]);

  const tab: Tab = sp.get("tab") === "agent" && analytics ? "agent" : "assistant";
  // The voice card stays mounted after the first visit, so a conversation
  // goes on while the lawyer looks at the case assistant.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { if (tab === "agent") setSeenAgent(true); }, [tab]);

  // An agent call answered on this page while the other tab is open.
  useEffect(() => {
    if (!analytics) return;
    return watchAgentCalls(() => {
      router.replace(`${pathname}?tab=agent`, { scroll: false });
    });
  }, [analytics, pathname, router]);

  const pick = (k: Tab) => router.replace(k === "agent" ? `${pathname}?tab=agent` : pathname, { scroll: false });

  return (
    <>
      <AgentApprovals role={role} />
      {analytics ? (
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
      </div>
      {analytics && (seenAgent || tab === "agent") ? (
        <div hidden={tab !== "agent"}>
          <AgentHub role={role} analytics={analytics} />
        </div>
      ) : null}
    </>
  );
}
