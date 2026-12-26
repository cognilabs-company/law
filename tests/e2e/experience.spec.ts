import { expect, test, type Page } from "@playwright/test";
import { ADVOCATE, CALL_CENTER, mockBackend, signIn, openDirectory } from "./mock";
import { shots } from "./experienceShots";

// The specialist directory, kept behind the backend's switch (guide 2026-12-26).
test.beforeEach(({ page }) => openDirectory(page));

// Experience and achievements (TSK-415946, 920636, 874927, 100467, 365169,
// 493303; contract 2026-10-27 §15–18): a workplace with several positions;
// edits are revisions; the call center sees what changed, ticks a dynamic
// checklist, approves / asks for changes / rejects, and can talk to the
// seller in a protected room only it closes. Screenshots: XP_SHOTS=<dir>.
const ME = { lawyer_name: "Test Advokat", region: "tashkent", bio: "", languages: ["uz"], specializations: [], experience_years: 8 };
const CATS = [{ id: "c1", name: "Оила ва никоҳ", slug: "oila-va-nikoh" }, { id: "c2", name: "Мерос", slug: "meros" }];
const rec = (extra: Record<string, unknown>) => ({ category_id: "c1", workplace: "Adliya", positions: [{ title: "Advokat", started_at: "2018-03-01T00:00:00Z", ended_at: null, is_current: true }], description: "Oilaviy nizolar bo'yicha 40 dan ortiq ish", evidence: [], ...extra });
const shot = async (page: Page, name: string) => {
  if (process.env.XP_SHOTS) await page.screenshot({ path: `${process.env.XP_SHOTS}/xp-${name}.png` });
};

test("a lawyer adds a workplace with two positions and evidence; no old stages or results", async ({ page }) => {
  let sent: Record<string, unknown> | null = null;
  let cancelled = "";
  await mockBackend(
    page,
    await signIn(page, ADVOCATE, {
      "/lawyers/me": ME,
      "/service-categories": CATS,
      "/marketplace/me/achievements": { items: [] },
      "/marketplace/me/experience": {
        items: [],
        groups: [
          { root_id: "r1", current: rec({ id: "e1", root_id: "r1", status: "approved", version: 1, years: 6 }), pending_revision: rec({ id: "e3", root_id: "r1", status: "pending_review", version: 2, workplace: "Yangi joy" }), latest: rec({ id: "e3", root_id: "r1", status: "pending_review", version: 2 }), revision_count: 2 },
          { root_id: "r2", current: null, pending_revision: null, latest: rec({ id: "e2", root_id: "r2", category_id: "c2", workplace: "Meros byurosi", status: "rejected", rejection_reason: "Ish joyi hujjati yetishmaydi" }), revision_count: 1 },
        ],
      },
      "POST /marketplace/me/experience/e3/cancel": () => ((cancelled = "e3"), { status: "cancelled" }),
      "/service-categories/tree": [{ id: "c2", parent_id: null, title: "Мерос", children: [{ id: "c2-a", parent_id: "c2", title: "Vasiyatnoma", children: [] }] }],
      "POST /marketplace/me/experience/evidence": { id: "ev1", file_name: "mehnat-daftarchasi.pdf", mime_type: "application/pdf", size: 10 },
      "POST /marketplace/me/experience": (b: unknown) => ((sent = b as Record<string, unknown>), { id: "e9", status: "pending_review" }),
    }),
  );
  await page.goto("/ru/portal/advocate/profile");
  await page.getByRole("tab").nth(1).click();
  const panel = page.locator(".exp:not(.ach):not(.exp--pre):not(.prc)");
  await expect(panel.locator(".exp__card").first()).toContainText("Adliya");
  await expect(panel).toContainText("Семья и брак");
  await expect(panel).toContainText("Подтверждён · 6 лет");
  await expect(panel).toContainText("Причина отказа: Ish joyi hujjati yetishmaydi");
  await expect(panel.locator(".exp__roles").first()).toContainText("Advokat");

  await panel.getByRole("button", { name: "Отменить проверку" }).click();
  await expect.poll(() => cancelled).toBe("e3");

  await panel.getByRole("button", { name: "Добавить опыт" }).first().click();
  const form = page.getByRole("dialog", { name: "Новый опыт" });
  await expect(form.locator("select")).toHaveCount(0);
  await form.getByRole("button", { name: /Категория/ }).click();
  await page.getByRole("listbox").getByRole("option").nth(1).click();
  await form.getByRole("radio", { name: "Vasiyatnoma" }).click();
  await form.getByLabel("Место работы").fill("Toshkent advokatlar hay'ati");
  await form.getByLabel("Должность", { exact: true }).first().fill("Yurist");
  await form.getByRole("radio", { name: "Работа завершена" }).first().click();
  await form.getByRole("combobox", { name: "Должность 1: Дата начала" }).fill("01.05.2015");
  await form.getByRole("combobox", { name: "Должность 1: Дата начала" }).press("Tab");
  await form.getByRole("combobox", { name: "Должность 1: Дата окончания" }).fill("31.12.2018");
  await form.getByRole("combobox", { name: "Должность 1: Дата окончания" }).press("Tab");
  // A second position in the same workplace, still held.
  await form.getByRole("button", { name: "Добавить должность" }).click();
  await form.getByLabel("Должность", { exact: true }).nth(1).fill("Advokat");
  await form.getByRole("combobox", { name: "Должность 2: Дата начала" }).fill("01.01.2019");
  await form.getByRole("combobox", { name: "Должность 2: Дата начала" }).press("Tab");
  // The old "which cases" and "results" pickers are gone.
  await expect(form.getByText("Первая инстанция")).toHaveCount(0);
  await form.getByLabel("Описание опыта").fill("Meros ishlari bo'yicha 25 ta ish, vasiyatnoma va ulush taqsimoti");
  // Why the files are worth it, and that they stay private.
  await expect(form.getByText("Остаётся конфиденциальным")).toBeVisible();
  await form.locator('input[type="file"]').setInputFiles({ name: "mehnat-daftarchasi.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") });
  await expect(form).toContainText("mehnat-daftarchasi.pdf");
  await shot(page, "form");
  await form.getByRole("button", { name: "Отправить на проверку" }).click();
  await expect.poll(() => sent).not.toBeNull();
  expect(sent).toMatchObject({
    source_id: null,
    category_id: "c2",
    subcategory_id: "c2-a",
    workplace: "Toshkent advokatlar hay'ati",
    positions: [
      { title: "Yurist", started_at: "2015-05-01T00:00:00Z", ended_at: "2018-12-31T00:00:00Z", is_current: false },
      { title: "Advokat", started_at: "2019-01-01T00:00:00Z", ended_at: null, is_current: true },
    ],
    evidence_ids: ["ev1"],
  });
  expect(sent).not.toHaveProperty("stages");
  expect(sent).not.toHaveProperty("results");
});

const reviewRoutes = (decisions: unknown[], rooms: string[]) => ({
  "/service-categories": CATS,
  "/call-center/marketplace/experience": { items: [rec({ id: "e9", root_id: "r1", source_id: "e1", status: "pending_review", version: 2, seller: { id: "u-adv", lexgo_id: "LGA-7K2Q", name: "Test Advokat", phone: "+998901112233", role: "advokat", account_status: "active" }, submitted_at: "2026-10-24T08:00:00Z" })], total: 1 },
  "/call-center/marketplace/experience/e9": {
    record: rec({ id: "e9", root_id: "r1", source_id: "e1", status: "pending_review", version: 2, workplace: "Yangi joy", evidence: [{ id: "ev1", file_name: "buyruq.pdf" }] }),
    previous_approved_revision: rec({ id: "e1", root_id: "r1", status: "approved", version: 1, workplace: "Eski joy" }),
    reviews: [],
    checklist_keys: ["identity_license", "position_1_dates", "evidence_1_readable", "file_authenticity"],
    // Point 6: the advocate in full, from the detail's `seller`.
    seller: { id: "u-adv", name: "Test Advokat", phone: "+998901112233", lexgo_id: "LGA-7K2Q", role: "advokat", account_status: "active" },
    // Gaps closed §12–13: the checklist with labels, and a labelled diff.
    checklist: [
      { key: "identity_license", label: "Shaxs va litsenziya", hint: "", label_i18n: { uz_latn: "Shaxs va litsenziya", ru: "Личность и лицензия" } },
      { key: "position_1_dates", label: "1-lavozim sanalari", hint: "", label_i18n: { uz_latn: "1-lavozim sanalari", ru: "Даты должности 1" } },
      { key: "evidence_1_readable", label: "1-fayl o'qiladi", hint: "", label_i18n: { uz_latn: "1-fayl o'qiladi", ru: "Файл 1 читается" } },
      { key: "file_authenticity", label: "Fayllar haqiqiy", hint: "Soxta emasligini tekshiring", label_i18n: { uz_latn: "Fayllar haqiqiy", ru: "Файлы подлинные" } },
    ],
    diff: [
      { field: "workplace", label: "Ish joyi", before: "Eski joy", after: "Yangi joy" },
      { field: "evidence", label: "Dalillar", before: [], after: [{ file_name: "buyruq.pdf" }] },
    ],
  },
  "POST /call-center/marketplace/experience/e9/review": (b: unknown) => (decisions.push(b), { status: "ok" }),
  "POST /call-center/marketplace/experience/e9/communication": () => (rooms.push("open"), { idempotent: false, room_id: "room-rev-1", messages_url: "/secure-chats/room-rev-1/messages", calls_url: "/secure-chats/room-rev-1/calls", call_types: ["audio", "video"], close_by_operator_only: true }),
  "POST /call-center/marketplace/experience/e9/communication/close": () => (rooms.push("close"), { event: "marketplace.review_chat_closed", record_id: "e9", room_id: "room-rev-1", status: "read_only" }),
});

test("the call center sees what changed, ticks every item, then approves", async ({ page }) => {
  const decisions: unknown[] = [];
  await mockBackend(page, await signIn(page, CALL_CENTER, reviewRoutes(decisions, [])));
  await page.goto("/ru/admin/call-center?tab=experience");
  await page.getByRole("button", { name: /Test Advokat/ }).click();
  const box = page.locator(".vrf");
  // Field by field: the old workplace struck out, the new one marked.
  // The category name loads after the record and still shows.
  await expect(box.locator(".vrf__facts")).toContainText("Семья и брак");
  await expect(box.locator(".vrf__diff del")).toHaveText("Eski joy");
  await expect(box.locator(".vrf__diff ins")).toHaveText(["Yangi joy", "buyruq.pdf"]);
  // The backend's labels, in the page's language — never the raw key.
  await expect(box).toContainText("Даты должности 1");
  await expect(box).toContainText("Файл 1 читается");
  await expect(box.locator(".vrf__diff b").first()).toHaveText("Ish joyi");
  const who = box.locator(".vrf__seller");
  await expect(who).toContainText("Test Advokat");
  await expect(who).toContainText("LGA-7K2Q");
  await expect(who).toContainText("Адвокат");
  await expect(who.getByRole("link", { name: "+998901112233" })).toHaveAttribute("href", "tel:+998901112233");
  expect(await box.innerText()).not.toMatch(/position_1_dates|evidence_1_readable/);
  await shot(page, "review");
  const approve = box.getByRole("radio", { name: /^Подтвердить/ });
  await expect(approve).toBeDisabled();
  for (const g of await box.locator(".vrf__v").all()) await g.getByRole("radio", { name: "Да" }).click();
  await expect(approve).toBeEnabled();
  await box.locator(".vrf__v").last().getByRole("radio", { name: "Нет" }).click();
  await expect(approve).toBeDisabled();
  await box.locator(".vrf__v").last().getByRole("radio", { name: "Не относится" }).click();
  await approve.click();
  await box.getByRole("button", { name: "Подтвердить" }).click();
  await expect.poll(() => decisions.length).toBe(1);
  const d = decisions[0] as { decision: string; checklist: { key: string; verdict: string }[] };
  // Final contract 2026-10-29 §8: the action word.
  expect(d.decision).toBe("approve");
  expect(d.checklist.map((c) => c.verdict)).toEqual(["approved", "approved", "approved", "not_applicable"]);
});

// TSK-659111/100467/365169: a comment on every item; past reviews show who
// decided and each item's verdict; a call starts inside the review room;
// rejecting needs a reason and sends the action word.
test("the operator comments any item, sees who decided before, calls the advocate and rejects with a reason", async ({ page }) => {
  const decisions: unknown[] = [];
  const rooms: string[] = [];
  const routes = reviewRoutes(decisions, rooms) as Record<string, unknown>;
  const detail = routes["/call-center/marketplace/experience/e9"] as Record<string, unknown>;
  routes["/call-center/marketplace/experience/e9"] = {
    ...detail,
    reviews: [{ id: "rv1", decision: "changes_requested", reason: "Avvalgi nusxa o'qilmadi", reviewed_at: "2026-10-20T10:00:00Z", reviewer: { name: "Dilshod Operator" }, checklist: [{ key: "identity_license", verdict: "approved", note: "" }, { key: "file_authenticity", verdict: "rejected", note: "Muhr ko'rinmaydi" }] }],
  };
  let callBody: Record<string, unknown> | null = null;
  routes["POST /secure-chats/room-rev-1/calls"] = (b: unknown) => ((callBody = b as Record<string, unknown>), { id: "call-7", room_id: "room-rev-1", call_type: "video", status: "ringing" });
  await mockBackend(page, await signIn(page, CALL_CENTER, routes as never));
  await page.goto("/ru/admin/call-center?tab=experience");
  await page.getByRole("button", { name: /Test Advokat/ }).click();
  const box = page.locator(".vrf");
  // Every item takes a comment, not only after "No".
  await expect(box.locator(".vrf__note")).toHaveCount(4);
  const past = box.locator(".vrf__past");
  await expect(past).toContainText("Dilshod Operator");
  await expect(past).toContainText("Личность и лицензия");
  await expect(past).toContainText("Файлы подлинные");
  await expect(past).toContainText("Muhr ko'rinmaydi");
  expect(await past.innerText()).not.toMatch(/identity_license|file_authenticity/);
  await shot(page, "review-past");

  // Reject: a reason is required; the item notes go with the decision.
  await box.locator(".vrf__note").first().fill("Litsenziya amal qiladi");
  await box.getByRole("radio", { name: /^Отклонить/ }).click();
  const send = box.getByRole("button", { name: "Отклонить" });
  await expect(send).toBeDisabled();
  await box.getByRole("textbox").last().fill("Hujjatlar boshqa shaxsga tegishli");
  await send.click();
  await expect.poll(() => decisions.length).toBe(1);
  const d = decisions[0] as { decision: string; reason: string; checklist: { key: string; note: string }[] };
  expect(d.decision).toBe("reject");
  expect(d.reason).toBe("Hujjatlar boshqa shaxsga tegishli");
  expect(d.checklist.find((c) => c.key === "identity_license")?.note).toBe("Litsenziya amal qiladi");

  // A call with the advocate, inside LexGo, from the review room.
  await page.goto("/ru/admin/call-center?tab=experience");
  await page.getByRole("button", { name: /Test Advokat/ }).click();
  await box.getByRole("button", { name: "Открыть чат" }).click();
  await expect(box.getByRole("button", { name: "Аудиозвонок" })).toBeVisible();
  await box.getByRole("button", { name: "Видеозвонок" }).click();
  await expect.poll(() => callBody).toMatchObject({ call_type: "video", participant_user_ids: ["u-adv"] });
  await expect(page).toHaveURL(/\/portal\/chat\/room-rev-1\?.*join=call-7/);
});

// Backend answers 2026-10-31 §3.1 / §3.2: a past review names its reviewer
// only by reviewed_by_user_id. The operator sees a name — their own from the
// session, a colleague's from the call-centre user card — or a neutral
// "Reviewer", never the id. Every returned checklist item gates approval,
// even one marked optional.
test("past reviews name the reviewer from the id, else say Reviewer; every checklist item is required", async ({ page }) => {
  const decisions: unknown[] = [];
  const routes = reviewRoutes(decisions, []) as Record<string, unknown>;
  const detail = routes["/call-center/marketplace/experience/e9"] as Record<string, unknown>;
  const COLLEAGUE = "9b1f0e2a-0000-4000-8000-0000000000c1";
  const UNKNOWN = "9b1f0e2a-0000-4000-8000-0000000000ff";
  routes["/call-center/marketplace/experience/e9"] = {
    ...detail,
    checklist: [...(detail.checklist as unknown[]).slice(0, 3), { key: "file_authenticity", label: "Fayllar haqiqiy", hint: "", required: false, label_i18n: { ru: "Файлы подлинные" } }],
    reviews: [
      { id: "rv1", decision: "changes_requested", reason: "", reviewed_at: "2026-10-18T10:00:00Z", reviewed_by_user_id: CALL_CENTER.id, checklist: [] },
      { id: "rv2", decision: "changes_requested", reason: "", reviewed_at: "2026-10-19T10:00:00Z", reviewed_by_user_id: COLLEAGUE, checklist: [] },
      { id: "rv3", decision: "rejected", reason: "", reviewed_at: "2026-10-20T10:00:00Z", reviewed_by_user_id: UNKNOWN, checklist: [] },
    ],
  };
  routes[`/call-center/clients/${COLLEAGUE}`] = { client: { id: COLLEAGUE, full_name: "Dilshod Karimov", phone: "+998901110000", role: "call_center" } };
  await mockBackend(page, await signIn(page, CALL_CENTER, routes as never));
  await page.goto("/ru/admin/call-center?tab=experience");
  await page.getByRole("button", { name: /Test Advokat/ }).click();
  const box = page.locator(".vrf");
  const past = box.locator(".vrf__past");
  await expect(past.locator(".staffp")).toHaveCount(3);
  await expect(past.locator(".staffp").nth(0)).toHaveText(/Test Operator/);
  await expect(past.locator(".staffp").nth(1)).toHaveText(/Dilshod Karimov/);
  await expect(past.locator(".staffp").nth(2)).toHaveText(/Проверяющий/);
  expect(await past.innerText()).not.toMatch(/9b1f0e2a|u-cc/);
  await shots(page, "review-reviewer-names", past);

  // Three of four items ticked, the "optional" one left: approval stays shut.
  const approve = box.getByRole("radio", { name: /^Подтвердить/ });
  const groups = await box.locator(".vrf__v").all();
  expect(groups).toHaveLength(4);
  for (const g of groups.slice(0, 3)) await g.getByRole("radio", { name: "Да" }).click();
  await expect(approve).toBeDisabled();
  await groups[3].getByRole("radio", { name: "Да" }).click();
  await expect(approve).toBeEnabled();
});

// TSK-365169: once the operator closes the review chat, the advocate reads it
// without a composer.
test("the advocate reads a closed review chat without a composer", async ({ page }) => {
  await mockBackend(
    page,
    await signIn(page, ADVOCATE, {
      "/secure-chats": { items: [{ id: "room-rev-1", title: "Tajriba tekshiruvi", read_only: true, status: "read_only", participants: [{ user_id: ADVOCATE.id }, { user_id: CALL_CENTER.id, name: "Dilshod Operator" }] }] },
      "/secure-chats/room-rev-1": { id: "room-rev-1", title: "Tajriba tekshiruvi", read_only: true, status: "read_only", participants: [{ user_id: ADVOCATE.id }, { user_id: CALL_CENTER.id, name: "Dilshod Operator" }] },
      "/secure-chats/room-rev-1/messages": { messages: [{ id: "m1", sender_user_id: CALL_CENTER.id, message_type: "text", filtered_content: "Buyruq nusxasini yuklang", created_at: "2026-10-28T10:00:00Z" }] },
    }),
  );
  await page.goto("/uz/portal/chat/room-rev-1");
  await expect(page.getByText("Buyruq nusxasini yuklang")).toBeVisible();
  await expect(page.getByText(/Bu chat yopilgan/)).toBeVisible();
  await expect(page.locator("textarea, [contenteditable=true]").filter({ visible: true })).toHaveCount(0);
});

test("asking for changes needs a reason; the review chat opens and only the operator closes it", async ({ page }) => {
  const decisions: unknown[] = [];
  const rooms: string[] = [];
  await mockBackend(page, await signIn(page, CALL_CENTER, reviewRoutes(decisions, rooms)));
  await page.goto("/ru/admin/call-center?tab=experience");
  await page.getByRole("button", { name: /Test Advokat/ }).click();
  const box = page.locator(".vrf");
  await box.getByRole("button", { name: "Открыть чат" }).click();
  await expect(box.locator(".vrf__room")).toContainText("Чат открыт");
  await expect(box.getByRole("link", { name: "Перейти в чат" })).toHaveAttribute("href", /room-rev-1/);
  await box.getByRole("button", { name: "Закрыть чат" }).click();
  await expect(box.locator(".vrf__room")).toContainText("Чат закрыт");
  await expect(box.getByRole("link", { name: "Посмотреть историю" })).toBeVisible();
  expect(rooms).toEqual(["open", "close"]);

  await box.getByRole("radio", { name: /^Запросить правки/ }).click();
  const send = box.getByRole("button", { name: "Вернуть на правки" });
  await expect(send).toBeDisabled();
  await box.getByRole("textbox").last().fill("Iltimos, buyruq nusxasini yuklang");
  await expect(send).toBeEnabled();
  await send.click();
  await expect.poll(() => decisions.length).toBe(1);
  expect(decisions[0]).toMatchObject({ decision: "changes_requested", reason: "Iltimos, buyruq nusxasini yuklang" });
});

// TSK-712239/874927: a record sent back for changes shows its status and the
// operator's comment; the fix is a new revision of the latest record; the
// advocate reads the record's history (versions and decisions).
test("a record sent back for changes shows the comment, is fixed as a new revision and has a history", async ({ page }) => {
  let sent: Record<string, unknown> | null = null;
  const v1 = rec({ id: "e1", root_id: "r1", status: "approved", version: 1, years: 6, evidence: [{ id: "ev0", file_name: "buyruq.pdf" }] });
  const v2 = rec({ id: "e5", root_id: "r1", source_id: "e1", status: "changes_requested", version: 2, workplace: "Adliya boshqarmasi", rejection_reason: "Buyruq nusxasi o'qilmaydi", evidence: [{ id: "ev5", file_name: "buyruq-2.pdf" }] });
  await mockBackend(
    page,
    await signIn(page, ADVOCATE, {
      "/lawyers/me": ME,
      "/service-categories": CATS,
      "/marketplace/me/achievements": { items: [] },
      "/marketplace/me/experience": { items: [], groups: [{ root_id: "r1", current: v1, pending_revision: null, latest: v2, revision_count: 2 }] },
      "/marketplace/me/experience/e5/history": {
        items: [v1, v2],
        reviews: [
          { id: "rv1", decision: "approved", reason: "", reviewed_at: "2026-10-10T09:00:00Z", reviewer: { name: "Dilshod Operator" }, checklist: [] },
          { id: "rv2", decision: "changes_requested", reason: "Buyruq nusxasi o'qilmaydi", reviewed_at: "2026-10-28T09:00:00Z", reviewer: { name: "Dilshod Operator" }, checklist: [] },
        ],
      },
      "POST /marketplace/me/experience": (b: unknown) => ((sent = b as Record<string, unknown>), { id: "e6", status: "pending_review" }),
    }),
  );
  await page.goto("/ru/portal/advocate/profile");
  await page.getByRole("tab").nth(1).click();
  const card = page.locator(".exp:not(.ach):not(.exp--pre):not(.prc) .exp__card").first();
  await expect(card.locator(".exp__chip").filter({ hasText: "Нужна доработка" })).toBeVisible();
  await expect(card).toContainText("Комментарий оператора: Buyruq nusxasi o'qilmaydi");
  // The approved revision keeps counting meanwhile.
  await expect(card).toContainText("Подтверждён · 6 лет");
  expect(await card.innerText()).not.toMatch(/Другой статус|changes_requested/);
  await shot(page, "changes-requested");

  await card.getByRole("button", { name: "История" }).click();
  const hist = page.getByRole("dialog", { name: "История записи" });
  await expect(hist).toContainText("Версия 1");
  await expect(hist).toContainText("Версия 2");
  await expect(hist.locator(".exh__list").last()).toContainText("Нужна доработка");
  await expect(hist).toContainText("Buyruq nusxasi o'qilmaydi");
  await expect(hist).toContainText("Dilshod Operator");
  await hist.getByRole("button", { name: /Закрыть|Close|Yopish/ }).first().click();

  await card.getByRole("button", { name: "Исправить и отправить снова" }).click();
  const form = page.getByRole("dialog", { name: /Изменить опыт|опыт/ });
  await form.getByLabel("Описание опыта").fill("Oilaviy nizolar bo'yicha 40 dan ortiq ish, buyruq nusxasi qayta yuklandi");
  await form.getByRole("button", { name: "Отправить на проверку" }).click();
  await expect.poll(() => sent).not.toBeNull();
  // A revision names the latest record (contract 2026-10-29 §3).
  expect(sent).toMatchObject({ source_id: "e5", workplace: "Adliya boshqarmasi", evidence_ids: ["ev5"] });
});

// TSK-920636: several files at once; a file over 20 MB never leaves the
// page; the backend's file codes (answers 2026-10-31 §3.3) read in words.
test("experience evidence: several files, the 20 MB limit and the backend's file codes", async ({ page }) => {
  let uploads = 0;
  await mockBackend(
    page,
    await signIn(page, ADVOCATE, {
      "/lawyers/me": ME,
      "/service-categories": CATS,
      "/marketplace/me/achievements": { items: [] },
      "/marketplace/me/experience": { items: [], groups: [] },
      "POST /marketplace/me/experience/evidence": () => (++uploads === 3 ? { status: 415, json: { detail: { code: "experience_evidence_type_not_allowed" } } } : { id: `ev${uploads}`, file_name: `fayl-${uploads}.pdf`, mime_type: "application/pdf", size: 10 }),
    }),
  );
  await page.goto("/ru/portal/advocate/profile");
  await page.getByRole("tab").nth(1).click();
  const panel = page.locator(".exp:not(.ach):not(.exp--pre):not(.prc)");
  await panel.getByRole("button", { name: "Добавить опыт" }).first().click();
  const form = page.getByRole("dialog", { name: "Новый опыт" });
  const input = form.locator('input[type="file"]');
  await input.setInputFiles([
    { name: "buyruq.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") },
    { name: "mehnat.png", mimeType: "image/png", buffer: Buffer.from("png") },
  ]);
  await expect(form).toContainText("fayl-1.pdf");
  await expect(form).toContainText("fayl-2.pdf");
  // 21 MB: refused here, nothing is sent.
  await input.setInputFiles({ name: "katta.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(21 * 1024 * 1024) });
  await expect(page.getByText("«katta.pdf» больше 20 МБ.")).toBeVisible();
  expect(uploads).toBe(2);
  // The backend refuses the type: its code reads in words.
  await input.setInputFiles({ name: "skan.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") });
  await expect(page.getByText("Такой тип файла не принимается. Загрузите PDF, JPEG, PNG, WebP, DOC или DOCX.").first()).toBeVisible();
  expect(await form.innerText()).not.toMatch(/experience_evidence_type_not_allowed/);
});

// Backend answers 2026-10-31 §3.3 / §6.3 on a real screen: the file rules
// are checked before anything is sent (accept list, type, 20 MB), and every
// shape of a refusal reads in words — an object detail, a plain string code,
// a plain sentence, and an unknown code (the generic message, never the
// code). There is no overlap check: two workplaces may run in parallel.
test("experience evidence and save: client-side file rules and every shape of a backend refusal", async ({ page }) => {
  const uploadAnswers: { status: number; json: unknown }[] = [
    { status: 413, json: { detail: "experience_evidence_too_large" } },
    { status: 415, json: { detail: { code: "experience_evidence_type_not_allowed", message: "Fayl turi ruxsat etilmagan" } } },
    { status: 400, json: { detail: { code: "evidence_storage_quota_spent_x" } } },
  ];
  const saveAnswers: { status: number; json: unknown }[] = [
    { status: 422, json: { detail: { code: "experience_future_date", field: "positions" } } },
    { status: 422, json: { detail: { code: "subcategory_category_mismatch" } } },
    { status: 422, json: { detail: [{ loc: ["body", "positions", 0, "ended_at"], msg: "Value error, experience_dates_invalid", type: "value_error" }] } },
    { status: 409, json: { detail: "Bu tajriba allaqachon tekshiruvda" } },
  ];
  let uploads = 0;
  let saves = 0;
  await mockBackend(
    page,
    await signIn(page, ADVOCATE, {
      "/lawyers/me": ME,
      "/service-categories": CATS,
      "/marketplace/me/achievements": { items: [] },
      // A current job at another workplace over the same months: allowed.
      "/marketplace/me/experience": { items: [], groups: [{ root_id: "r1", current: rec({ id: "e1", root_id: "r1", status: "approved", version: 1 }), pending_revision: null, latest: rec({ id: "e1", root_id: "r1", status: "approved", version: 1 }), revision_count: 1 }] },
      "POST /marketplace/me/experience/evidence": () => (uploads++, uploadAnswers.shift() ?? { id: "ev9", file_name: "buyruq.pdf", mime_type: "application/pdf", size: 10 }),
      "POST /marketplace/me/experience": () => (saves++, saveAnswers.shift() ?? { id: "e9", status: "pending_review" }),
    }),
  );
  await page.goto("/ru/portal/advocate/profile");
  await page.getByRole("tab").nth(1).click();
  const panel = page.locator(".exp:not(.ach):not(.exp--pre):not(.prc)");
  await panel.getByRole("button", { name: "Добавить опыт" }).first().click();
  const form = page.getByRole("dialog", { name: "Новый опыт" });
  const input = form.locator('input[type="file"]');
  const accept = (await input.getAttribute("accept")) ?? "";
  for (const x of ["application/pdf", "image/jpeg", "image/png", "image/webp", "application/msword", ".docx", ".doc"]) expect(accept).toContain(x);
  await expect(form).toContainText("PDF, JPG, PNG, WEBP, DOC, DOCX · до 20 МБ");

  // Client side: the wrong type and an oversized file never leave the page.
  await input.setInputFiles({ name: "rasm.gif", mimeType: "image/gif", buffer: Buffer.from("GIF89a") });
  await expect(form.getByText(/«rasm\.gif» — такой тип файла не принимается/)).toBeVisible();
  await input.setInputFiles({ name: "katta.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: Buffer.alloc(20 * 1024 * 1024 + 1) });
  await expect(form.getByText("«katta.docx» больше 20 МБ.")).toBeVisible();
  expect(uploads).toBe(0);
  await shots(page, "experience-file-too-large", form.locator(".exp__drop"));

  // Server side: 413 as a plain string code, 415 as an object, an unknown code.
  const pdf = { name: "buyruq.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") };
  await input.setInputFiles(pdf);
  await expect(form.getByText("Файл больше 20 МБ. Выберите файл поменьше.")).toBeVisible();
  await input.setInputFiles(pdf);
  await expect(form.getByText("Такой тип файла не принимается. Загрузите PDF, JPEG, PNG, WebP, DOC или DOCX.")).toBeVisible();
  await shots(page, "experience-server-415", form.locator(".exp__drop"));
  await input.setInputFiles(pdf);
  await expect(form.getByText("Произошла ошибка. Попробуйте ещё раз.")).toBeVisible();
  await input.setInputFiles(pdf);
  await expect(form).toContainText("buyruq.pdf");
  expect(uploads).toBe(4);

  // Fill the record: a period over the same months as the current job.
  await form.getByRole("button", { name: /Категория/ }).click();
  await page.getByRole("listbox").getByRole("option").first().click();
  await form.getByLabel("Место работы").fill("Ikkinchi ish joyi");
  await form.getByLabel("Должность", { exact: true }).first().fill("Yurist");
  await form.getByRole("combobox", { name: "Должность 1: Дата начала" }).fill("01.05.2019");
  await form.getByRole("combobox", { name: "Должность 1: Дата начала" }).press("Tab");
  await form.getByLabel("Описание опыта").fill("Parallel ish: shartnoma nizolari bo'yicha maslahatlar va hujjatlar");
  // No overlap check here: the record goes to the server.
  // (the form only says parallel periods never count twice).
  await expect(page.getByRole("alert").filter({ hasText: /пересека/i })).toHaveCount(0);
  const send = form.getByRole("button", { name: "Отправить на проверку" });
  await send.click();
  await expect(form.getByText("Дата не может быть в будущем")).toBeVisible();
  await send.click();
  await expect(form.getByText("Эту подкатегорию нельзя выбрать. Выберите подкатегорию заново.")).toBeVisible();
  await send.click();
  // A FastAPI list detail carrying the code.
  await expect(form.getByText("Неверные даты").first()).toBeVisible();
  await send.click();
  // A plain sentence is shown as the server wrote it.
  await expect(form.getByText("Bu tajriba allaqachon tekshiruvda")).toBeVisible();
  await shots(page, "experience-server-sentence", form.getByText("Bu tajriba allaqachon tekshiruvda"));
  await send.click();
  await expect.poll(() => saves).toBe(5);
  expect(await page.locator("body").innerText()).not.toMatch(/experience_|subcategory_category|evidence_storage|Value error/);
});

// TSK-712239 / 920636 / 365169: evidence downloads only through the
// signed-in request (never a public link); what verified experience gives
// is said; a review reaches the lawyer live, once.
test("evidence downloads signed in; a review reaches the lawyer live", async ({ page }) => {
  let lists = 0;
  const v1 = rec({ id: "e1", root_id: "r1", status: "pending_review", version: 1, evidence: [{ id: "ev0", file_name: "buyruq.pdf" }] });
  const mock = await mockBackend(
    page,
    await signIn(page, ADVOCATE, {
      "/lawyers/me": ME,
      "/service-categories": CATS,
      "/marketplace/me/achievements": { items: [] },
      "/marketplace/me/experience": () => (lists++, { items: [], groups: [{ root_id: "r1", current: null, pending_revision: null, latest: v1, revision_count: 1 }] }),
      "/marketplace/experience/evidence/ev0": { ok: true },
    }),
  );
  await page.goto("/ru/portal/advocate/profile");
  await page.getByRole("tab").nth(1).click();
  const panel = page.locator(".exp:not(.ach):not(.exp--pre):not(.prc)");
  const card = panel.locator(".exp__card").first();
  await expect(card).toContainText("buyruq.pdf");
  await expect(panel.locator('a[href*="/evidence/"]')).toHaveCount(0);
  await card.getByRole("button", { name: /buyruq\.pdf/ }).click();
  await expect.poll(() => mock.calls.filter((c) => c.path === "/marketplace/experience/evidence/ev0").length).toBe(1);
  const dl = mock.calls.find((c) => c.path === "/marketplace/experience/evidence/ev0");
  expect(dl?.headers.authorization).toBe("Bearer test-token");

  await panel.getByRole("button", { name: "Добавить опыт" }).first().click();
  const form = page.getByRole("dialog", { name: "Новый опыт" });
  await expect(form).toContainText("Подтверждённый опыт повышает доверие к профилю, подбор клиентов, ваш ценовой потолок и рейтинг.");
  await expect(form).toContainText("Ваш опыт будет проверен Tezkor Himoya.");
  await expect(form.getByLabel("Описание опыта")).toHaveAttribute("placeholder", /^Например: /);
  await form.getByRole("button", { name: /Закрыть|Отмена/ }).first().click();

  const before = lists;
  await mock.push({ event: "marketplace.experience_reviewed", experience_kind: "experience" });
  await expect(page.getByText("По вашему опыту принято решение.").first()).toBeVisible();
  await expect.poll(() => lists).toBeGreaterThan(before);
});

// Final contract 2026-10-29 §2: the config with the backend's labels.
const L = (uz: string, ru: string, en: string) => ({ label: uz, title: uz, label_i18n: { uz_latn: uz, ru, en } });
const ACH_CONFIG = {
  process_stages: [
    { value: "pre_investigation", ...L("Tergovga qadar tekshiruv", "Доследственная проверка", "Pre-investigation review") },
    { value: "inquiry", ...L("Surishtiruv", "Дознание", "Inquiry") },
    { value: "preliminary_investigation", ...L("Dastlabki tergov", "Предварительное следствие", "Preliminary investigation") },
    { value: "court", ...L("Sud jarayoni", "Судебный процесс", "Court proceedings") },
  ],
  result_scopes: [
    { value: "full", ...L("To‘liq ijobiy natija", "Полный положительный результат", "Full positive result") },
    { value: "partial", ...L("Qisman ijobiy natija", "Частичный положительный результат", "Partial positive result") },
  ],
  evidence: { required: true, min_files: 1, max_files: 20, max_file_size_bytes: 20971520, allowed_mime_types: ["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "image/jpeg", "image/png"], allowed_extensions: [".docx", ".jpg", ".pdf", ".png"] },
  description: { min_length: 5, max_length: 5000 },
  warning: "Faqat haqiqiy va o'zingizga tegishli hujjatlarni yuklang.",
  warning_i18n: { uz_latn: "Faqat haqiqiy va o'zingizga tegishli hujjatlarni yuklang.", ru: "Загружайте только подлинные документы, относящиеся к вам.", en: "Upload only genuine documents of your own." },
  public_fields: ["process_stage", "result_scope", "category", "year", "public_description", "lexgo_verified"],
  workflow: ["evidence_upload", "submission", "ai_advisory_analysis", "operator_review", "public_profile"],
};
const ach = (extra: Record<string, unknown>) => ({ process_stage: "court", result_scope: "full", category_id: "c1", category_title: "Оила ва никоҳ", achieved_at: "2025-12-20", description: "Sud bosqichida to'liq oqlov hukmi", public_description: "", version: 1, evidence: [], ai_analysis_status: "completed", rejection_reason: "", ...extra });
const group = (a: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ root_id: a.root_id, current: a.status === "approved" ? a : null, pending_revision: null, latest: a, revision_count: 1, ...extra });

test("an advocate adds an achievement from the backend's config", async ({ page }) => {
  let sent: Record<string, unknown> | null = null;
  const a1 = ach({ id: "a1", root_id: "a1", status: "approved" });
  const a3 = ach({ id: "a3", root_id: "a3", status: "changes_requested", process_stage: "inquiry", result_scope: "partial", rejection_reason: "Qaror nusxasi o'qilmaydi" });
  await mockBackend(
    page,
    await signIn(page, ADVOCATE, {
      "/lawyers/me": ME,
      "/service-categories": CATS,
      "/marketplace/me/experience": { items: [], groups: [] },
      "/marketplace/me/achievements/config": ACH_CONFIG,
      "/marketplace/me/achievements": { items: [], groups: [group(a1), group(a3)], total: 2, total_records: 2, count: 2, limit: 50, offset: 0, has_more: false },
      "POST /marketplace/me/achievements/evidence": { status: 201, json: { id: "av1", file_name: "qaror.pdf", mime_type: "application/pdf", size: 8, download_url: "/marketplace/achievements/evidence/av1" } },
      "POST /marketplace/me/achievements": (b: unknown) => ((sent = b as Record<string, unknown>), { status: 201, json: { id: "a2", status: "ai_analysis_pending" } }),
    }),
  );
  await page.goto("/ru/portal/advocate/profile");
  await page.getByRole("tab").nth(1).click();
  const panel = page.locator(".ach");
  // The backend's own labels in the page's language.
  await expect(panel).toContainText("Судебный процесс");
  await expect(panel).toContainText("Полный положительный результат");
  await expect(panel).toContainText("Нужна доработка");
  await expect(panel).toContainText("Комментарий оператора: Qaror nusxasi o'qilmaydi");
  // Calm cards: one status badge, no version or "not public" chips.
  await expect(panel.locator(".ach__card").first().locator(".exp__chip")).toHaveCount(1);
  // The workflow track, every step with its icon; the approved one is done.
  await expect(panel.locator(".ach__track").first().locator("li")).toHaveCount(5);
  await expect(panel.locator(".ach__track").first().locator("li i svg")).toHaveCount(5);
  // Never the price, never a raw key.
  expect(await panel.innerText()).not.toMatch(/цена|цены|ценообраз|стоимост|court|changes_requested|ai_analysis|operator_review/i);
  await panel.getByRole("button", { name: "Добавить достижение" }).first().click();
  const form = page.getByRole("dialog", { name: "Новое достижение" });
  // One short intro: what counts (the four stages, examples), the promise
  // (rating, no personal data — never the price) and the advisory check.
  const intro = form.locator(".ach__intro");
  await expect(intro).toContainText("доследственной проверке, дознании, предварительном следствии или в суде");
  await expect(intro).toContainText("оправдательный приговор");
  await expect(intro).toContainText("без персональных данных и положительно повлияет на ваш рейтинг");
  await expect(intro).toContainText("только рекомендация");
  // Three numbered steps: stage and result, explanation, basis document.
  await expect(form.locator(".ach__stepn")).toHaveText(["1", "2", "3"]);
  await expect(form.locator(".exp__legend b")).toHaveText(["1Стадия и результат", "2Пояснение", "3Документ-основание"]);
  await expect(form).toContainText("Результат должен быть отражён в решении государственного органа или в судебном документе — иначе достижение не засчитывается.");
  expect(await form.innerText()).not.toMatch(/цена|цены|стоимост/i);
  await expect(form.locator("select, input[type=date], input[type=checkbox]")).toHaveCount(0);
  // Exactly the config's four stages and two results; no court-instance field.
  await expect(form.locator(".ach__type")).toHaveCount(4);
  await expect(form.locator(".ach__res")).toHaveCount(2);
  await expect(form.getByText(/инстанц/i)).toHaveCount(0);
  await form.getByRole("radio", { name: /Судебный процесс/ }).click();
  await form.getByRole("radio", { name: "Частичный положительный результат" }).click();
  await form.getByRole("button", { name: /Категория услуг/ }).click();
  await page.getByRole("listbox").getByRole("option").nth(1).click();
  await form.getByRole("combobox", { name: "Дата результата" }).fill("15.03.2026");
  await form.getByRole("combobox", { name: "Дата результата" }).press("Tab");
  await form.getByLabel(/Опишите, в чём именно, в каком вопросе и при каких обстоятельствах/).fill("Apellyatsiyada jazo yengillashtirildi");
  // A file the config refuses never leaves the page; a good one uploads.
  await form.locator('input[type="file"]').setInputFiles({ name: "video.mp4", mimeType: "video/mp4", buffer: Buffer.from("x") });
  await expect(form.locator(".ach__files li[data-state=error]")).toContainText("Такой тип файла не принимается");
  await form.locator(".ach__files li[data-state=error]").getByRole("button").click();
  await form.locator('input[type="file"]').setInputFiles({ name: "qaror.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") });
  await expect(form.locator(".ach__files li[data-state=done]")).toContainText("qaror.pdf");
  // Right above the send button: this backend text names neither fake
  // documents nor the AI check, so the owner's warning is shown instead.
  await expect(page.locator(".amodal__f .ach__warn")).toHaveText(/поддельных или искусственно созданных документов.*искусственного интеллекта/);
  await shot(page, "achievement-form");
  await page.locator(".amodal__f").getByRole("button", { name: "Отправить на проверку" }).click();
  await expect.poll(() => sent).not.toBeNull();
  expect(sent).toEqual({ source_id: null, process_stage: "court", result_scope: "partial", category_id: "c2", achieved_at: "2026-03-15", description: "Apellyatsiyada jazo yengillashtirildi", evidence_ids: ["av1"] });
});

// Backend answers 2026-10-31 §3.6 / §6.2: one stage, one result (full or
// partial), a category, a date from the handmade picker, a description and
// at least one file — even when the config asks for none. There is no
// achievement-type selector, and the section is for advocates only.
test("an achievement needs a stage, a result, a date and a file; no type selector; advocates only", async ({ page }) => {
  let posts = 0;
  const loose = { ...ACH_CONFIG, evidence: { ...ACH_CONFIG.evidence, required: false, min_files: 0 } };
  await mockBackend(
    page,
    await signIn(page, ADVOCATE, {
      "/lawyers/me": ME,
      "/service-categories": CATS,
      "/marketplace/me/experience": { items: [], groups: [] },
      "/marketplace/me/achievements/config": loose,
      "/marketplace/me/achievements": { items: [], groups: [], total: 0, total_records: 0, count: 0, limit: 50, offset: 0, has_more: false },
      "POST /marketplace/me/achievements/evidence": { status: 201, json: { id: "av1", file_name: "hukm.pdf", mime_type: "application/pdf", size: 8, download_url: "/marketplace/achievements/evidence/av1" } },
      "POST /marketplace/me/achievements": () => (posts++, { status: 201, json: { id: "a2", status: "ai_analysis_pending" } }),
    }),
  );
  await page.goto("/ru/portal/advocate/profile");
  await page.getByRole("tab").nth(1).click();
  const panel = page.locator(".ach");
  await panel.getByRole("button", { name: "Добавить достижение" }).first().click();
  const form = page.getByRole("dialog", { name: "Новое достижение" });
  // No type selector of any kind: the stage is the only choice of "what".
  await expect(form.getByText(/Тип достижения|Вид достижения|награда|сертификат|научн|медиац/i)).toHaveCount(0);
  await expect(form.locator("select, input[type=date]")).toHaveCount(0);
  await expect(form.getByRole("radiogroup")).toHaveCount(2);
  const send = page.locator(".amodal__f").getByRole("button", { name: "Отправить на проверку" });
  const issue = page.locator(".amodal__f .exp__issue");
  await send.click();
  await expect(issue).toHaveText("Выберите стадию дела.");
  await form.getByRole("radio", { name: /Дознание/ }).click();
  await send.click();
  await expect(issue).toHaveText("Выберите степень результата.");
  await form.getByRole("radio", { name: "Полный положительный результат" }).click();
  await send.click();
  await expect(issue).toHaveText("Выберите категорию.");
  await form.getByRole("button", { name: /Категория услуг/ }).click();
  await page.getByRole("listbox").getByRole("option").first().click();
  await send.click();
  await expect(issue).toHaveText("Выберите дату (не в будущем).");
  await form.getByRole("combobox", { name: "Дата результата" }).fill("02.02.2026");
  await form.getByRole("combobox", { name: "Дата результата" }).press("Tab");
  await form.getByLabel(/Опишите, в чём именно, в каком вопросе и при каких обстоятельствах/).fill("Dalil yetarli emasligi sababli ish tugatildi");
  await send.click();
  // The config allows none, but one file is always needed.
  await expect(issue).toHaveText(/Загрузите хотя бы 1 файл/);
  await shots(page, "achievement-file-required", issue);
  expect(posts).toBe(0);
  await form.locator('input[type="file"]').setInputFiles({ name: "hukm.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") });
  await expect(form.locator(".ach__files li[data-state=done]")).toContainText("hukm.pdf");
  await send.click();
  await expect.poll(() => posts).toBe(1);
});

test("a lawyer (not an advocate) has no achievements section", async ({ page }) => {
  const LAWYER = { id: "u-law", name: "Test Yurist", phone: "+998900000007", role: "lawyer" as const, backendRole: "yurist" };
  await mockBackend(
    page,
    await signIn(page, LAWYER, {
      "/lawyers/me": ME,
      "/service-categories": CATS,
      "/marketplace/me/experience": { items: [], groups: [] },
      "/marketplace/me/achievements/config": ACH_CONFIG,
      "/marketplace/me/achievements": { items: [], groups: [] },
    }),
  );
  await page.goto("/ru/portal/lawyer/profile");
  await page.getByRole("tab").nth(1).click();
  await expect(page.locator(".exp").first()).toBeVisible();
  await expect(page.locator(".ach")).toHaveCount(0);
});

// TSK-493303: a new version of an approved achievement names its source;
// a decision on it reaches the advocate live.
test("an approved achievement is revised as a new version; a decision arrives live", async ({ page }) => {
  let sent: Record<string, unknown> | null = null;
  const a1 = ach({ id: "a1", root_id: "a1", status: "approved", evidence: [{ id: "av0", file_name: "hukm.pdf", mime_type: "application/pdf", size: 8 }] });
  const mock = await mockBackend(
    page,
    await signIn(page, ADVOCATE, {
      "/lawyers/me": ME,
      "/service-categories": CATS,
      "/marketplace/me/experience": { items: [], groups: [] },
      "/marketplace/me/achievements/config": ACH_CONFIG,
      "/marketplace/me/achievements": { items: [], groups: [group(a1)], total: 1, total_records: 1, count: 1, limit: 50, offset: 0, has_more: false },
      "POST /marketplace/me/achievements": (b: unknown) => ((sent = b as Record<string, unknown>), { status: 201, json: { id: "a4", status: "ai_analysis_pending" } }),
    }),
  );
  await page.goto("/ru/portal/advocate/profile");
  await page.getByRole("tab").nth(1).click();
  const panel = page.locator(".ach");
  await panel.locator(".ach__card").first().getByRole("button", { name: "Создать новую версию" }).click();
  const form = page.getByRole("dialog", { name: "Новая версия достижения" });
  await expect(form).toBeVisible();
  await form.getByLabel(/Опишите, в чём именно, в каком вопросе и при каких обстоятельствах/).fill("Sud bosqichida to'liq oqlov hukmi, apellyatsiyada kuchda qoldi");
  await page.locator(".amodal__f").getByRole("button", { name: "Отправить на проверку" }).click();
  await expect.poll(() => sent).not.toBeNull();
  expect(sent).toMatchObject({ source_id: "a1", process_stage: "court", result_scope: "full", evidence_ids: ["av0"] });

  await mock.push({ event: "marketplace.achievement_reviewed", achievement_id: "a4" });
  await expect(page.getByText("По вашему достижению принято решение.").first()).toBeVisible();
});

const CHECKS = [
  ["type_and_date", "Turi va sanasi", "Тип и дата"],
  ["evidence_supports_claim", "Dalillar ma’lumotni tasdiqlaydi", "Доказательства подтверждают сведения"],
  ["category_relevance", "Kategoriyaga mosligi", "Соответствие категории"],
  ["public_confidentiality", "Ommaviy matnda maxfiylik", "Конфиденциальность публичного текста"],
  ["authenticity", "Hujjat haqiqiyligi", "Подлинность документа"],
  ["verifier_conclusion", "Tekshiruvchi xulosasi", "Заключение проверяющего"],
].map(([key, uz, ru]) => ({ key, label: uz, hint: uz, label_i18n: { uz_latn: uz, ru } }));
const ccAch = (decided: unknown[], record: Record<string, unknown>, ai: Record<string, unknown>) => ({
  "/service-categories": CATS,
  "/call-center/marketplace/achievements": { items: [{ ...record, seller: { id: "u-adv", lexgo_id: "LGA-7K2Q", name: "Test Advokat", phone: "+998901112233", role: "advokat", account_status: "active" }, submitted_at: "2026-10-28T08:00:00Z" }], total: 1, count: 1, limit: 50, offset: 0, has_more: false },
  "/call-center/marketplace/achievements/a2": {
    record: { ...record, evidence: [{ id: "av1", file_name: "qaror.pdf", download_url: "/marketplace/achievements/evidence/av1" }] },
    seller: { id: "u-adv", name: "Test Advokat", phone: "+998901112233", lexgo_id: "LGA-7K2Q", role: "advokat", account_status: "active" },
    previous_approved_revision: null,
    diff: [],
    history: [],
    reviews: [],
    ai_analysis: ai,
    risk_catalog: [{ code: "date_mismatch", label: "Sana mos emas", label_i18n: { uz_latn: "Sana mos emas", ru: "Дата не совпадает" } }],
    checklist_keys: CHECKS.map((c) => c.key),
    checklist: CHECKS,
    communication: {},
    ai_advisory_only: true,
    final_decision_by: "operator",
  },
  "POST /call-center/marketplace/achievements/a2/review": (b: unknown) => (decided.push(b), { status: "approved" }),
});
const AI = { status: "completed", analysis_type: "achievement", document_readable: true, claim_supported: true, stage_matches: true, result_scope_matches: false, authenticity_confidence: 0.82, manipulation_risk: 0.04, ai_generated_risk: 0.4, risk_level: "medium", risk_codes: ["date_mismatch", "code_without_label"], risk_items: [], signature_detection: { signature: true, seal: false, electronic_signature: false }, pii_detected: ["phone"], operator_notes: ["Sanani qaror bilan solishtiring"], extracted_fields: {}, final_decision: "operator_required", reason: "" };

test("the call center weighs the risk indicators and approves with a safe public text", async ({ page }) => {
  const decided: unknown[] = [];
  const record = { id: "a2", root_id: "r2", status: "pending_review", process_stage: "court", process_stage_label: "Sud jarayoni", process_stage_label_i18n: { uz_latn: "Sud jarayoni", ru: "Судебный процесс" }, result_scope: "partial", result_scope_label: "Qisman ijobiy natija", result_scope_label_i18n: { uz_latn: "Qisman ijobiy natija", ru: "Частичный положительный результат" }, category_id: "c1", category_title: "Оила ва никоҳ", achieved_at: "2026-03-15", description: "Apellyatsiyada jazo yengillashtirildi", version: 1 };
  await mockBackend(page, await signIn(page, CALL_CENTER, ccAch(decided, record, AI)));
  await page.goto("/ru/admin/call-center?tab=achievements");
  await page.getByRole("button", { name: /Test Advokat/ }).click();
  const box = page.locator(".vrf");
  await expect(box.locator(".vrf__facts")).toContainText("Судебный процесс");
  const risk = box.locator(".vrf__ai");
  await expect(risk).toContainText("Индикаторы риска");
  await expect(risk).toContainText("не вердикт");
  // A risk shows with the backend's label; a code without one is left out.
  await expect(risk.locator(".vrf__codes li")).toHaveText(["Дата не совпадает"]);
  await expect(risk).toContainText("82%");
  await expect(risk).toContainText("40%");
  // The backend's checklist labels.
  await expect(box).toContainText("Доказательства подтверждают сведения");
  expect(await box.innerText()).not.toMatch(/date_mismatch|code_without_label|type_and_date|evidence_supports_claim|pending_review|phone/);
  await shot(page, "achievement-review");
  for (const g of await box.locator(".vrf__v").all()) await g.getByRole("radio", { name: "Да" }).click();
  await box.getByRole("radio", { name: /^Подтвердить/ }).click();
  const send = box.getByRole("button", { name: "Подтвердить" });
  // No safe public text, no approval.
  await expect(send).toBeDisabled();
  await box.locator(".vrf__public textarea").fill("Sud bosqichida jazo yengillashtirildi");
  await expect(send).toBeEnabled();
  await send.click();
  await expect.poll(() => decided.length).toBe(1);
  expect(decided[0]).toEqual({
    decision: "approve",
    reason: "",
    public_description: "Sud bosqichida jazo yengillashtirildi",
    checklist: CHECKS.map((c) => ({ key: c.key, verdict: "approved", note: "" })),
  });
});

test("no decision while the software is still reading the files", async ({ page }) => {
  const record = { id: "a2", root_id: "r2", status: "ai_analysis_pending", process_stage: "inquiry", result_scope: "full", category_id: "c1", achieved_at: "2026-03-15", description: "Ish to'xtatildi", version: 1 };
  await mockBackend(page, await signIn(page, CALL_CENTER, ccAch([], record, { ...AI, status: "processing" })));
  await page.goto("/ru/admin/call-center?tab=achievements");
  await page.getByRole("button", { name: /Test Advokat/ }).click();
  const box = page.locator(".vrf");
  await expect(box.locator(".vrf__blocked")).toContainText("ещё проверяются программой");
  for (const d of ["Подтвердить", "Запросить правки", "Отклонить"]) await expect(box.getByRole("radio", { name: new RegExp(`^${d}`) })).toBeDisabled();
});

test("the public profile shows the operator-approved text only, never the private one", async ({ page }) => {
  await mockBackend(page, {
    "/marketplace/lawyers": { items: [{ user_id: "u-adv", name: "Test Advokat", seller_type: "advokat", is_verified: true }], total: 1 },
    "/marketplace/lawyers/u-adv": { user_id: "u-adv", name: "Test Advokat", seller_type: "advokat", rating: 4.8, reviews_count: 3, is_verified: true },
    "/marketplace/lawyers/u-adv/services": { items: [] },
    "/marketplace/lawyers/u-adv/achievements": { items: [{ id: "a1", process_stage: "court", process_stage_label: "Sud jarayoni", process_stage_label_i18n: { uz_latn: "Sud jarayoni", ru: "Судебный процесс" }, result_scope: "full", result_scope_label: "To'liq ijobiy natija", result_scope_label_i18n: { uz_latn: "To'liq ijobiy natija", ru: "Полный положительный результат" }, category_id: "c1", category_title: "Oila ishlari", year: 2025, achieved_at: "2025-12-20", public_description: "Sud bosqichida to'liq ijobiy natija", description: "Maxfiy: mijoz Aliyev, ish raqami 12-345", lexgo_verified: true, verified_at: "2026-01-10T09:00:00Z" }], total: 1, count: 1, limit: 20, offset: 0, has_more: false },
  });
  await page.goto("/uz/lawyers/u-adv");
  const panel = page.locator(".mk-ach");
  await expect(panel).toContainText("Sud jarayoni", { timeout: 20000 });
  await expect(panel).toContainText("To'liq ijobiy natija");
  await expect(panel).toContainText("Sud bosqichida to'liq ijobiy natija");
  await expect(panel).not.toContainText("Maxfiy");
  await expect(panel).toContainText("Tezkor Himoya tasdiqlagan");
  await expect(panel.locator("a, button")).toHaveCount(0);
});
