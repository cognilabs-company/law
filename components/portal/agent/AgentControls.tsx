"use client";

import { useCallback, useState } from "react";
import WorkflowsPanel from "./WorkflowsPanel";
import AuthorityPanel from "./AuthorityPanel";
import PackagesPanel from "./PackagesPanel";
import TemplatesPanel from "./TemplatesPanel";
import { OrdersProvider, arrowKeys, useAgentText, useSellerOrders } from "./shared";
import "@/components/portal/dash/seller1920.css";
import "./agentControls.css";

type Tab = "workflows" | "templates" | "authorities" | "packages";

// The advocate agent's controls under the AI workspace: workflows over
// several orders, saved commands (templates with bounded schedules), scoped
// authority grants and document packages, one tab at a time. Each part hides
// itself when the backend answers 404/403 (agent pilot off for this lawyer);
// with all of them off nothing is shown, and nothing flashes before the
// first answer either.
export default function AgentControls() {
  const { t } = useAgentText();
  const orders = useSellerOrders();
  const [tab, setTab] = useState<Tab>("workflows");
  const [wfOn, setWfOn] = useState<boolean | null>(null);
  const [auOn, setAuOn] = useState<boolean | null>(null);
  const [tpOn, setTpOn] = useState<boolean | null>(null);
  // Bumped when a saved command starts a workflow: the list re-reads at once.
  const [started, setStarted] = useState(0);
  const onStarted = useCallback(() => setStarted((n) => n + 1), []);

  if (wfOn === false && auOn === false) return null;
  const off: Partial<Record<Tab, boolean>> = { workflows: wfOn === false, templates: tpOn === false || wfOn === false, authorities: auOn === false };
  const tabs: Tab[] = (["workflows", "templates", "authorities", "packages"] as const).filter((x) => !off[x]);
  const active = tabs.includes(tab) ? tab : tabs[0];

  return (
    <OrdersProvider value={orders}>
      <div className="agc" aria-label={t("title")} role="region" hidden={!wfOn && !auOn}>
        <div className="agc-tabs" role="tablist" aria-label={t("title")} data-n={tabs.length} style={{ "--agc-n": tabs.length } as React.CSSProperties} onKeyDown={arrowKeys}>
          {tabs.map((x) => (
            <button key={x} type="button" role="tab" id={`agc-tab-${x}`} aria-selected={active === x} aria-controls={`agc-panel-${x}`} tabIndex={active === x ? 0 : -1} onClick={() => setTab(x)}>
              {t(`tabs.${x}`)}
            </button>
          ))}
        </div>
        {/* Panels stay mounted so their probes and polling decide visibility
            and a half-filled form survives a look at another tab. */}
        <div role="tabpanel" id="agc-panel-workflows" aria-labelledby="agc-tab-workflows" hidden={active !== "workflows"}>
          <WorkflowsPanel onAvailability={setWfOn} refreshKey={started} />
        </div>
        <div role="tabpanel" id="agc-panel-templates" aria-labelledby="agc-tab-templates" hidden={active !== "templates"}>
          {wfOn === false ? null : <TemplatesPanel onAvailability={setTpOn} onStarted={onStarted} onShowWorkflows={() => setTab("workflows")} />}
        </div>
        <div role="tabpanel" id="agc-panel-authorities" aria-labelledby="agc-tab-authorities" hidden={active !== "authorities"}>
          <AuthorityPanel onAvailability={setAuOn} />
        </div>
        <div role="tabpanel" id="agc-panel-packages" aria-labelledby="agc-tab-packages" hidden={active !== "packages"}>
          <PackagesPanel />
        </div>
      </div>
    </OrdersProvider>
  );
}
