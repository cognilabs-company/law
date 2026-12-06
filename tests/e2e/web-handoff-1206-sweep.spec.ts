import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { ADVOCATE, CLIENT, mockBackend, signIn } from "./mock";
import { mocksFor } from "./design1920/data";

// The 2026-12-06 handoff screens at the owner's 15 widths in uz/ru/en: no
// page-level horizontal scroll, nothing past the right edge, no text cut, no
// button or badge broken onto a second line.
// Run on demand: HANDOFF_SWEEP=1 npx playwright test tests/e2e/web-handoff-1206-sweep
test.skip(!process.env.HANDOFF_SWEEP, "set HANDOFF_SWEEP=1");
test.setTimeout(900_000);

const WIDTHS = [320, 375, 430, 640, 768, 1024, 1280, 1366, 1440, 1470, 1512, 1600, 1728, 1920, 2560];

const TREE = {
  version: "1",
  unknown_key: "bilmayman",
  nodes: [
    {
      key: "jinoiy",
      title: "Jinoiy ishlar",
      children: [
        { key: "jinoiy_ushlangan", title: "Yaqinim ushlandi" },
        { key: "jinoiy_tergov", title: "Tergovga chaqirildim yoki so'roqqa taklif qilindim" },
        { key: "bilmayman", title: "Bilmayman" },
      ],
    },
    { key: "mamuriy", title: "Ma'muriy", children: [{ key: "bilmayman", title: "Bilmayman" }] },
    { key: "fuqarolik", title: "Fuqarolik", children: [{ key: "bilmayman", title: "Bilmayman" }] },
    { key: "ytx", title: "YTX", children: [{ key: "bilmayman", title: "Bilmayman" }] },
    { key: "oila", title: "Oila", children: [{ key: "bilmayman", title: "Bilmayman" }] },
    { key: "mehnat", title: "Mehnat", children: [{ key: "bilmayman", title: "Bilmayman" }] },
    { key: "tadbirkorlik", title: "Tadbirkorlik", children: [{ key: "bilmayman", title: "Bilmayman" }] },
    { key: "soliq_bojxona", title: "Soliq", children: [{ key: "bilmayman", title: "Bilmayman" }] },
    { key: "kochmas_mulk", title: "Ko'chmas mulk", children: [{ key: "bilmayman", title: "Bilmayman" }] },
    { key: "bilmayman", title: "Bilmayman" },
  ],
};
const CARD = {
  type: "legal_source",
  id: "c1",
  n: 1,
  title: "O'zbekiston Respublikasining Mehnat kodeksi, 161-modda",
  url: "https://lex.uz/docs/6257288#1",
  article_title: "Mehnat shartnomasini ish beruvchining tashabbusi bilan bekor qilish",
  status_effective: "in_force",
  version_date: "2024-01-01",
  excerpt: "Mehnat shartnomasi ish beruvchining tashabbusi bilan quyidagi hollarda bekor qilinishi mumkin: tashkilotning tugatilishi, xodimlar sonining qisqarishi…",
};
const ANSWER = {
  request_id: "r1",
  session_id: "s1",
  intent: "answer",
  answer: "Ish beruvchi shartnomani faqat qonundagi asoslar bilan bekor qiladi [1]. Noqonuniy bo'shatilgan xodim ishga tiklanishni talab qiladi [2].",
  actions: [],
  sources: [CARD, { ...CARD, id: "c2", n: 2, title: "Mehnat kodeksi, 100-modda", url: "", status_effective: "repealed" }],
  metadata: { provider: "legal_rag", route: "rag", grounded: false, missing_facts: ["Ish beruvchi sizni qachon va qanday shaklda ogohlantirgan?"] },
  verification: { status: "warning", route: "rag", unresolved_article_mentions: ["165", "166"], invalid_citation_numbers: [3] },
  route: "rag",
  feedback: { ask: true },
};
const APPROVALS = [
  {
    id: "ap1",
    action_type: "agent.client_message.send",
    risk: "external",
    summary: "Mijozga sud majlisi sanasi haqida tayyorlangan xabarni yuborish",
    status: "pending",
    payload_hash: "a".repeat(64),
    expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
    payload: { draft_id: "DRAFT-2026-12-06-0001", content_hash: "b".repeat(64) },
  },
  {
    id: "ap2",
    action_type: "agent.artifact.save",
    risk: "draft",
    summary: "Ish rejasini qoralama sifatida saqlash",
    status: "pending",
    payload_hash: "c".repeat(64),
    expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
    payload: { title: "Ish rejasi", content: "1. Hujjatlarni yig'ish\n2. Da'vo arizasini tayyorlash va sudga topshirish" },
  },
];
const INVITES = [
  { id: "m1", organization_id: "org-1", organization_name: "Toshkent shahar «Adolat va Huquq» advokatlik byurosi", user_id: "u-adv", title: "Katta advokat", status: "invited", created_at: "2026-12-06T09:00:00+00:00" },
];

async function check(page: Page, scope: string): Promise<string[]> {
  return page.evaluate((sel) => {
    const out: string[] = [];
    const vw = window.innerWidth;
    if (document.documentElement.scrollWidth > vw + 1) out.push(`hscroll ${document.documentElement.scrollWidth}`);
    const roots = [...document.querySelectorAll(sel)];
    if (!roots.length) return [`missing ${sel}`];
    // Lines of TEXT (an icon beside the text sits at its own height).
    const lines = (el: Element) => {
      const tops = new Set<number>();
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        if (!n.textContent?.trim()) continue;
        const r = document.createRange();
        r.selectNodeContents(n);
        for (const x of r.getClientRects()) if (x.width > 0) tops.add(Math.round(x.bottom / 4));
      }
      return tops.size;
    };
    for (const root of roots)
      for (const el of root.querySelectorAll<HTMLElement>("b,span,a,button,h1,h2,h3,p,li,label,small,dt,dd")) {
        const rc = el.getBoundingClientRect();
        if (rc.width <= 1 || rc.height <= 1) continue;
        if (el.closest("[hidden],[aria-hidden='true'],.sr-only,.scue-x")) continue;
        let p = el.parentElement;
        let inScroller = false;
        while (p && p !== root.parentElement) {
          const ox = getComputedStyle(p).overflowX;
          if (ox === "auto" || ox === "scroll") {
            inScroller = true;
            break;
          }
          p = p.parentElement;
        }
        if (!inScroller && rc.right > vw + 1) out.push(`out ${el.tagName}.${el.className} "${(el.textContent || "").trim().slice(0, 30)}"`);
        const cs = getComputedStyle(el);
        const clipped = el.scrollWidth > el.clientWidth + 1 && cs.overflow !== "visible" && cs.overflowX !== "auto" && cs.overflowX !== "scroll";
        if (clipped && el.children.length === 0 && !(cs.textOverflow === "ellipsis" && el.closest("[title]"))) out.push(`clip ${el.tagName}.${el.className} "${(el.textContent || "").trim().slice(0, 30)}"`);
        // Buttons and badges are one line; a second line means it was squeezed.
        if (el.matches(".btn,.cpl-lg__badge,.agap__risk,.cpl-lg__out,.stepup__acts button") && lines(el) > 1) out.push(`wrap ${el.tagName}.${el.className} "${(el.textContent || "").trim().slice(0, 30)}"`);
      }
    return [...new Set(out)].slice(0, 6);
  }, scope);
}

async function sweep(page: Page, name: string, scope: string, bad: string[]) {
  for (const w of WIDTHS) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.mouse.move(1, 1);
    await page.waitForTimeout(150);
    const r = await check(page, scope);
    if (r.length) bad.push(`${name} @${w}: ${r.join(" | ")}`);
  }
  await page.setViewportSize({ width: 1470, height: 900 });
}

const sse = (events: [string, unknown][]) => events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join("");

for (const lang of ["uz", "ru", "en"]) {
  test(`handoff 2026-12-06 sweep ${lang}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
    await page.addInitScript(() => {
      localStorage.setItem("lexgo_theme", "light");
      localStorage.setItem("lexgo_onboarding_v1:u-client", "1");
      localStorage.setItem("lexgo_onboarding_v1:u-adv", "1");
    });
    await page.addInitScript(() =>
      document.addEventListener("DOMContentLoaded", () => {
        const st = document.createElement("style");
        st.textContent = "nextjs-portal{display:none!important}";
        document.head.appendChild(st);
      }),
    );
    const bad: string[] = [];
    await page.setViewportSize({ width: 1470, height: 900 });

    // Client: the urgent form with a sub-level open.
    const c = await signIn(page, CLIENT, {
      ...mocksFor("client"),
      "/urgent-advokat/directions": TREE,
      "/urgent-advokat/requests/me": { items: [] },
      "/api/ai/capabilities": { role: "client", permissions: [], tools: [], pages: [] },
      "DELETE /auth/2fa": { status: 428, json: { detail: { code: "step_up_required", max_age_seconds: 900 } } },
      "POST /auth/step-up/start": { verification_id: "v1", phone: "+99890*****05", delivery_method: "telegram" },
    });
    c["/auth/me"] = { ...(c["/auth/me"] as object), two_factor_enabled: true, two_factor_method: "telegram" };
    await mockBackend(page, c);
    await page.route(/\/api\/ai\/assistant\/stream/, (r) =>
      r.fulfill({ status: 200, headers: { "content-type": "text/event-stream" }, body: sse([["meta", { provider: "local" }], ["delta", { text: ANSWER.answer }], ["done", { response: ANSWER }]]) }),
    );
    await page.goto(`/${lang}/portal/client/urgent`, { waitUntil: "networkidle" });
    await page.locator('[data-ai-id*="chat-consultation"], [data-ai-id*="chat_consultation"]').first().click();
    await page.locator("#ua-dirs button").first().click();
    await expect(page.locator("#ua-dirs .uadir__sub")).toBeVisible();
    await sweep(page, "urgent-directions", "#ua-dirs", bad);
    await page.keyboard.press("Escape");

    // The step-up dialog.
    await page.goto(`/${lang}/portal/client/profile?tab=security`, { waitUntil: "networkidle" });
    await page.locator('[data-ai-id="profile.two-factor.disable"]').click();
    await expect(page.locator('[data-ai-id="security.step-up"]')).toBeVisible();
    await sweep(page, "step-up", '[data-ai-id="security.step-up"]', bad);
    await page.keyboard.press("Escape");

    // The copilot answer with legal sources.
    await page.goto(`/${lang}/portal/client/complaints`, { waitUntil: "networkidle" });
    await page.locator('[data-ai-id="complaints.copilot"]').first().click();
    const input = page.locator("#lexgo-copilot textarea").first();
    await input.fill("Ishdan bo'shatilsam qaysi modda?");
    await input.press("Enter");
    await expect(page.locator('[data-ai-id="copilot.answer.0.legal"]')).toBeVisible();
    await sweep(page, "copilot-legal", '[data-ai-id="copilot.answer.0.legal"]', bad);

    // Advocate: invitations on the organization page and the dashboard,
    // approvals on the dashboard and the assistant page.
    await page.context().clearCookies();
    const a = await signIn(page, ADVOCATE, {
      ...mocksFor("advocate"),
      "/organizations": { items: [] },
      "/organizations/invitations/mine": INVITES,
      "/agent/approvals": { items: APPROVALS, total: 2 },
    });
    await mockBackend(page, a);
    await page.goto(`/${lang}/portal/advocate/organization`, { waitUntil: "networkidle" });
    await sweep(page, "org-invitations", '[data-ai-id="organization.invitations"]', bad);
    await page.goto(`/${lang}/portal/advocate/assistant`, { waitUntil: "networkidle" });
    for (const b of await page.locator(".agap__more").all()) await b.click();
    await sweep(page, "agent-approvals", '[data-ai-id="agent.approvals"]', bad);
    await page.goto(`/${lang}/portal/advocate`, { waitUntil: "networkidle" });
    await sweep(page, "dashboard-cards", '[data-ai-id="organization.invitations"], [data-ai-id="agent.approvals"]', bad);

    const dir = join(process.cwd(), "test-results", "handoff-1206");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `sweep-${lang}.txt`), bad.join("\n") || "OK");
    expect(bad, bad.join("\n")).toEqual([]);
  });
}
