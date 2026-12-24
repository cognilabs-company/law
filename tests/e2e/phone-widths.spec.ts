import { expect, test, type Page } from "@playwright/test";
import { mockBackend, signIn } from "./mock";
import { OPERATOR, crmServer } from "./crmServer";
import { CALL_ID, fakeAudio, phoneServer } from "./phoneServer";

// Every state of the phone at the 15 checked widths in the three languages:
// inside the screen, nothing cut, no control's words broken over two lines
// where one is meant, the launcher in the workspace's top bar (elsewhere
// clear of the assistant and the bottom bar), the panel's actions in sight.
// PHONE_THEME=dark sweeps the dark workspace; PHONE_SHOTS=<dir> keeps pictures.
const WIDTHS = [320, 375, 430, 640, 768, 1024, 1280, 1366, 1440, 1470, 1512, 1600, 1728, 1920, 2560];
const THEME = process.env.PHONE_THEME === "dark" ? "dark" : "light";
const SHOTS = process.env.PHONE_SHOTS ?? "";
const CARD = (l: string) => `/${l}/admin/call-center?view=crm&s=leads&lead=m1`;
test.use({ colorScheme: THEME, viewport: { width: 1440, height: 900 } });
test.describe.configure({ timeout: 400_000 });

async function faults(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const root = document.querySelector(".thp");
    const launcher = document.querySelector(".thp-launch");
    if (!root || !launcher) return ["no phone"];
    const W = document.documentElement.clientWidth;
    const name = (el: Element) => `${el.className || el.tagName} "${(el.textContent ?? "").trim().slice(0, 40)}"`;
    const lines = (el: Element) => {
      const tops = new Set<number>();
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) {
        // The count badge sits on the icon, on a line of its own.
        if (walk.currentNode.parentElement?.closest(".thp-count")) continue;
        const r = document.createRange();
        r.selectNodeContents(walk.currentNode);
        for (const b of r.getClientRects()) if (b.width > 1) tops.add(Math.round(b.bottom / 4));
      }
      return [...tops].sort((a, b) => a - b).filter((v, i, all) => !i || v - all[i - 1] > 1).length;
    };
    for (const el of [root, ...root.querySelectorAll("*"), launcher, ...launcher.querySelectorAll("*")]) {
      if (el instanceof SVGElement || el.closest(".sr-only")) continue;
      const b = el.getBoundingClientRect();
      if (!b.width) continue;
      if (b.left < -0.5 || b.right > W + 0.5) out.push(`outside: ${name(el)}`);
      if (el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0 && getComputedStyle(el).display !== "inline") out.push(`cut: ${name(el)} ${el.scrollWidth}>${el.clientWidth}`);
    }
    for (const el of [launcher, ...root.querySelectorAll(".thp-tabs button, .thp-head h2, .thp-head small, .thp-sum dt, .thp-two .thp-btn, .thp-who > b, .thp-cap")]) if (lines(el) > 1) out.push(`broken: ${name(el)}`);
    for (const el of root.querySelectorAll(".thp-acts button, .thp-btn")) if (lines(el) > 2) out.push(`broken: ${name(el)}`);
    // In the workspace the launcher is one of its top bar's tools.
    const docked = launcher.classList.contains("is-dock");
    if (document.querySelector(".opx-top") && !(docked && launcher.closest(".opx-top"))) out.push("launcher not in the top bar");
    // The bar stays one row, a ring's count and a call's time included.
    const brand = document.querySelector(".opx-top__brand")?.getBoundingClientRect();
    const tools = launcher.closest(".opx-top__tools")?.getBoundingClientRect();
    if (brand && tools && brand.width && tools.top > brand.bottom - 4) out.push("top bar broken onto two rows");
    const launch = launcher.getBoundingClientRect();
    // Its icon alone (between calls, or a call whose word a narrow bar drops) sits in its middle.
    const words = [...launcher.querySelectorAll(".thp-launch__t, .thp-clock, .thp-launch__mute, .thp-count")].filter((el) => el.getBoundingClientRect().width > 0 && getComputedStyle(el).position !== "absolute");
    const icon = launcher.querySelector(".thp-launch__ic")?.getBoundingClientRect();
    if (docked && !words.length && icon?.width && Math.abs(icon.left + icon.width / 2 - (launch.left + launch.width / 2)) > 1.5) out.push(`launcher icon off its centre: ${name(launcher)}`);
    if (launch.width)
      for (const sel of [".opx-mtabs", ".ains__launch", ".robot-edge-zone", ...(docked ? [] : [".opx-top"])]) {
        const o = document.querySelector(sel)?.getBoundingClientRect();
        if (o && o.width && launch.left < o.right && launch.right > o.left && launch.top < o.bottom && launch.bottom > o.top) out.push(`over ${sel}`);
      }
    const panel = root.querySelector(".thp-panel")?.getBoundingClientRect();
    if (panel && panel.top < 0) out.push("panel above the screen");
    if (panel && panel.bottom > innerHeight + 0.5) out.push("panel below the screen");
    const foot = root.querySelector(".thp-foot")?.getBoundingClientRect();
    if (foot && (foot.top < 0 || foot.bottom > innerHeight + 0.5)) out.push("panel actions out of sight");
    return out;
  });
}

// Crossing into the phone layout plays the panel's entrance again: it is
// measured where it comes to rest, not on its way there.
const settled = (page: Page) => page.evaluate(() => Promise.allSettled([...document.querySelectorAll(".thp-panel")].flatMap((el) => el.getAnimations()).map((a) => a.finished)).then(() => undefined));

for (const locale of ["uz", "ru", "en"]) {
  test(`${locale}: every state of the phone at 15 widths`, async ({ page, context }) => {
    const bad: string[] = [];
    const sweep = async (state: string, on = page) => {
      for (const width of WIDTHS) {
        await on.setViewportSize({ width, height: width < 700 ? 720 : 900 });
        await on.mouse.move(2, 2);
        await on.waitForTimeout(90);
        await settled(on);
        bad.push(...(await faults(on)).map((f) => `${state} @${width}: ${f}`));
        if (SHOTS && [320, 1024, 1440].includes(width)) await on.screenshot({ path: `${SHOTS}/${locale}-${THEME}-${state}-${width}.png` });
      }
      await on.setViewportSize({ width: 1440, height: 900 });
    };
    const ready = async (on: Page) => {
      const crm = crmServer([...(OPERATOR.permissions ?? []), "crm.calls.start", "crm.calls.recordings.view"]);
      const p = phoneServer({ operator: true, supervisor: true });
      await on.addInitScript(([id, theme]) => {
        localStorage.setItem(`lexgo_onboarding_v1:${id}`, "1");
        localStorage.setItem("lexgo_ccx_prefs", JSON.stringify({ theme, bg: "day", motion: false, keys: true }));
        const css = document.createElement("style");
        css.textContent = "nextjs-portal{display:none!important}";
        document.addEventListener("DOMContentLoaded", () => document.head.appendChild(css));
      }, [OPERATOR.id, THEME]);
      await fakeAudio(on);
      await mockBackend(on, await signIn(on, OPERATOR, { ...crm.routes, ...p.routes } as never));
      await on.goto(CARD(locale));
      return p.st;
    };
    const p = await ready(page);
    p.missed = [{ id: "x1", last_four: "4567", when: "2026-12-17T10:00:00Z" }, { id: "x2", last_four: "0021", when: "2026-12-16T18:40:00Z" }];
    const box = page.locator(".thp");
    const tab = (i: number) => box.getByRole("tab").nth(i);
    await page.locator(".thp-launch").click();
    await sweep("break");
    p.ringing = [{ id: "inv-9", name: "Abdurahmon Xolmuhammedov", mode: "transfer" }];
    p.rings = [{ call_id: CALL_ID, caller_number: "+998901112233" }];
    await box.locator(".thp-duty button").click();
    await expect(box.locator(".thp-ask")).toHaveCount(2);
    await sweep("asking");
    p.ringing = [];
    for (const [i, n] of ["dial", "missed", "staff", "watch"].entries()) {
      if (!i) continue;
      await tab(i).click();
      await expect(box.locator(i === 3 ? ".thp-sum" : ".thp-list")).toBeVisible();
      await sweep(n);
    }
    await expect(box.locator(".thp-ask")).toHaveCount(1);
    await box.locator(".thp-ask .thp-btn--ok").click();
    await expect(box.locator(".thp-acts")).toBeVisible();
    p.status = "active";
    p.advice = "Mijozga ertaga soat 11:00 dagi bepul maslahatni taklif qiling.";
    await expect(box.locator(".thp-advice")).toBeVisible();
    const act = (i: number) => box.locator(".thp-acts button").nth(i);
    await act(1).click();
    await expect(act(1)).toHaveAttribute("aria-pressed", "true");
    await sweep("held");
    await act(1).click();
    await act(2).click();
    await sweep("keys");
    await act(4).click();
    await sweep("consent");
    await act(5).click();
    await sweep("devices");
    await act(3).click();
    await sweep("people");
    await box.locator(".thp-list .thp-btn").nth(1).click();
    await expect(box.locator(".thp-box")).toBeVisible();
    await sweep("invited");
    p.invite = "accepted";
    await expect(box.locator(".thp-box .thp-btn--main")).toBeVisible();
    await sweep("handoff");
    await page.evaluate(() => (window as unknown as { __phoneOn: (e: string) => void }).__phoneOn("lost"));
    await sweep("lost");
    await box.locator(".thp-btn--end").click();
    await expect(box.locator("textarea")).toBeVisible();
    await box.locator(".thp-btn--main").click();
    await sweep("result");
    const other = await context.newPage();
    await ready(other);
    await other.locator(".thp-launch").click();
    await expect(other.locator(".thp-away")).toBeVisible();
    await sweep("elsewhere", other);
    expect(bad).toEqual([]);
  });
}

// Short and narrow screens (a laptop, a phone held either way): the open
// panel stays whole on the screen and its End button in sight, however long
// the call's tools grow; Escape folds it back to the launcher.
test("the open phone fits short and narrow screens", async ({ page }) => {
  const crm = crmServer([...(OPERATOR.permissions ?? []), "crm.calls.start"]);
  const p = phoneServer({ operator: true, supervisor: false });
  await page.addInitScript((id) => localStorage.setItem(`lexgo_onboarding_v1:${id}`, "1"), OPERATOR.id);
  await fakeAudio(page);
  await mockBackend(page, await signIn(page, OPERATOR, { ...crm.routes, ...p.routes } as never));
  p.st.rings = [{ call_id: CALL_ID, caller_number: "+998901112233" }];
  await page.goto(CARD("uz"));
  const box = page.locator(".thp");
  await page.locator(".thp-launch").click();
  await box.locator(".thp-duty button").click();
  await box.locator(".thp-ask .thp-btn--ok").click();
  p.st.status = "active";
  await expect(box.locator(".thp-acts")).toBeVisible();
  // The call's time shows from its first second.
  await expect(box.locator(".thp-who .thp-clock")).toHaveText(/^\d+:\d\d$/);
  await box.locator(".thp-acts button").nth(4).click();
  await expect(box.locator(".thp-box")).toBeVisible();
  for (const [width, height] of [[1470, 745], [1280, 720], [844, 390], [568, 320], [390, 844], [320, 568]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(150);
    await settled(page);
    const bad = await page.evaluate(() => {
      const out: string[] = [];
      const panel = (document.querySelector(".thp-panel") as Element).getBoundingClientRect();
      const end = document.querySelector(".thp-btn--end") as Element;
      const r = end.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (panel.top < 0 || panel.left < 0 || panel.bottom > innerHeight + 0.5 || panel.right > document.documentElement.clientWidth + 0.5) out.push("panel off the screen");
      if (panel.height < Math.min(300, innerHeight - 16)) out.push(`panel squeezed to ${Math.round(panel.height)}px`);
      if (!hit || !end.contains(hit)) out.push("End button covered or out of sight");
      return out;
    });
    expect(bad, `${width}x${height}`).toEqual([]);
  }
  // On a phone held sideways a tool opened under the buttons scrolls into sight.
  await page.setViewportSize({ width: 568, height: 320 });
  await box.locator(".thp-acts button").nth(4).click();
  await expect(box.locator(".thp-box")).toHaveCount(0);
  await box.locator(".thp-body").evaluate((el) => (el.scrollTop = 0));
  await box.locator(".thp-acts button").nth(4).click();
  await expect(box.locator(".thp-box")).toBeInViewport({ ratio: 0.5 });
  await page.setViewportSize({ width: 1470, height: 745 });
  await box.locator(".thp-btn--end").focus();
  await page.keyboard.press("Escape");
  await expect(box.locator(".thp-panel")).toHaveCount(0);
  await expect(page.locator(".thp-launch")).toBeFocused();
});

// Each message fits the panel at the narrowest and the usual width.
for (const locale of ["uz", "ru", "en"]) {
  test(`${locale}: every notice wraps inside the panel`, async ({ page }) => {
    const { readFileSync } = await import("node:fs");
    const msgs = Object.values((JSON.parse(readFileSync(`messages/${locale}.json`, "utf8")) as { crm: { phone: { msg: Record<string, string> } } }).crm.phone.msg);
    const crm = crmServer(OPERATOR.permissions ?? []);
    const p = phoneServer();
    await page.addInitScript((id) => localStorage.setItem(`lexgo_onboarding_v1:${id}`, "1"), OPERATOR.id);
    await fakeAudio(page);
    await mockBackend(page, await signIn(page, OPERATOR, { ...crm.routes, ...p.routes } as never));
    await page.goto(CARD(locale));
    await page.locator(".thp-launch").click();
    const bad: string[] = [];
    for (const width of [320, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      bad.push(
        ...(await page.evaluate((all) => {
          const live = document.querySelector(".thp-live") as HTMLElement;
          return all.filter((m) => {
            const el = document.createElement("p");
            el.className = "thp-note";
            el.textContent = m;
            live.append(el);
            const over = el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().height > 110;
            el.remove();
            return over;
          });
        }, msgs)),
      );
    }
    expect(bad).toEqual([]);
  });
}

// The lead's card around the phone: the connected line, the running call,
// and a recording that is not there.
for (const locale of ["uz", "ru", "en"]) {
  test(`${locale}: the lead's calls at 15 widths`, async ({ page }) => {
    const crm = crmServer([...(OPERATOR.permissions ?? []), "crm.calls.start", "crm.calls.recordings.view"]);
    const meta = crm.routes["/crm/meta"] as () => Record<string, unknown>;
    crm.routes["/crm/meta"] = () => ({ ...meta(), telephony: { provider: "livekit_sip", enabled: true, recording_consent_required: true } });
    crm.st.calls = ["completed", "active"].map((status, i) => ({ id: CALL_ID.replace(/6$/, String(6 + i)), lead_id: "m1", direction: "outbound", status, provider: "livekit_sip", summary: "", duration_seconds: 60, recording_url: i ? "" : `/phone/calls/${CALL_ID}/audio`, transcript: [], metadata: {}, created_at: "2026-12-17T10:00:00Z" }));
    const p = phoneServer();
    await page.addInitScript((id) => localStorage.setItem(`lexgo_onboarding_v1:${id}`, "1"), OPERATOR.id);
    await mockBackend(page, await signIn(page, OPERATOR, { ...crm.routes, ...p.routes } as never));
    await page.goto(CARD(locale));
    await page.locator(".opx-jr-more").last().click();
    await page.getByRole("menuitemradio").filter({ hasText: /Qo'ng'iroq|Звонки|Calls/ }).click();
    const pane = page.locator(".opx-cd-pane");
    await expect(pane.locator(".opx-cd-livedot")).toBeVisible();
    await pane.locator(".thp-rec button").click();
    await expect(pane.locator(".thp-rec__err")).toBeVisible();
    const bad: string[] = [];
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(90);
      if (SHOTS && [320, 1440].includes(width)) {
        await pane.scrollIntoViewIfNeeded();
        await page.screenshot({ path: `${SHOTS}/${locale}-card-${width}.png` });
      }
      bad.push(
        ...(await pane.evaluate((root, w) => {
          const out: string[] = [];
          const edge = root.getBoundingClientRect();
          for (const el of root.querySelectorAll("*")) {
            if (el instanceof SVGElement || el.closest(".sr-only")) continue;
            const b = el.getBoundingClientRect();
            if (!b.width) continue;
            if (b.right > edge.right + 1 || b.left < edge.left - 1) out.push(`@${w} outside: ${el.className}`);
            if (el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0 && getComputedStyle(el).display !== "inline") out.push(`@${w} cut: ${el.className}`);
          }
          const text = root.querySelector(".opx-cd-calllog__txt")?.getBoundingClientRect().width ?? 0;
          if (text < 110) out.push(`@${w} squeezed: ${Math.round(text)}px`);
          return out;
        }, width)),
      );
    }
    expect(bad).toEqual([]);
  });
}
