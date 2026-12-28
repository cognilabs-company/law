// Every department has an address of its own (web guide §1): /crm, /marketing,
// /hrm, /legal-team, /developer, and /admin for the administration. The pages
// themselves stay where they are in app/[locale]; middleware.ts shows them at
// the department's address and sends the old one there, i18n/navigation.ts
// writes every link with it. Code goes on naming a page by its own path
// (/admin/crm/leads): menus, permissions, the role policy and the backend all
// speak that one. No browser or React here: the middleware reads this file.

export type Space = "admin" | "crm" | "marketing" | "hrm" | "legal" | "developer" | "pro" | "web";
export const DEPARTMENTS = ["admin", "crm", "marketing", "hrm", "legal", "developer"] as const;
export type Department = (typeof DEPARTMENTS)[number];

// Where each space begins. /legal is the public legal texts.
export const SPACE_BASE: Record<Space, string> = {
  admin: "/admin",
  crm: "/crm",
  marketing: "/marketing",
  hrm: "/hrm",
  legal: "/legal-team",
  developer: "/developer",
  pro: "/pro",
  web: "/portal/client",
};

// [the page's own path, its address]. The longest match wins both ways.
const MOVED: readonly (readonly [string, string])[] = [
  ["/admin/crm", "/crm"],
  ["/admin/call-center", "/crm/call-center"],
  ["/admin/call-analytics", "/crm/call-analytics"],
  ["/admin/meetings", "/crm/meetings"],
  ["/admin/b2b", "/crm/b2b"],
  ["/admin/marketing-inbox", "/marketing"],
  ["/admin/ads", "/marketing/ads"],
  ["/admin/promotions", "/marketing/promotions"],
  ["/admin/internal-documents", "/legal-team"],
  ["/internal", "/hrm"],
];
// Pages several departments have, each under its own address. Read only from
// the address: the page's own path does not say whose it is.
const SHARED: readonly (readonly [string, string])[] = [
  ["/admin/reports", "/crm/reports"],
  ["/admin/reports", "/marketing/reports"],
  ["/admin/reports", "/hrm/reports"],
  ["/admin/reports", "/legal-team/reports"],
  ["/admin/reports", "/developer"],
  ["/admin/marketing-inbox", "/developer/ai-rules"],
];
export const REPORTS_AT: Record<Department, string> = {
  admin: "/admin/reports",
  crm: "/crm/reports",
  marketing: "/marketing/reports",
  hrm: "/hrm/reports",
  legal: "/legal-team/reports",
  developer: "/developer",
};

const under = (path: string, base: string) => path === base || path.startsWith(`${base}/`);
const longest = (i: 0 | 1) => (a: readonly [string, string], b: readonly [string, string]) => b[i].length - a[i].length;
const OUT = [...MOVED].sort(longest(0));
const IN = [...MOVED, ...SHARED].sort(longest(1));

const LOCALE = /^\/(?:uz|ru|en)(?=\/|$)/;
function parts(href: string): { locale: string; path: string; rest: string } {
  const cut = href.search(/[?#]/);
  const whole = cut < 0 ? href : href.slice(0, cut);
  const locale = LOCALE.exec(whole)?.[0] ?? "";
  return { locale, path: whole.slice(locale.length), rest: cut < 0 ? "" : href.slice(cut) };
}
function moved(href: string, table: typeof OUT, from: 0 | 1): string {
  if (!href.startsWith("/")) return href;
  const { locale, path, rest } = parts(href);
  const hit = table.find((row) => under(path, row[from]));
  return hit ? `${locale}${hit[from ? 0 : 1]}${path.slice(hit[from].length)}${rest}` : href;
}
// A page's own path → the address people see, and back. Either may carry a
// language, a query and a hash; anything else comes back as it was.
export const toAddress = (href: string): string => moved(href, OUT, 0);
export const toPage = (href: string): string => moved(href, IN, 1);

// The space an address belongs to; "" for the public site and shared pages.
export function spaceOfAddress(href: string): Space | "" {
  const path = parts(toAddress(href)).path;
  if (under(path, "/portal/advocate") || under(path, "/portal/lawyer")) return "pro";
  return (Object.keys(SPACE_BASE) as Space[]).find((s) => under(path, SPACE_BASE[s])) ?? "";
}
export const departmentOf = (href: string): Department | "" => {
  const s = spaceOfAddress(href);
  return s === "pro" || s === "web" ? "" : s;
};

// ── Hosts ───────────────────────────────────────────────────────────────
// NEXT_PUBLIC_SPACE_HOSTS="crm=crm.tezkorhimoya.uz,hrm=hrm.tezkorhimoya.uz"
// gives a space a host of its own once its domain is connected; the paths
// stay the same there. Empty: every space is a path of the one site.
export type SpaceHosts = { main: string; at: Partial<Record<Space, string>> };
const originOf = (v: string): string => {
  try {
    return new URL(v.includes("://") ? v : `https://${v}`).origin;
  } catch {
    return "";
  }
};
export function readSpaceHosts(list: string | undefined, site: string | undefined): SpaceHosts {
  const at: SpaceHosts["at"] = {};
  const main = site ? originOf(site.trim()) : "";
  // Without the main site's own address nobody could be sent back to it.
  if (!main) return { main, at };
  for (const pair of (list ?? "").split(",")) {
    const [space = "", host = ""] = pair.split("=").map((x) => x.trim());
    const origin = host && Object.hasOwn(SPACE_BASE, space) ? originOf(host) : "";
    if (origin && origin !== main) at[space as Space] = origin;
  }
  return { main, at };
}
export const SPACE_HOSTS = readSpaceHosts(process.env.NEXT_PUBLIC_SPACE_HOSTS, process.env.NEXT_PUBLIC_SITE_URL);

// ── Projects ────────────────────────────────────────────────────────────
// apps/<name> builds one part of the platform alone, for a domain of its own
// (docs/SECTION_PROJECTS.md). Its next.config.ts names the part; the main site
// has none and holds every page. `spaces`: the departments it carries.
// `also`: pages whose address belongs elsewhere but which its people need, so
// they are not sent to another domain to sign in again.
export type AppName = "admin" | "crm" | "hrm" | "marketing" | "pro";
type AppSpec = { spaces: readonly Space[]; home: string; also: readonly string[] };
const SIGN_IN = ["/login", "/reset-password"];
export const APPS: Record<AppName, AppSpec> = {
  admin: { spaces: ["admin", "legal", "developer"], home: "/admin", also: [...SIGN_IN, "/portal/chat"] },
  crm: { spaces: ["crm"], home: "/admin/crm", also: [...SIGN_IN, "/admin/profile", "/admin/help", "/admin/team-tasks", "/admin/marketplace", "/admin/remote-assistance", "/portal/chat", "/portal/call-center", "/portal/callcenter"] },
  hrm: { spaces: ["hrm"], home: "/internal", also: [...SIGN_IN, "/admin/profile"] },
  marketing: { spaces: ["marketing"], home: "/admin/marketing-inbox", also: [...SIGN_IN, "/admin/profile"] },
  pro: { spaces: ["pro"], home: "/pro", also: [...SIGN_IN, "/register", "/identity/myid", "/portal/chat", "/portal/organization", "/portal/advokat", "/portal/yurist"] },
};
export const readApp = (v: string | undefined): AppName | "" => (v && Object.hasOwn(APPS, v) ? (v as AppName) : "");
// This build's own part; "" on the main site.
export const APP = readApp(process.env.NEXT_PUBLIC_APP_SPACE);

// Whether the project has the page at this address. The main site has all.
export function isHere(href: string, app: AppName | "" = APP): boolean {
  if (!app) return true;
  const { spaces, also } = APPS[app];
  const space = spaceOfAddress(href);
  if (space && spaces.includes(space)) return true;
  const page = parts(toPage(href)).path;
  return also.some((base) => under(page, base));
}
// Whether the project is built with this page file (by its own path): a page
// several departments share goes to each of them.
export const hasPage = (page: string, app: AppName): boolean => isHere(page, app) || SHARED.some(([own, address]) => own === page && isHere(address, app));

const hostOf = (origin: string) => origin.replace(/^https?:\/\//, "");
// The space this host is for; undefined for any other host.
export const spaceOfHost = (host: string, hosts: SpaceHosts = SPACE_HOSTS): Space | undefined =>
  (Object.keys(hosts.at) as Space[]).find((s) => hostOf(hosts.at[s] ?? "") === host);
// The origin an address must be opened at from `host`, "" when it is this
// one. A host that is neither the site nor a space's (a preview, a local
// server) keeps everything to itself.
export function otherOrigin(href: string, host: string, hosts: SpaceHosts = SPACE_HOSTS, app: AppName | "" = APP): string {
  // A section's own project has no other pages, whatever host it is on.
  if (app) {
    const space = spaceOfAddress(href);
    const away = isHere(href, app) ? "" : ((space && hosts.at[space]) || hosts.main);
    return hostOf(away) === host ? "" : away;
  }
  const own = spaceOfHost(host, hosts);
  if (!own && host !== hostOf(hosts.main)) return "";
  const space = spaceOfAddress(href);
  if (!space) return "";
  const origin = hosts.at[space] ?? hosts.main;
  return hostOf(origin) === host ? "" : origin;
}
// The full address of another host's page, seen from the browser's own; ""
// when it stays here (or there is no browser yet).
export function toElsewhere(href: unknown, locale: string): string {
  if (typeof window === "undefined" || typeof href !== "string" || !href.startsWith("/")) return "";
  const address = toAddress(href);
  const origin = otherOrigin(address, window.location.host);
  return origin ? `${origin}/${locale}${address === "/" ? "" : address}` : "";
}
// Where public links (an invitation to sign up) lead: the main site.
export const publicOrigin = (): string => (APP && SPACE_HOSTS.main) || (typeof window === "undefined" ? "" : window.location.origin);
