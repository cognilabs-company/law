import { describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { NextRequest } from "next/server";
import { APPS, departmentOf, hasPage, isHere, otherOrigin, readSpaceHosts, spaceOfAddress, spaceOfHost, toAddress, toPage } from "@/lib/spaces";

const HOSTS = readSpaceHosts("crm=crm.tezkorhimoya.uz, hrm=hrm.tezkorhimoya.uz,pro=pro.tezkorhimoya.uz,nope=x.uz,legal=", "https://www.tezkorhimoya.uz");

describe("department addresses", () => {
  it.each([
    ["/admin/crm", "/crm"],
    ["/uz/admin/crm/leads/m1?tab=all#x", "/uz/crm/leads/m1?tab=all#x"],
    ["/admin/call-center?view=sos", "/crm/call-center?view=sos"],
    ["/ru/admin/call-center/support", "/ru/crm/call-center/support"],
    ["/admin/marketing-inbox", "/marketing"],
    ["/admin/ads", "/marketing/ads"],
    ["/admin/internal-documents", "/legal-team"],
    ["/internal/employees", "/hrm/employees"],
  ])("%s is shown as %s and read back", (page, address) => {
    expect(toAddress(page)).toBe(address);
    expect(toPage(address)).toBe(page);
    expect(toAddress(address)).toBe(address);
  });
  it("leaves other pages, public texts and foreign links alone", () => {
    for (const p of ["/", "/uz", "/admin", "/admin/roles", "/legal/terms", "/admin/crmx", "https://x.uz/admin/crm", "#a", "/portal/client/sos"]) {
      expect(toAddress(p)).toBe(p);
      expect(toPage(p)).toBe(p);
    }
  });
  it("gives each department its own reports", () => {
    expect(toPage("/uz/crm/reports?period=d7")).toBe("/uz/admin/reports?period=d7");
    expect(toPage("/developer")).toBe("/admin/reports");
    expect(toPage("/developer/ai-rules")).toBe("/admin/marketing-inbox");
    expect(toAddress("/admin/reports")).toBe("/admin/reports");
  });
  it("names the space of an address", () => {
    expect(spaceOfAddress("/uz/admin/crm/leads")).toBe("crm");
    expect(spaceOfAddress("/hrm")).toBe("hrm");
    expect(spaceOfAddress("/developer")).toBe("developer");
    expect(spaceOfAddress("/admin/roles")).toBe("admin");
    expect(spaceOfAddress("/portal/advocate/cases")).toBe("pro");
    expect(spaceOfAddress("/portal/client")).toBe("web");
    expect(spaceOfAddress("/legal/terms")).toBe("");
    expect(departmentOf("/portal/lawyer")).toBe("");
  });
});

describe("department hosts", () => {
  it("reads only known spaces, and none without the main site", () => {
    expect(HOSTS.at).toEqual({ crm: "https://crm.tezkorhimoya.uz", hrm: "https://hrm.tezkorhimoya.uz", pro: "https://pro.tezkorhimoya.uz" });
    expect(readSpaceHosts("crm=crm.x.uz", "").at).toEqual({});
    expect(readSpaceHosts(undefined, "https://x.uz").at).toEqual({});
    expect(spaceOfHost("crm.tezkorhimoya.uz", HOSTS)).toBe("crm");
    expect(spaceOfHost("www.tezkorhimoya.uz", HOSTS)).toBeUndefined();
  });
  it("sends an address to the host it belongs to", () => {
    expect(otherOrigin("/uz/crm/leads", "www.tezkorhimoya.uz", HOSTS)).toBe("https://crm.tezkorhimoya.uz");
    expect(otherOrigin("/uz/crm/leads", "crm.tezkorhimoya.uz", HOSTS)).toBe("");
    expect(otherOrigin("/uz/hrm", "crm.tezkorhimoya.uz", HOSTS)).toBe("https://hrm.tezkorhimoya.uz");
    // A space without a host of its own is on the main site.
    expect(otherOrigin("/uz/marketing", "crm.tezkorhimoya.uz", HOSTS)).toBe("https://www.tezkorhimoya.uz");
    expect(otherOrigin("/uz/marketing", "www.tezkorhimoya.uz", HOSTS)).toBe("");
    // Shared pages (sign-in, legal texts) open where the person is.
    expect(otherOrigin("/uz/login", "crm.tezkorhimoya.uz", HOSTS)).toBe("");
    // A preview keeps everything to itself.
    expect(otherOrigin("/uz/crm", "law-git-x.vercel.app", HOSTS)).toBe("");
  });
});

describe("middleware", () => {
  const ask = async (url: string, env: Record<string, string> = {}) => {
    vi.resetModules();
    for (const k of ["NEXT_PUBLIC_SPACE_HOSTS", "NEXT_PUBLIC_SITE_URL", "NEXT_PUBLIC_APP_SPACE"]) vi.stubEnv(k, env[k] ?? "");
    const { default: middleware } = await import("@/middleware");
    const res = middleware(new NextRequest(url, { headers: { host: new URL(url).host } }));
    vi.unstubAllEnvs();
    return { to: res.headers.get("location"), page: res.headers.get("x-middleware-rewrite") };
  };
  it("draws the page at its department's address", async () => {
    expect(await ask("https://law.test/uz/crm/leads?tab=all")).toEqual({ to: null, page: "https://law.test/uz/admin/crm/leads?tab=all" });
    expect(await ask("https://law.test/uz/admin/roles")).toEqual({ to: null, page: null });
  });
  it("sends the old address to the new one with its query", async () => {
    expect((await ask("https://law.test/ru/admin/crm/leads?tab=all")).to).toBe("https://law.test/ru/crm/leads?tab=all");
    expect((await ask("https://law.test/uz/internal")).to).toBe("https://law.test/uz/hrm");
  });
  it("gives an address without a language one", async () => {
    expect((await ask("https://law.test/crm")).to).toMatch(/\/uz\/crm$/);
  });
  it("opens a department's host on the department", async () => {
    const env = { NEXT_PUBLIC_SITE_URL: "https://www.tezkorhimoya.uz", NEXT_PUBLIC_SPACE_HOSTS: "crm=crm.tezkorhimoya.uz,pro=pro.tezkorhimoya.uz" };
    expect((await ask("https://crm.tezkorhimoya.uz/", env)).to).toBe("https://crm.tezkorhimoya.uz/uz/crm");
    expect((await ask("https://pro.tezkorhimoya.uz/ru", env)).to).toBe("https://pro.tezkorhimoya.uz/ru/pro");
    expect((await ask("https://www.tezkorhimoya.uz/uz/admin/crm?x=1", env)).to).toBe("https://crm.tezkorhimoya.uz/uz/crm?x=1");
    expect((await ask("https://crm.tezkorhimoya.uz/uz/crm/leads", env)).page).toBe("https://crm.tezkorhimoya.uz/uz/admin/crm/leads");
  });
  it("keeps a section's own project to its section, on any host", async () => {
    const env = { NEXT_PUBLIC_APP_SPACE: "crm", NEXT_PUBLIC_SITE_URL: "https://www.tezkorhimoya.uz", NEXT_PUBLIC_SPACE_HOSTS: "hrm=hrm-site.uz" };
    expect((await ask("https://law-crm.vercel.app/", env)).to).toBe("https://law-crm.vercel.app/uz/crm");
    expect((await ask("https://law-crm.vercel.app/uz/crm/leads", env)).page).toBe("https://law-crm.vercel.app/uz/admin/crm/leads");
    expect((await ask("https://law-crm.vercel.app/uz/login", env)).to).toBeNull();
    expect((await ask("https://law-crm.vercel.app/uz/hrm/leave?x=1", env)).to).toBe("https://hrm-site.uz/uz/hrm/leave?x=1");
    expect((await ask("https://law-crm.vercel.app/ru/services", env)).to).toBe("https://www.tezkorhimoya.uz/ru/services");
  });
});

describe("section projects", () => {
  it("the main site has every page", () => {
    for (const p of ["/", "/admin/crm", "/portal/client", "/login"]) expect(isHere(p, "")).toBe(true);
  });
  it("a project has its section, the sign-in and the pages lent to it", () => {
    for (const p of ["/uz/crm/leads", "/admin/crm", "/admin/call-center?view=sos", "/login", "/admin/profile", "/portal/chat/r1", "/crm/reports"]) expect(isHere(p, "crm"), p).toBe(true);
    for (const p of ["/", "/admin", "/admin/roles", "/admin/reports", "/hrm", "/portal/client", "/legal/terms", "/register"]) expect(isHere(p, "crm"), p).toBe(false);
    for (const p of ["/legal-team", "/developer", "/admin/roles"]) expect(isHere(p, "admin"), p).toBe(true);
    for (const p of ["/portal/advocate/cases", "/portal/lawyer", "/register"]) expect(isHere(p, "pro"), p).toBe(true);
    expect(isHere("/portal/client", "pro")).toBe(false);
  });
  it("is built with the pages departments share", () => {
    for (const app of ["admin", "crm", "hrm", "marketing"] as const) expect(hasPage("/admin/reports", app)).toBe(true);
    expect(hasPage("/admin/reports", "pro")).toBe(false);
    expect(hasPage("/admin/roles", "crm")).toBe(false);
  });
  it("never leads a project to an address nobody has", () => {
    // Without the main site's address the page stays where it is asked for.
    expect(otherOrigin("/uz/services", "x.uz", { main: "", at: {} }, "crm")).toBe("");
    for (const app of Object.keys(APPS) as (keyof typeof APPS)[]) expect(isHere(APPS[app].home, app)).toBe(true);
  });
  it("the project files are up to date with the pages", () => {
    execFileSync(process.execPath, ["scripts/gen-apps.mjs", "--check"], { stdio: "pipe" });
  });
});
