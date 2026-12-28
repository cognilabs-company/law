"use client";

import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentType, type CSSProperties, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Link, useAddress, usePathname, useRouter } from "@/i18n/navigation";
import { useAuth, hasAdminAccess, sessionRoles, canMakeCalls, isCallCenterUser, type AdminPermission } from "@/lib/auth";
import { rememberHere } from "@/lib/returnTo";
import { initials } from "@/lib/lawyers";
import { useDemoTools } from "@/lib/demoTools";
import LanguageSwitcher from "../LanguageSwitcher";
import ThemeToggle from "../ThemeToggle";
import FeedbackButton from "@/components/internal/feedback/FeedbackButton";
import PhoneDock from "@/components/crm/PhoneDock";
import { isRopAccount } from "@/components/crm/rop/ropNav";
import { useAiReveal } from "@/lib/guide/targets";
import { fuzzyContains } from "@/lib/searchMatch";
import { hasStudioAccess, useStudioRegistry } from "@/lib/services/studio";
import { hasInternalAccess } from "@/lib/services/internalHrm";
import dynamic from "next/dynamic";
import {
  NavOverview,
  NavReports,
  NavCeo,
  NavLiveOffice,
  NavPipeline,
  NavCallCenter,
  NavMeetings,
  NavCallAnalytics,
  NavRetention,
  NavB2b,
  NavMarketplace,
  NavServices,
  NavPlans,
  NavSos,
  NavTemplates,
  NavAds,
  NavStudio,
  NavRegisterRequests,
  NavReviews,
  NavPayouts,
  NavApprovals,
  NavSupport,
  NavLegalAid,
  NavNotifications,
  NavInternal,
  NavIntegrations,
  NavTestOtps,
  NavMobileTesting,
  NavRoles,
  NavAudit,
  NavLegal,
  NavPolicies,
  NavAiReglaments,
  NavChevron,
} from "./navIcons";
import { IconLogo, IconLogoText, IconGrid, IconLogout, IconMenu, IconClose, IconSearch } from "../icons";
import { startCcShift } from "@/lib/callcenter/ccOperator";
import { useCcOpen } from "@/lib/callcenter/useCcOpen";
import { CCX_HOME, CCX_NAV_HREF, CCX_PROFILE_HREF, ccxRouteFor } from "@/lib/ccx/routes";
import { policyLanding, useRoleNav } from "@/components/RoleNavHost";
import { AdminPages } from "@/lib/adminPages";
import SpaceSwitcher from "@/components/workspace/SpaceSwitcher";
import { useRaSupervisor } from "@/lib/remoteAssist/useRaSupervisor";
import { useFamilyReviewer } from "@/lib/useFamilyReviewer";
import { isDutyDesk } from "@/lib/ccx/duty";
import { navPath } from "@/lib/roleNav";
import CcxViewLoading from "../ccx/ViewLoading";
import { APP, APPS, DEPARTMENTS, departmentOf, isHere, REPORTS_AT, toAddress, type Department } from "@/lib/spaces";
import { ANY_REPORT, REPORT_PERMS } from "@/lib/permissions";
import AppDoor from "@/components/AppDoor";

const AiSystemAssistant = dynamic(() => import("../portal/AiSystemAssistant"), { ssr: false });
const RopShell = dynamic(() => import("../crm/rop/RopShell"), { ssr: false, loading: () => <div className="portal portal--redirect" aria-busy="true"><span className="rf__spinner" /></div> });
const CcxShell = dynamic(() => import("../ccx/CcxShell"), { ssr: false, loading: () => <div className="portal portal--redirect" aria-busy="true"><span className="rf__spinner" /></div> });

type SvgC = ComponentType<{ className?: string }>;
// b2b.manage is checked for the nav item only; it doesn't grant admin access on its own.
// perm: one code, or a list where any one code is enough. Codes outside
// ADMIN_PERMISSIONS (b2b.manage, meetings.manage) only gate the item; they
// don't grant admin access on their own.
type NavPerm = AdminPermission | "b2b.manage" | "meetings.manage" | "orders.manage" | "tasks.view" | "remote_assist.supervise" | "remote_assist.view_audit" | "crm.customers.view" | "marketplace.experience.review" | "sales_scripts.manage" | "internal_hr.manage" | "internal_hrm.manage" | "documents.manage";
type NavItem = { href: string; key: string; Icon: SvgC; perm?: NavPerm | NavPerm[]; hidden?: boolean };
// CRM modules grouped per the platform plan. `perm` = the backend permission a
// page needs; items without a perm (overview, ceo, bootstrap…) are full-admin
// only. Superadmin/admin see everything.
const NAV_GROUPS: { group: string; items: NavItem[] }[] = [
  {
    group: "command",
    items: [
      { href: "/admin", key: "overview", Icon: NavOverview },
      { href: "/admin/profile", key: "profile", Icon: NavOverview, hidden: true },
      { href: "/admin/ceo", key: "ceo", Icon: NavCeo },
      // Figures of every department for two periods, with Excel (contract
      // 2026-12-21 §10): the page lists the departments the server allows.
      // crm.analytics.self: operators and sales see their own CRM figures.
      { href: "/admin/reports", key: "reports", Icon: NavReports, perm: ANY_REPORT as NavPerm[] },
      { href: "/admin/live-office", key: "liveOffice", Icon: NavLiveOffice, perm: "users.manage" },
      // Owner's PDF 2026-11-27 (S23): team tasks leave the menu (URL kept).
      { href: "/admin/team-tasks", key: "teamTasks", Icon: NavApprovals, perm: "tasks.view", hidden: true },
    ],
  },
  {
    // Owner's PDF 2026-11-27 (S5, S18, S19): the CRM is its own section, like
    // the HRM — everything from "Mijozlar va sotuv" plus the operator chats.
    group: "crm",
    items: [
      // The CRM (contract 2026-10-26, /crm/*): customers and leads apart,
      // the operator queue and the AI copilot. Each page then follows
      // GET /crm/meta and every lead's allowed_actions.
      { href: "/admin/crm", key: "crm", Icon: NavPipeline, perm: ["crm.leads.view", "crm.customers.view"] },
      // Versioned sales scripts (2026-11-13 §8): ROP and superadmin.
      { href: "/admin/crm/scripts", key: "salesScripts", Icon: NavTemplates, perm: "sales_scripts.manage" },
      // Hidden for now: the same board as the CRM kanban since 2026-10-28;
      // /admin/pipeline redirects there.
      // { href: "/admin/pipeline", key: "pipeline", Icon: NavPipeline, perm: "leads.manage" },
      { href: "/admin/call-center", key: "callCenter", Icon: NavCallCenter, perm: ["leads.manage", "callcenter.access"] },
      // The experience record opened from its notification
      // (/admin/call-center/experience/{id}); the console item above
      // matches only itself, so this one lets reviewers in by URL.
      // Calls for help, taken by an operator and passed to an advocate
      // (contract 2026-12-21 §4 A). The operators' console opens ?view=sos.
      { href: "/admin/call-center/sos", key: "sosDesk", Icon: NavSos, perm: "callcenter.access" },
      { href: "/admin/call-center/experience", key: "callCenter", Icon: NavCallCenter, perm: ["marketplace.experience.review"], hidden: true },
      // Platform-wide meeting history (GET /admin/calls — who created it,
      // participants, duration) is a tab inside this same page now, not a
      // separate nav entry — MeetingLauncher shows it to superadmin/
      // leads.manage on top of the personal "my meetings" launcher.
      { href: "/admin/meetings", key: "meetings", Icon: NavMeetings, perm: ["leads.manage", "callcenter.access"] },
      { href: "/admin/call-analytics", key: "callAnalytics", Icon: NavCallAnalytics, perm: "leads.manage" },
      // The backend answers retention_removed: the page stays reachable by
      // URL and keeps its permission, but has no menu entry.
      { href: "/admin/retention", key: "retention", Icon: NavRetention, perm: "leads.manage", hidden: true },
      { href: "/admin/b2b", key: "b2b", Icon: NavB2b, perm: "b2b.manage" },
      // The support queue backend checks callcenter.access specifically.
      // leads.manage alone must not expose a link that will return 403.
      { href: "/admin/call-center/support", key: "supportTickets", Icon: NavSupport, perm: "callcenter.access" },
      // Family documents (guide 2026-12-26): one assigned person checks them,
      // so the menu lists the page only for the account the queue answers.
      { href: "/admin/call-center/family", key: "familyReviews", Icon: NavRegisterRequests, perm: "callcenter.access" },
    ],
  },
  {
    group: "catalog",
    items: [
      { href: "/admin/marketplace", key: "marketplace", Icon: NavMarketplace, perm: "orders.manage" },
      { href: "/admin/services", key: "services", Icon: NavServices, perm: "services.manage" },
      // Tariffs: the feature registry and versioned plans (answers
      // 2026-10-31 §2.1); /admin/plans redirects here. K17 in Studio keeps
      // the client-facing benefit lines.
      { href: "/admin/tariffs", key: "plans", Icon: NavPlans, perm: "subscriptions.manage" },
      { href: "/admin/templates", key: "templates", Icon: NavTemplates, perm: "templates.manage" },
      // SOS prices and timings (contract 2026-12-21 §6).
      { href: "/admin/sos-settings", key: "sosSettings", Icon: NavSos, perm: "workspace.sos_prices" },
      // The family reviewer, the help line and the AI on the phone (guide
      // 2026-12-26). No perm: the backend lets only administrators in.
      { href: "/admin/service-access", key: "serviceAccess", Icon: NavPolicies },
      // S14: one "documents" entry; the settings are a tab of the templates page.
      { href: "/admin/document-settings", key: "documentSettings", Icon: NavTemplates, perm: "templates.manage", hidden: true },
      { href: "/admin/document-templates", key: "templateEditor", Icon: NavTemplates, perm: "templates.manage", hidden: true },
      // How the AI talks to clients (contract 2026-12-21 §8): read by
      // marketing, its rules approved by a developer.
      { href: "/admin/marketing-inbox", key: "marketingInbox", Icon: NavSupport, perm: ["workspace.marketing", "workspace.developer"] },
      { href: "/admin/ads", key: "ads", Icon: NavAds, perm: "ads.manage" },
      // Discounts on ads and plans (Studio MP09), listed with a way in.
      { href: "/admin/promotions", key: "promotions", Icon: NavAds, perm: ["ads.manage", "subscriptions.manage"] },
      { href: "/admin/studio", key: "studio", Icon: NavStudio },
    ],
  },
  {
    group: "sellersFinance",
    items: [
      // 2026-09-19 backend: GET /admin/seller-requests unifies register
      // requests and advocate/lawyer approval into one page (role tabs +
      // date filter + stats) — no separate "verifications" nav entry.
      { href: "/admin/register-requests", key: "registerRequests", Icon: NavRegisterRequests, perm: "users.manage" },
      // 2026-12-21 web guide §3: each chosen practice area is approved or
      // rejected here — ordinary orders and SOS follow approved areas only.
      { href: "/admin/practice-reviews", key: "practiceReviews", Icon: NavRegisterRequests, perm: "lawyers.verify" },
      // Clients' document requests with no practice area yet (§6).
      { href: "/admin/document-routing", key: "documentRouting", Icon: NavTemplates, perm: "documents.manage" },
      { href: "/admin/reviews", key: "reviews", Icon: NavReviews, perm: "lawyers.verify" },
      // TSK-664399: Click / Payme readiness and provider reconciliation.
      { href: "/admin/payments", key: "payments", Icon: NavPayouts, perm: "payments.manage" },
      { href: "/admin/payouts", key: "payouts", Icon: NavPayouts, perm: "payments.manage" },
      { href: "/admin/approvals", key: "approvals", Icon: NavApprovals, perm: "approvals.manage" },
      // Operating expenses apart from payroll (contract 2026-12-21 §9).
      { href: "/admin/expenses", key: "expenses", Icon: NavPayouts, perm: ["workspace.expenses", "workspace.approve", "executive.analytics.view"] },
    ],
  },
  {
    group: "support",
    items: [
      // Owner's PDF 2026-11-27 (S10): one overview of every help queue —
      // waiting and late counts, a way into each page.
      { href: "/admin/help", key: "helpOverview", Icon: NavOverview, perm: ["callcenter.access", "remote_assist.supervise", "remote_assist.view_audit", "legal_aid.manage", "notifications.manage"] },
      // Supervisors (admin/manager) monitor and emergency-revoke sessions.
      { href: "/admin/remote-assistance", key: "remoteAssist", Icon: NavCallAnalytics, perm: ["remote_assist.supervise", "remote_assist.view_audit"] },
      { href: "/admin/legal-aid", key: "legalAid", Icon: NavLegalAid, perm: "legal_aid.manage" },
      { href: "/admin/notifications", key: "notifications", Icon: NavNotifications, perm: "notifications.manage" },
    ],
  },
  {
    group: "system",
    items: [
      // S11: integrations are a tab of Monitoring now.
      { href: "/admin/integrations", key: "integrations", Icon: NavIntegrations, hidden: true },
      { href: "/admin/monitoring", key: "monitoring", Icon: NavCallAnalytics, perm: "users.manage" },
      // S4: developer tools leave the superadmin menu (URLs kept).
      { href: "/admin/test-otps", key: "testOtps", Icon: NavTestOtps, hidden: true },
      // Superadmin only (403 superadmin_required for anyone else); see canSee.
      // S20: OTP delivery is a tab of the audit journal now.
      { href: "/admin/otp-delivery", key: "otpDelivery", Icon: NavTestOtps, hidden: true },
      // Primary superadmin only (/auth/me is_primary_superadmin); see canSee.
      { href: "/admin/mobile-testing", key: "mobileTesting", Icon: NavMobileTesting, hidden: true },
      { href: "/admin/roles", key: "roles", Icon: NavRoles, perm: "roles.manage" },
      { href: "/admin/audit-trail", key: "audit", Icon: NavAudit, perm: "users.manage" },
      { href: "/admin/legal", key: "legal", Icon: NavLegal, perm: "users.manage" },
      // The company's own texts (§12), apart from the public ones above.
      { href: "/admin/internal-documents", key: "internalDocs", Icon: NavLegal, perm: ["workspace.legal", "workspace.publish"] },
      { href: "/admin/policies", key: "policies", Icon: NavPolicies },
      // S16: the AI rules live with the platform rules; the page leaves the menu.
      { href: "/admin/ai-reglaments", key: "aiReglaments", Icon: NavAiReglaments, hidden: true },
      // Not in the visible nav on purpose: one-time first-superadmin setup
      // (bootstrap_key), not a page anyone uses day to day. Still reachable
      // by URL — isBootstrap/bootstrapOk below gate it independently of NAV,
      // which is exactly what lets it work before any admin session exists.
    ],
  },
];
// Reports of one's own CRM work are a page beside the work, not the page an
// operator or a sales account starts on.
const OWN_FIGURES = "crm.analytics.self";
const startsOn = (n: NavItem, perms: readonly string[]) =>
  !n.hidden && !(n.key === "reports" && perms.includes(OWN_FIGURES) && !(n.perm as string[]).some((p) => p !== OWN_FIGURES && perms.includes(p)));
const NAV: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);
const groupOfKey = (key: string) => NAV_GROUPS.find((g) => g.items.some((n) => n.key === key))?.group ?? "";

// ── Departments ─────────────────────────────────────────────────────────
// Each department is a workspace with its own address and menu (web guide
// §1, lib/spaces.ts): the CRM's pages are not among the administration's.
type MenuItem = Pick<NavItem, "href" | "key" | "Icon">;
type MenuSection = { id: string; label: string; items: MenuItem[]; fold: boolean };
const SPACE_ICONS: Record<Department, SvgC> = { admin: NavOverview, crm: NavPipeline, marketing: NavAds, hrm: NavInternal, legal: NavLegal, developer: NavIntegrations };

const OTHER_DEPARTMENTS: readonly string[] = ["marketing", "hrm", "legal", "developer"];

// Which nav groups the user opened or closed by hand ("sales:1,system:0"),
// kept per browser. A group without an entry is open only while it holds
// the current page.
const NAV_KEY = "lexgo_admin_nav";
const navListeners = new Set<() => void>();
function subscribeNav(cb: () => void) {
  navListeners.add(cb);
  window.addEventListener("storage", cb);
  return () => {
    navListeners.delete(cb);
    window.removeEventListener("storage", cb);
  };
}
function readNav(): string {
  try {
    return localStorage.getItem(NAV_KEY) ?? "";
  } catch {
    return "";
  }
}
function writeNav(state: Record<string, boolean>) {
  try {
    localStorage.setItem(NAV_KEY, Object.entries(state).map(([k, v]) => `${k}:${v ? 1 : 0}`).join(","));
  } catch {}
  navListeners.forEach((f) => f());
}
const parseNav = (v: string): Record<string, boolean> => Object.fromEntries(v.split(",").filter(Boolean).map((x) => { const [k, b] = x.split(":"); return [k, b === "1"]; }));
const MOBILE = "(max-width: 900px)";
const PHONE = "(max-width: 560px)";
const subscribeTo = (query: string) => (cb: () => void) => {
  const mq = window.matchMedia(query);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
};
const subscribeMobile = subscribeTo(MOBILE);
const subscribePhone = subscribeTo(PHONE);
// The overview (/admin) matches only itself; other items also cover their
// sub-pages. A prefix match on /admin would let any page through by URL.
const EXACT_NAV = new Set(["/admin/call-center"]);
const ROLE_HIDES: readonly { role: string; unless: readonly string[]; hrefs: readonly string[] }[] = [
  // The duty desk itself (/admin/call-center) is not here: urgent work is
  // open to call_center_lawyer (2026-11-03 contract) and GET /me/navigation
  // alone decides whether duty_services is hidden.
  { role: "call_center_lawyer", unless: ["superadmin", "admin", "manager"], hrefs: ["/admin/crm", "/admin/call-center/support", "/admin/remote-assistance"] },
  { role: "sales_operator", unless: ["superadmin", "admin", "manager", "sales_head"], hrefs: ["/admin/marketplace"] },
];
const hiddenForRoles = (href: string, roles: readonly string[]) =>
  ROLE_HIDES.some((r) => roles.includes(r.role) && !r.unless.some((u) => roles.includes(u)) && r.hrefs.includes(href));
const onItem = (pathname: string, n: NavItem) =>
  n.href === "/admin" || EXACT_NAV.has(n.href) ? pathname === n.href : pathname === n.href || pathname.startsWith(n.href + "/");
// Most senior role first; the badge shows the first one the account has.
const BADGE_ORDER = ["superadmin", "admin", "ceo_viewer", "manager", "finance", "quality_control", "moderator", "call_center_lawyer", "call_center", "sales_head", "sales_operator", "sales", "b2b_manager", "marketing", "content_manager"];

export default function AdminShell({ children }: { children: ReactNode }) {
  const t = useTranslations("admin");
  const { session, ready, logout, authNotice } = useAuth();
  const hadSession = useRef(false);
  const roleNav = useRoleNav();
  const pathname = usePathname();
  const address = useAddress();
  const tr = useTranslations("ws.reports");
  const router = useRouter();
  // The mobile sidebar is open only on the address it was opened on, so navigating closes it.
  const [openPath, setOpenPath] = useState<string | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [revealed, setRevealed] = useState("");
  useAiReveal(/^nav:/, (id) => {
    setRevealed(String(id).replace(/^nav:/, ""));
    if (window.matchMedia(MOBILE).matches) setOpenPath(address);
  });
  const open = openPath === address;
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const navRaw = useSyncExternalStore(subscribeNav, readNav, () => "");
  const navState = useMemo(() => parseNav(navRaw), [navRaw]);
  const mobile = useSyncExternalStore(subscribeMobile, () => window.matchMedia(MOBILE).matches, () => false);
  // A phone's bar keeps the page's name readable: theme and language live in its menu.
  const phone = useSyncExternalStore(subscribePhone, () => window.matchMedia(PHONE).matches, () => false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const [bodyEl, setBodyEl] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!bodyEl) return;
    const at = document.activeElement;
    if (at && at !== document.body && at !== document.documentElement && !at.closest(".psb")) return;
    bodyEl.focus({ preventScroll: true });
  }, [address, bodyEl]);
  const current = NAV.slice()
    .sort((a, b) => b.href.length - a.href.length)
    .find((n) => onItem(pathname, n));
  const currentGroup = current ? groupOfKey(current.key) : "";

  const isBootstrap = pathname === "/admin/bootstrap";
  const isStudioPath = pathname === "/admin/studio" || pathname.startsWith("/admin/studio/");

  // Superadmin sees everything. Admin sees the overview/bootstrap plus every
  // page it actually has the permission for (e.g. it lacks roles.manage, so no
  // Roles page). Other staff see only pages their permissions grant.
  // Assigned roles plus the primary role (a primary "admin" needs no role row).
  const roles = sessionRoles(session);
  const isSuper = roles.includes("superadmin");
  const isFullAdmin = isSuper || roles.includes("admin");
  const perms = session?.permissions ?? [];
  const studioReg = useStudioRegistry(Boolean(session) && !isFullAdmin);
  const studioUser = isFullAdmin || hasStudioAccess(studioReg.userRoles, roles);
  const studioPending = Boolean(session) && !studioUser && studioReg.avail === "checking";
  const adminAccess = hasAdminAccess(session);
  const allowed = adminAccess || isBootstrap || studioUser || (isStudioPath && studioPending);
  // Operators work in the same shell as everyone else: their status and
  // shift clock sit in the header, open work counts on their nav item.
  // Not a role whose menu drops the workspace: its pages would be moved into
  // a workspace the access check then leaves, /admin/meetings ↔
  // /admin/call-center?view=meetings for ever.
  const ccOperator = !isFullAdmin && isCallCenterUser(session) && !roleNav.hides(CCX_HOME) && !hiddenForRoles(CCX_HOME, roles);
  const ccOpen = useCcOpen(ccOperator, isDutyDesk(roles, roleNav.state.policy?.roleProfile));
  useEffect(() => {
    if (ccOperator) startCcShift();
  }, [ccOperator]);
  const ccLegacy = ccOperator ? ccxRouteFor(pathname, "") : null;
  // ROP: the CRM workspace and its own profile are the whole menu (§4); any
  // other admin address leads back into the workspace.
  const ropAccount = !ccOperator && isRopAccount(roles);
  const ropPath = pathname === "/admin/crm" || pathname.startsWith("/admin/crm/") || pathname === "/admin/reports" || pathname === "/admin/profile";
  // A second role of the same account keeps its own department (2026-12-28).
  const ropAway = OTHER_DEPARTMENTS.includes(departmentOf(address));
  useEffect(() => {
    if (ready && ropAccount && !ropPath && !ropAway && isHere("/admin/crm")) router.replace("/admin/crm");
  }, [ready, ropAccount, ropPath, ropAway, router]);
  useEffect(() => {
    if (!ccOperator) return;
    const next = ccxRouteFor(pathname, window.location.search);
    if (next) router.replace(next);
  }, [ccOperator, pathname, router]);
  // Test OTP is a staging tool: hidden where the backend's demo routes are off (T0-01).
  const demoTools = useDemoTools(isFullAdmin);
  // Meetings: anyone who may start calls (meetings.manage, or a call-center
  // role on a session stored before permissions were saved) — call-center
  // operators run video meetings from here.
  // Remote assistance: listed only when its page will open, i.e. the same
  // backend capabilities the page checks (GET /remote-assistance/meta).
  const raPerm = isSuper || ["remote_assist.supervise", "remote_assist.view_audit"].some((p) => perms.includes(p));
  const raOk = useRaSupervisor(Boolean(session) && raPerm && !hiddenForRoles("/admin/remote-assistance", roles));
  const familyReviewer = useFamilyReviewer(session?.id ?? "", isCallCenterUser(session) || perms.includes("callcenter.access"));
  const inMenu = (n: NavItem) => !n.hidden && (n.key !== "familyReviews" || familyReviewer.ok);
  const canSee = (n: NavItem) =>
    !hiddenForRoles(n.href, roles) &&
    (n.key === "profile"
      ? true
      // The duty desk's urgent work belongs to the call_center_lawyer role
      // itself, whatever permissions the session carries (2026-11-03).
      : n.href === CCX_HOME && roles.includes("call_center_lawyer")
        ? true
      : n.key === "supportTickets" || n.key === "familyReviews"
        ? isCallCenterUser(session)
      : n.key === "testOtps" && demoTools !== true
        ? false
      : n.key === "mobileTesting"
        ? session?.isPrimarySuperadmin === true
      : n.key === "otpDelivery"
        ? isSuper
      : n.key === "studio"
        ? studioUser
        : n.key === "remoteAssist"
        ? raPerm && raOk === true
      : n.key === "meetings" && canMakeCalls(session)
        ? true
        : n.perm
          ? isSuper || (Array.isArray(n.perm) ? n.perm : [n.perm]).some((p) => perms.includes(p))
          : isFullAdmin);
  // A page the role profile lost (GET /me/navigation) is neither in the menu
  // nor in the Ctrl+K search, whatever the permissions say.
  const visibleNav = NAV.filter((n) => canSee(n) && !roleNav.hides(n.href));
  // The same answer for links drawn inside a page (lib/adminPages.ts).
  const opens = (path: string) =>
    path.startsWith("/internal") ? hasInternalAccess(session) : visibleNav.some((n) => onItem(path, n)) && (!ropAccount || path === "/admin/reports" || path.startsWith("/admin/crm") || OTHER_DEPARTMENTS.includes(departmentOf(path)));
  // The departments follow the grants themselves: a superadmin does not hold
  // every one of them (workspace.developer), and the server says no to those.
  const has = (list: readonly string[]) => perms.includes("*") || (isSuper && !perms.length) || list.some((p) => perms.includes(p));
  const reportsIn = visibleNav.some((n) => n.key === "reports") ? DEPARTMENTS.filter((d) => has(REPORT_PERMS[d])) : [];
  const menuOf = (d: Department): MenuItem[] => [
    ...(d === "hrm" && hasInternalAccess(session) ? [{ href: "/internal", key: "internal", Icon: NavInternal }] : []),
    ...visibleNav.filter((n) => inMenu(n) && n.key !== "reports" && departmentOf(n.href) === d && (n.key !== "marketingInbox" || has(["workspace.marketing"]))),
    ...(reportsIn.includes(d) ? [{ href: REPORTS_AT[d], key: d === "developer" ? "devRequests" : "reports", Icon: NavReports }] : []),
    ...(d === "developer" && has(["workspace.developer"]) ? [{ href: "/developer/ai-rules", key: "aiRules", Icon: NavAiReglaments }] : []),
  ];
  const menus = DEPARTMENTS.map((d) => ({ d, items: menuOf(d) })).filter((m) => m.items.length);
  const homes = menus.map(({ d, items }) => ({ space: d, href: items[0].href }));
  // A section's own project (apps/<name>): its menus, the page its people
  // start on, and whether this account has any work there.
  const own = APP && APPS[APP].spaces;
  const ownMenus = own ? menus.filter((m) => own.includes(m.d)) : [];
  const appHome = ownMenus[0]?.items[0]?.href ?? "";
  // No page of the section so far: the person stays until the role policy and
  // the studio roles have answered, then is told.
  const noWork = !!APP && !!session && !isBootstrap && !ownMenus.length;
  const shutOut = noWork && ready && !studioPending && roleNav.state.status !== "loading";
  const at = departmentOf(address) || "admin";
  // A page borrowed from another department keeps the section's own menu.
  const dept: Department = APP && !APPS[APP].spaces.includes(at) ? (ownMenus[0]?.d ?? at) : at;
  const nameOf = (key: string) => (key.startsWith("space:") ? tr(`spaces.${key.slice(6)}`) : t(`nav.${key}`));
  const section = (d: Department): MenuSection => ({ id: d, label: tr(`spaces.${d}`), items: menus.find((m) => m.d === d)?.items ?? [], fold: false });
  const administration = (): MenuSection[] => [
    ...NAV_GROUPS.map((g) => ({
      id: g.group,
      label: t(`groups.${g.group}`),
      items: g.items.flatMap((n): MenuItem[] => (n.key === "reports" ? (reportsIn.includes("admin") ? [n] : []) : !n.hidden && departmentOf(n.href) === "admin" && visibleNav.includes(n) ? [n] : [])),
      fold: true,
    })),
    { id: "departments", label: t("groups.departments"), items: homes.filter((h) => h.space !== "admin").map((h) => ({ href: h.href, key: `space:${h.space}`, Icon: SPACE_ICONS[h.space] })), fold: true },
  ];
  const q = query.trim();
  // The search looks through every department; an entry the guide points at
  // brings its department's menu along until the next page.
  const pointed = revealed && !q ? menus.find((m) => m.d !== dept && m.items.some((n) => n.key === revealed))?.d : undefined;
  const sections = [
    ...(dept === "admin" || q || pointed === "admin" ? administration() : []),
    ...menus.filter((m) => m.d !== "admin" && (m.d === dept || q || m.d === pointed)).map((m) => section(m.d)),
  ].map((g) => ({ ...g, items: g.items.filter((n) => !q || fuzzyContains(q, nameOf(n.key))) })).filter((g) => g.items.length && !(q && g.id === "departments"));
  const firstMatch = q ? sections[0]?.items[0] : undefined;
  const lit = (menus.find((m) => m.d === dept)?.items ?? [])
    .filter((n) => { const at = toAddress(n.href); return address === at || (n.href !== "/admin" && address.startsWith(`${at}/`)); })
    .sort((a, b) => toAddress(b.href).length - toAddress(a.href).length)[0];
  // A page two departments share, opened at the one this account is not in.
  const moveTo =
    pathname === "/admin/reports" && reportsIn.length && !(reportsIn as readonly string[]).includes(dept)
      ? REPORTS_AT[reportsIn[0]]
      : address === "/marketing" && !has(["workspace.marketing"]) && has(["workspace.developer"])
        ? "/developer/ai-rules"
        : "";
  useEffect(() => {
    if (ready && moveTo && !noWork) router.replace((isHere(moveTo) ? moveTo : appHome) + window.location.search);
  }, [ready, moveTo, router, noWork, appHome]);
  // The bootstrap page (needs the bootstrap key) serves first-time setup:
  // signed-out users, non-staff and full admins. Limited staff (sales,
  // call-center…) must not open it by URL.
  const bootstrapOk = isBootstrap && (!session || !adminAccess || isFullAdmin);

  useEffect(() => {
    if (!ready) return;
    if (!session && !isBootstrap) {
      rememberHere(hadSession.current && authNotice !== "sessionExpired");
      router.replace("/login");
      return;
    }
    if (!session) return;
    hadSession.current = true;
    if (isStudioPath && studioPending) return;
    if (noWork) return;
    if (!adminAccess && !studioUser && !isBootstrap) {
      router.replace(APP && appHome ? appHome : `/portal/${session.role}`);
      return;
    }
    // Anyone but superadmin on a page their permissions don't cover → send to
    // their first allowed page.
    if (!isSuper && !bootstrapOk) {
      const onAllowed = visibleNav.some(
        (n) => onItem(pathname, n),
      );
      if (!onAllowed) {
        // The role policy is still loading: RoleRouteGuard holds the page,
        // and guessing now would add a hop the policy then undoes.
        if (roleNav.state.status === "loading") return;
        // The role's own landing page first (a duty lawyer goes straight to
        // its cabinet instead of through the first admin item it can see).
        // An operator opening the admin entry point (the portal's "Admin"
        // link) wants its workspace, not a hop back to the portal.
        if (pathname === "/admin" && ccOperator && visibleNav.some((n) => n.href === CCX_HOME)) {
          router.replace(CCX_HOME);
          return;
        }
        const landing = policyLanding(roleNav.state, session);
        if (APP && !(landing && isHere(landing)) && appHome) {
          router.replace(appHome);
          return;
        }
        const landingOk = !!landing && (!navPath(landing).startsWith("/admin") || visibleNav.some((n) => onItem(navPath(landing), n)));
        // One department's people start on its first page, not on its figures.
        const first = (visibleNav.find((n) => startsOn(n, perms)) ?? visibleNav.find((n) => !n.hidden))?.href;
        const start = first === "/admin/reports" && reportsIn.length ? (reportsIn[0] === "admin" ? first : homes.find((h) => h.space === reportsIn[0])?.href ?? REPORTS_AT[reportsIn[0]]) : first;
        router.replace(landingOk ? landing : start ?? `/portal/${session.role}`);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, session, router, isBootstrap, bootstrapOk, pathname, studioUser, studioPending, isStudioPath, roleNav.state, noWork, appHome]);

  const placeholder = <div className="portal portal--redirect" aria-busy="true"><span className="rf__spinner" /></div>;
  if (!ready) return placeholder;
  if (shutOut) return <AppDoor />;
  if (!allowed) return placeholder;
  // A page this account's permissions don't cover must not mount (its data
  // calls would only answer 403) while the effect above redirects away.
  if (session && !isSuper && !bootstrapOk && !visibleNav.some((n) => onItem(pathname, n))) return placeholder;

  // Another account signed in from a second tab: nothing the page had read for
  // the one before stays on it.
  const page = <Fragment key={session?.id}>{children}</Fragment>;
  const active = current;
  const title = lit ? t(`nav.${lit.key}`) : active ? t(`nav.${active.key}`) : t("title");
  // Clicking your own name goes to your own profile.
  const role = session?.role ?? "client";
  // Backend staff roles map to the UI's client role for shared auth storage,
  // but they must never be sent to client-only pages from this shell.
  const staffSession = Boolean(session && role === "client" && adminAccess);
  // Staff see their own role on the badge, not "Admin" for everyone.
  const badgeKey = BADGE_ORDER.find((r) => roles.includes(r));
  const roleBadge = badgeKey && t.has(`roleBadges.${badgeKey}`) ? t(`roleBadges.${badgeKey}`) : t("badge");
  const profileHref = staffSession ? "/admin/profile" : `/portal/${role}/profile`;

  // The sales supervisor (ROP) works in its own CRM workspace: the LexGo
  // 1920 shell with the §4 menu, built from GET /crm/meta (ROP contract).
  if (ropAccount && ropPath && !ropAway) {
    return (
      <AdminPages value={opens}>
      <RopShell
        name={session?.name ?? ""}
        roleBadge={roleBadge}
        profileHref={profileHref}
        hrm={hasInternalAccess(session)}
        onLogout={logout}
        extra={<AiSystemAssistant open={aiOpen} onOpen={() => setAiOpen(true)} onClose={() => setAiOpen(false)} role="client" guideRole="staff" launcher="always" />}
      >
        {page}
      </RopShell>
      </AdminPages>
    );
  }

  if (ccOperator) {
    const dock = visibleNav.filter(inMenu);
    const dockActive = active ? (active.hidden ? dock.find((n) => n.key === active.key)?.href ?? "" : active.key === "reports" ? REPORTS_AT.crm : active.href) : "";
    return (
      <AdminPages value={opens}>
      <CcxShell
        nav={dock.map((n) => ({ href: n.key === "reports" ? REPORTS_AT.crm : CCX_NAV_HREF[n.key] ?? n.href, key: n.key }))}
        activeHref={dockActive}
        title={title}
        openCount={ccOpen}
        userId={session?.id ?? ""}
        name={session?.name ?? ""}
        roleBadge={roleBadge}
        profileHref={staffSession ? CCX_PROFILE_HREF : profileHref}
        hrm={hasInternalAccess(session)}
        onLogout={logout}
        extra={<AiSystemAssistant open={aiOpen} onOpen={() => setAiOpen(true)} onClose={() => setAiOpen(false)} role="client" guideRole="staff" launcher="always" />}
      >
        {ccLegacy ? <CcxViewLoading /> : page}
      </CcxShell>
      </AdminPages>
    );
  }

  return (
    <AdminPages value={opens}>
    <div className="portal portal--admin">
      <div className={`psb__scrim${open ? " on" : ""}`} onClick={() => setOpenPath(null)} />
      <aside className={`psb psb--admin${open ? " on" : ""}`} inert={mobile && !open}>
        <div className="psb__brand">
          <div className="psb__logo">
            <span className="logo__m">
              <IconLogo />
            </span>
            <IconLogoText stacked />
          </div>
          <span className="psb__role">{roleBadge}</span>
        </div>
        <div className="psb__search">
          <IconSearch aria-hidden="true" />
          <input
            ref={searchRef}
            type="search"
            value={query}
            placeholder={t("navSearch")}
            aria-label={t("navSearch")}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setQuery("");
              if (e.key === "Enter" && firstMatch) {
                setQuery("");
                router.push(firstMatch.href);
              }
            }}
            data-ai-id="admin.nav.search"
          />
          <kbd aria-hidden="true">Ctrl K</kbd>
        </div>
        <SpaceSwitcher own={homes} />
        <nav className="psb__nav" aria-label={t("menu")}>
          {sections.map((g) => {
            const holdsCurrent = g.fold ? g.id === currentGroup : g.id === dept;
            const pointedAt = g.items.some((n) => n.key === revealed);
            const expanded = Boolean(q) || !g.fold || pointedAt || (navState[g.id] ?? (holdsCurrent || g.id === "command" || g.id === "departments"));
            const id = `psb-g-${g.id}`;
            return (
              <div className={`psb__group${expanded ? " is-open" : ""}${holdsCurrent ? " has-current" : ""}`} key={g.id}>
                {g.fold ? (
                  <button
                    type="button"
                    className="psb__gbtn"
                    aria-expanded={expanded}
                    aria-controls={id}
                    disabled={Boolean(q)}
                    onClick={() => {
                      if (pointedAt) setRevealed("");
                      writeNav({ ...navState, [g.id]: !expanded });
                    }}
                  >
                    <span className="psb__glabel2" title={g.label}>{g.label}</span>
                    {holdsCurrent ? <i className="psb__gdot" aria-hidden="true" /> : null}
                    <NavChevron className="psb__gchev" />
                  </button>
                ) : (
                  <p className="psb__dept">{g.label}</p>
                )}
                <div className="psb__gitems" id={id} inert={!expanded}>
                  <div className="psb__gwrap">
                    <div className="psb__glist">
                      {g.items.map(({ href, key, Icon }, i) => {
                        const on = lit ? lit.href === href : active?.hidden === true && active.key === key;
                        return (
                          <Link key={href} href={href} style={{ "--i": i } as CSSProperties} className={`psb__link${on ? " on" : ""}${firstMatch?.href === href ? " is-first" : ""}`} aria-current={on ? "page" : undefined} data-ai-target={`nav:${key}`} onClick={() => setQuery("")}>
                            <span className="psb__ic"><Icon /></span>
                            <span className="psb__lt" title={nameOf(key)}>{nameOf(key)}</span>
                            {key === "callCenter" && ccOpen ? <b className="psb__count" aria-label={`${t("cc.openWork")}: ${ccOpen}`}>{ccOpen > 99 ? "99+" : ccOpen}</b> : null}
                          </Link>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
          {q && !firstMatch ? <p className="psb__none">{t("navEmpty")}</p> : null}
        </nav>
        <div className="psb__foot">
          {phone ? (
            <div className="psb__prefs">
              <ThemeToggle variant="square" />
              <LanguageSwitcher />
            </div>
          ) : null}
          {staffSession ? null : (
            <Link href={session ? `/portal/${session.role}` : "/portal/client"} className="psb__link">
              <IconGrid />
              {t("backToPortal")}
            </Link>
          )}
          <button className="psb__link" type="button" onClick={logout}>
            <IconLogout />
            {t("logout")}
          </button>
        </div>
      </aside>

      <div className="pmain">
        <header className="ptop">
          <button className="ptop__burger" type="button" aria-label={t("menu")} onClick={() => setOpenPath(open ? null : address)}>
            {open ? <IconClose /> : <IconMenu />}
          </button>
          <h1 data-ai-target="ai-help:current-page">{title}</h1>
          <div className="ptop__sp">
            {/* The call-center phone, where it is on; a phone's bar has no
                room for it, so there it floats at the bottom corner. */}
            <PhoneDock media="(min-width: 561px)" />
            <FeedbackButton />
            {phone ? null : (
              <>
                <ThemeToggle variant="square" />
                <LanguageSwitcher />
              </>
            )}
            <Link className="ptop__user" href={profileHref} title={session?.name || t("badge")} data-ai-target="header:profile">
              <span className="ptop__av">{initials(session?.name || "A")}</span>
              <span>{session?.name || t("badge")}</span>
            </Link>
          </div>
        </header>
        <div className="pbody" ref={setBodyEl} tabIndex={-1}>
          <div className="pbody__in">{page}</div>
        </div>
      </div>
      <AiSystemAssistant open={aiOpen} onOpen={() => setAiOpen(true)} onClose={() => setAiOpen(false)} role="client" guideRole="staff" launcher="always" />
    </div>
    </AdminPages>
  );
}
