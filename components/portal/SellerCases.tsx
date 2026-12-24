"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Link, usePathname, useRouter } from "@/i18n/navigation";
import { matchesSearch } from "@/lib/searchText";
import { useLocale, useTranslations } from "next-intl";
import { getMyCases, getLawyerClients, type BackendCase } from "@/lib/services/backend";
import { useResource } from "@/lib/useResource";
import { Skeleton, EmptyState, ErrorState } from "@/components/portal/DataState";
import CaseManageModal from "@/components/portal/CaseManageModal";
import { IconChevronRight, IconClose, IconFileText, IconUser } from "@/components/icons";
import { statusLabel } from "@/lib/labels";
import { shortDateTime } from "@/lib/date";
import { aiId, aiSeg } from "@/lib/ai/ids";
import { useAiReveal } from "@/lib/guide/targets";
import { dropAgentQuery, useAgentQuery } from "@/lib/agent/useAgentQuery";
import { useAgentFilters, useAgentSelection } from "@/lib/agent/selection";

const ITEM_AI = "advocate.cases.item";
const TONE: Record<string, string> = { active: "go", in_progress: "go", new: "go", paused: "warn", won: "ok", completed: "ok", lost: "bad" };

// Seller-side cases (lawyer / advocate). Shows the client's name as the
// primary label — never a raw case id/number. ?q= (the cabinet header's
// search) narrows the list; an agent link may add ?client= (a chip) and
// ?case= (opens that case).
export default function SellerCases({ ns }: { ns: string }) {
  return (
    <Suspense>
      <CasesList ns={ns} />
    </Suspense>
  );
}

function CasesList({ ns }: { ns: string }) {
  const q = (useSearchParams().get("q") ?? "").trim().slice(0, 200);
  const tx = useTranslations("lxShell.search");
  const path = usePathname();
  const t = useTranslations(ns);
  const tcm = useTranslations("portal.common");
  const locale = useLocale();
  const [reloadKey, setReloadKey] = useState(0);
  const cases = useResource<BackendCase>(getMyCases, [reloadKey]);
  const clients = useResource(getLawyerClients, []);
  const [target, setTarget] = useState<(BackendCase & { clientName?: string }) | null>(null);
  const router = useRouter();
  const ta = useTranslations("agent");
  const [agentClient, setAgentClient] = useState("");
  const [pendingCase, setPendingCase] = useState("");
  useAgentQuery(["case", "client"], (sp) => {
    if (sp.has("client")) setAgentClient((sp.get("client") ?? "").trim());
    const c = (sp.get("case") ?? "").trim();
    if (c) setPendingCase(c);
  });

  const nameById = useMemo(() => {
    const m = new Map<string, string>();
    clients.data.forEach((c) => c.id && m.set(c.id, c.name));
    return m;
  }, [clients.data]);

  const clientName = (c: BackendCase) => (c.clientUserId ? nameById.get(c.clientUserId) : "") || "";
  const byClient = agentClient ? cases.data.filter((c) => c.clientUserId === agentClient) : cases.data;
  const shown = q ? byClient.filter((c) => matchesSearch([clientName(c), c.title, c.caseType, c.caseNumber, c.nextAction].filter(Boolean).join(" "), q)) : byClient;
  const clearClient = () => {
    setAgentClient("");
    dropAgentQuery(["client"]);
  };
  const closeCase = () => {
    setTarget(null);
    dropAgentQuery(["case"]);
  };
  // ?case= opens that case once the list is here.
  useEffect(() => {
    if (!pendingCase || cases.status === "loading") return;
    const c = cases.data.find((x) => x.id === pendingCase);
    const name = c?.clientUserId ? nameById.get(c.clientUserId) || "" : "";
    /* eslint-disable react-hooks/set-state-in-effect -- applied once per agent link */
    setPendingCase("");
    if (!c) return;
    setTarget({ ...c, clientName: name });
    setAgentClient((cur) => (cur && cur !== c.clientUserId ? "" : cur));
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [pendingCase, cases.status, cases.data, nameById]);
  // The agent wants a case the client filter or the search hides.
  useAiReveal(/^advocate\.cases\.item\./, (id) => {
    const s = id.split(".")[3] ?? "";
    const c = cases.data.find((x) => aiSeg(x.id) === s);
    if (!c || shown.includes(c)) return;
    if (agentClient && c.clientUserId !== agentClient) clearClient();
    if (q) {
      const sp = new URLSearchParams(window.location.search);
      sp.delete("q");
      const rest = sp.toString();
      router.replace(rest ? `${path}?${rest}` : path, { scroll: false });
    }
  });
  useAgentSelection("case", target?.id);
  useAgentFilters({ q, client: agentClient });
  const clientLabel = agentClient && nameById.get(agentClient) ? ta("filter.client", { name: nameById.get(agentClient) ?? "" }) : ta("filter.clientAny");
  const emptyTitle = t.has("empty") ? t("empty") : t("emptyTitle");

  return (
    <div className="pp" data-ai-target={cases.data.length ? undefined : "cases:list"}>
      {agentClient ? (
        <div className="agt-chips" role="group" aria-label={ta("filter.label")} data-ai-id="advocate.cases.agent-filters">
          <span className="agt-chip">
            <IconUser aria-hidden="true" />
            <span>{clientLabel}</span>
            <button type="button" onClick={clearClient} aria-label={`${ta("filter.clear")}: ${clientLabel}`} title={ta("filter.clear")}>
              <IconClose aria-hidden="true" />
            </button>
          </span>
        </div>
      ) : null}
      {q ? (
        <p className="pp-note">
          {tx("findSeller", { q })} · <Link href={path}>{tx("clear")}</Link>
        </p>
      ) : null}
      {cases.status === "loading" ? (
        <Skeleton rows={3} />
      ) : cases.status === "error" ? (
        <ErrorState error={cases.error} onRetry={() => cases.refresh()} />
      ) : !shown.length && cases.data.length && agentClient ? (
        <EmptyState icon={<IconUser />} title={ta("filter.none")} text={ta("filter.noneText")} action={{ label: ta("filter.clear"), onClick: clearClient }} />
      ) : !shown.length ? (
        <EmptyState icon={<IconFileText />} title={emptyTitle} text={t("emptyText")} />
      ) : (
        <div className="pl" data-ai-target="cases:list" data-ai-label={t("title")}>
          {shown.map((c) => {
            const name = clientName(c);
            const primary = name || c.caseType || c.title || t("title");
            const meta = [name ? c.caseType : "", statusLabel(tcm, c.stage), c.nextAction].filter(Boolean).join(" · ");
            return (
              <button className="pl-row pl-row--case" key={c.id} type="button" onClick={() => setTarget({ ...c, clientName: name })} data-ai-id={c.id ? aiId(ITEM_AI, c.id) : undefined}>
                <span className="pl-m">
                  <b className="pl-t">{primary}</b>
                  {meta ? <span className="pl-s">{meta}</span> : null}
                </span>
                <span className="pl-end">
                  <span className="pl-st" data-tone={TONE[c.status] ?? undefined}>{statusLabel(tcm, c.status)}</span>
                  <span className="pl-date">{c.deadlineAt ? shortDateTime(c.deadlineAt, locale) : ""}</span>
                  <IconChevronRight className="pl-go" aria-hidden="true" />
                </span>
              </button>
            );
          })}
        </div>
      )}

      <CaseManageModal target={target} onClose={closeCase} onSaved={() => setReloadKey((k) => k + 1)} />
    </div>
  );
}
