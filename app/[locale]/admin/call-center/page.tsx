"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useAuth, isCallCenterUser, sessionRoles } from "@/lib/auth";
import CallCenterQueue from "@/components/admin/CallCenterQueue";
import UrgentAdvocateQueue from "@/components/admin/UrgentAdvocateQueue";
import QualityComplaints from "@/components/admin/QualityComplaints";
import CancellationQueue from "@/components/admin/callcenter/cancellations/CancellationQueue";
import EscalationQueue from "@/components/admin/callcenter/EscalationQueue";
import MarketplaceComplaints from "@/components/admin/callcenter/MarketplaceComplaints";
import WarrantyQueue from "@/components/admin/callcenter/WarrantyQueue";
import { ExperienceQueue } from "@/components/admin/callcenter/ExperienceReview";
import PayoutQueue from "@/components/admin/callcenter/PayoutQueue";
import CcFocus from "@/components/admin/callcenter/CcFocus";
import CcOversight from "@/components/admin/callcenter/CcOversight";
import { AchievementQueue } from "@/components/admin/callcenter/AchievementReview";
import { AdvocateLicenseQueue } from "@/components/admin/callcenter/AdvocateLicenseReview";
import CrmBoardEmbed from "@/components/crm/CrmBoardEmbed";
import CcClientSearch from "@/components/admin/CcClientSearch";
import CcCallLog from "@/components/admin/CcCallLog";
import CallCenterConsole, { CcTabPanel, REVIEW_PERMISSION, useCcConsole } from "@/components/admin/CallCenterConsole";
import MarketWatcher from "@/components/marketplace/MarketWatcher";
import { lazyView } from "@/components/ccx/lazyView";
import { useRoleNav } from "@/components/RoleNavHost";
import { can } from "@/lib/permissions";
import { isDutyDesk } from "@/lib/ccx/duty";

const NOW = lazyView(() => import("@/components/ccx/now/CcxNow"));
const QUEUES = lazyView(() => import("@/components/ccx/queues/CcxQueues"));
const URGENT = lazyView<{ duty?: boolean }>(() => import("@/components/ccx/urgent/CcxUrgent"));
const SOS = lazyView(() => import("@/components/workspace/SosDesk"));
const CLIENTS = lazyView(() => import("@/components/ccx/clients/CcxClients"));
const CRM = lazyView(() => import("@/components/ccx/crm/CcxCrm"));
const SUPPORT = lazyView(() => import("@/components/ccx/support/CcxSupport"));
const FAMILY = lazyView(() => import("@/components/crm/FamilyReviews"));
const MEETINGS = lazyView(() => import("@/components/ccx/meetings/CcxMeetings"));
const TASKS = lazyView(() => import("@/components/ccx/tasks/CcxTasks"));
const ANALYTICS = lazyView(() => import("@/components/ccx/analytics/CcxAnalytics"));
const PROFILE = lazyView(() => import("@/components/ccx/profile/CcxProfile"));

const CcxNow = NOW.View;
const CcxQueues = QUEUES.View;
const CcxUrgent = URGENT.View;
const CcxSos = SOS.View;
const CcxClients = CLIENTS.View;
const CcxCrm = CRM.View;
const CcxSupport = SUPPORT.View;
const CcxFamily = FAMILY.View;
const CcxMeetings = MEETINGS.View;
const CcxTasks = TASKS.View;
const CcxAnalytics = ANALYTICS.View;
const CcxProfile = PROFILE.View;

const PRELOAD = [NOW, QUEUES, URGENT, SOS, CLIENTS, CRM, SUPPORT, MEETINGS, TASKS, ANALYTICS, PROFILE];

function usePreloadViews(on: boolean) {
  useEffect(() => {
    if (!on) return;
    const run = () => {
      for (const v of PRELOAD) v.preload().catch(() => undefined);
    };
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(run, { timeout: 4000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(run, 2500);
    return () => window.clearTimeout(id);
  }, [on]);
}

// Call-center console (T4-01/T4-02): queue (call-center staff), lead board,
// client lookup with the 360 card, and the call log. The backend limits the
// queue, call log and call logging to call-center staff; client lookup to
// call-center staff or users.manage — other roles see the lookup and get a
// clear "no access" answer instead of a hidden panel.
function AdminCallCenterConsole() {
  const { session } = useAuth();
  const cc = isCallCenterUser(session);
  const [logged, setLogged] = useState({ key: 0, phone: "" });
  const onLogged = (phone = "") => setLogged((s) => ({ key: s.key + 1, phone }));
  // Verification queues follow the review permission, not the role (2026-10-29 §1).
  const canReview = can(session, REVIEW_PERMISSION);
  // The embedded CRM board is the CRM's own (GET /crm/kanban, crm.leads.view);
  // client lookup is call-center staff or users.manage. Without either the
  // panel stays empty and its tab goes away.
  const canCrm = can(session, "crm.leads.view");
  const canLookup = cc || can(session, "users.manage");
  const con = useCcConsole(cc, canReview, { leads: canCrm, clients: canLookup });

  return (
    <>
    {/* Owner's PDF 2026-11-27 (S17): the superadmin watches the duty
        service — queue totals and the longest waits — above the console. */}
    {cc ? null : <CcOversight />}
    <CallCenterConsole con={con}>
      {/* Live cards for new cancellation requests, discussions and
          escalations (contract 2026-10-26 §14). */}
      {cc ? <MarketWatcher role="client" staff /> : null}
      {/* TSK-635882: every marketplace queue at a glance (operators only). */}
      <CcTabPanel con={con} tab="cockpit">
        {cc ? <CcFocus onGo={con.select} onCount={con.count.cockpit} tabs={con.tabs} /> : null}
      </CcTabPanel>
      <CcTabPanel con={con} tab="queue">
        {cc ? <CallCenterQueue onCount={con.count.queue} /> : null}
      </CcTabPanel>
      {/* Tezkor Advokat pool: its own board above the lead board, since its
          rows are claimed and scheduled rather than moved through stages. */}
      <CcTabPanel con={con} tab="urgent">
        {cc ? <UrgentAdvocateQueue onCount={con.count.urgent} /> : null}
      </CcTabPanel>
      {/* Declined or expired assignments (TSK-131840). */}
      <CcTabPanel con={con} tab="escalations">
        {cc ? <EscalationQueue onCount={con.count.escalations} /> : null}
      </CcTabPanel>
      {/* Quality complaints: their own queue, as §9 asks, because a complaint
          is not a lead and does not move through the board's stages — an
          operator rules on it once and it is done. Call-centre only: the
          endpoint answers 403 to everyone else. */}
      <CcTabPanel con={con} tab="complaints">
        {cc ? <QualityComplaints onCount={con.count.complaints} /> : null}
      </CcTabPanel>
      {/* Marketplace complaints hold the seller's payout until ruled on;
          warranty claims are the Tezkor Himoya guarantee. */}
      <CcTabPanel con={con} tab="mpComplaints">
        {cc ? <MarketplaceComplaints onCount={con.count.mpComplaints} /> : null}
      </CcTabPanel>
      <CcTabPanel con={con} tab="warranty">
        {cc ? <WarrantyQueue onCount={con.count.warranty} /> : null}
      </CcTabPanel>
      <CcTabPanel con={con} tab="cancellations">
        {cc ? <CancellationQueue onCount={con.count.cancellations} /> : null}
      </CcTabPanel>
      <CcTabPanel con={con} tab="experience">
        {canReview ? <ExperienceQueue onCount={con.count.experience} /> : null}
      </CcTabPanel>
      {/* TSK-906326: seller payout stages and recoveries, paid by hand
          until an automatic payout provider exists. */}
      <CcTabPanel con={con} tab="achievements">
        {canReview ? <AchievementQueue onCount={con.count.achievements} /> : null}
      </CcTabPanel>
      {/* 2026-10-29 §4.3: advocate-status certificates and suspensions. */}
      <CcTabPanel con={con} tab="licenses">
        {canReview ? <AdvocateLicenseQueue onCount={con.count.licenses} /> : null}
      </CcTabPanel>
      <CcTabPanel con={con} tab="payouts">
        {cc ? <PayoutQueue onCount={con.count.payouts} /> : null}
      </CcTabPanel>
      <CcTabPanel con={con} tab="leads">
        {canCrm ? <CrmBoardEmbed /> : null}
      </CcTabPanel>
      <CcTabPanel con={con} tab="clients">
        {canLookup ? (
          <div className="pgrid2">
            <CcClientSearch canLog={cc} onLogged={onLogged} request={con.search} />
            {cc ? <CcCallLog reloadKey={logged.key} loggedPhone={logged.phone} /> : null}
          </div>
        ) : null}
      </CcTabPanel>
    </CallCenterConsole>
    </>
  );
}

function AdminCallCenterPage() {
  const { session } = useAuth();
  const params = useSearchParams();
  const roles = sessionRoles(session);
  const operator = isCallCenterUser(session) && !roles.includes("superadmin") && !roles.includes("admin");
  const roleNav = useRoleNav();
  usePreloadViews(operator);
  if (!operator) return <AdminCallCenterConsole />;
  // The duty lawyer (call_center_lawyer, profile navbatchi_yurist) works the
  // urgent queue here (LEXGO_CALLCENTER_URGENT_WORK_ACCESS_2026_11_03): CRM,
  // operator chats, client lookup and the general queues stay closed, so its
  // workspace opens on urgent work and any other view falls back to it.
  const duty = isDutyDesk(roles, roleNav.state.policy?.roleProfile);
  if (duty) return <DutyView view={params.get("view") ?? ""} />;
  const tab = params.get("tab") ?? "";
  if (tab === "urgent") return <CcxUrgent />;
  if (tab === "clients") return <CcxClients />;
  if (tab === "leads") return <CcxCrm />;
  if (tab && tab !== "queue" && tab !== "cockpit") return <CcxQueues />;
  switch (params.get("view")) {
    case "queues":
      return <CcxQueues />;
    case "urgent":
      return <CcxUrgent />;
    case "sos":
      return <CcxSos />;
    case "clients":
      return <CcxClients />;
    case "crm":
      return <CcxCrm />;
    case "support":
      return <CcxSupport />;
    case "family":
      return <CcxFamily />;
    case "meetings":
      return <CcxMeetings />;
    case "tasks":
      return <CcxTasks />;
    case "analytics":
      return <CcxAnalytics />;
    case "profile":
      return <CcxProfile />;
    default:
      return <CcxNow />;
  }
}

function DutyView({ view }: { view: string }) {
  switch (view) {
    case "family":
      return <CcxFamily />;
    case "meetings":
      return <CcxMeetings />;
    case "tasks":
      return <CcxTasks />;
    case "analytics":
      return <CcxAnalytics />;
    case "profile":
      return <CcxProfile />;
    default:
      return <CcxUrgent duty />;
  }
}

export default function AdminCallCenter() {
  return (
    <Suspense fallback={null}>
      <AdminCallCenterPage />
    </Suspense>
  );
}
