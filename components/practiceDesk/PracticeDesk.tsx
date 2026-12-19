"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { Link } from "@/i18n/navigation";
import TimePicker from "@/components/TimePicker";
import { errDetail, isAborted, isForbidden, isRouteMissing } from "@/lib/http";
import { notify } from "@/lib/toast";
import {
  SCHEDULE_MAX,
  directionsFor,
  draftOf,
  getPractice,
  isOvernight,
  putPractice,
  rowIssue,
  sameDraft,
  type PracticeDraft,
  type ScheduleRow,
  type WorkspacePractice,
} from "./api";
import "./practiceDesk.css";

type Load = { status: "loading" } | { status: "ready"; data: WorkspacePractice } | { status: "forbidden" } | { status: "error" };

const DIRECTION_COPY: Record<string, { label: string; hint: string }> = {
  criminal: { label: "Jinoiy ishlar", hint: "Ayblov, himoya, tergov bosqichidagi ishlar" },
  civil: { label: "Fuqarolik ishlari", hint: "Shartnoma, meros, oila va mulk nizolari" },
  economic: { label: "Iqtisodiy ishlar", hint: "Tadbirkorlik, xo'jalik va soliq nizolari" },
  administrative: { label: "Ma'muriy ishlar", hint: "Davlat organlari bilan bog'liq ishlar" },
};

const DAYS: { n: number; short: string; full: string }[] = [
  { n: 1, short: "Du", full: "Dushanba" },
  { n: 2, short: "Se", full: "Seshanba" },
  { n: 3, short: "Cho", full: "Chorshanba" },
  { n: 4, short: "Pa", full: "Payshanba" },
  { n: 5, short: "Ju", full: "Juma" },
  { n: 6, short: "Sha", full: "Shanba" },
  { n: 7, short: "Ya", full: "Yakshanba" },
];

const ISSUE_TEXT = {
  days: "Kamida bitta kun tanlang.",
  time: "Boshlanish va tugash vaqtini kiriting.",
  same: "Boshlanish va tugash vaqti bir xil bo'lmasligi kerak.",
} as const;

const dirLabel = (k: string) => DIRECTION_COPY[k]?.label ?? k;

function Switch({ on, onChange, label, hint, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; hint?: ReactNode; disabled?: boolean }): ReactElement {
  return (
    <div className="pd-sw" data-disabled={disabled || undefined}>
      <span className="pd-sw__txt">
        <b>{label}</b>
        {hint ? <small>{hint}</small> : null}
      </span>
      <button type="button" role="switch" aria-checked={on} aria-label={label} className="pd-sw__btn" disabled={disabled} onClick={() => onChange(!on)}>
        <i aria-hidden="true" />
      </button>
    </div>
  );
}

export default function PracticeDesk(): ReactElement {
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [draft, setDraft] = useState<PracticeDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [tried, setTried] = useState(false);
  const alive = useRef(true);

  const fetchNow = useCallback(async () => {
    try {
      const data = await getPractice();
      if (!alive.current) return;
      setLoad({ status: "ready", data });
      setDraft(draftOf(data));
    } catch (e) {
      if (!alive.current || isAborted(e)) return;
      setLoad({ status: isForbidden(e) || isRouteMissing(e) ? "forbidden" : "error" });
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    const first = window.setTimeout(() => void fetchNow(), 0);
    return () => {
      alive.current = false;
      window.clearTimeout(first);
    };
  }, [fetchNow]);

  const data = load.status === "ready" ? load.data : null;
  const saved = useMemo(() => (data ? draftOf(data) : null), [data]);
  const dirty = !!(draft && saved && !sameDraft(draft, saved));

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  if (load.status === "loading") {
    return (
      <main className="pd" aria-busy="true">
        <Head />
        <div className="pd-skel" aria-hidden="true" />
        <div className="pd-skel" aria-hidden="true" />
        <span className="pd-sr" role="status">
          Yuklanmoqda…
        </span>
      </main>
    );
  }

  if (load.status === "forbidden") {
    return (
      <main className="pd">
        <Head />
        <p className="pd-note" role="note">
          Bu sahifa faqat advokat va yuristlar uchun. Hisobingiz bu rolga ega emas.
        </p>
      </main>
    );
  }

  if (load.status === "error" || !data || !draft) {
    return (
      <main className="pd">
        <Head />
        <div className="pd-note" data-tone="bad" role="alert">
          <span>Ma'lumotlarni yuklab bo'lmadi. Aloqani tekshirib, qayta urinib ko'ring.</span>
          <button type="button" className="pd-btn" onClick={() => (setLoad({ status: "loading" }), void fetchNow())}>
            Qayta yuklash
          </button>
        </div>
      </main>
    );
  }

  const advocate = data.role === "advokat";
  const allowed = directionsFor(data.role);
  const scheduleIssue = draft.schedule.map(rowIssue).find((x) => x) ?? "";
  const noDirection = draft.directions.length === 0;
  const blocked = noDirection || !!scheduleIssue;

  const patch = (p: Partial<PracticeDraft>) => setDraft((d) => (d ? { ...d, ...p } : d));
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const setRow = (i: number, p: Partial<ScheduleRow>) => patch({ schedule: draft.schedule.map((r, j) => (j === i ? { ...r, ...p } : r)) });

  const pendingSaved = data.directions.filter((k) => (allowed as readonly string[]).includes(k) && !data.approved.includes(k) && !data.rejected.includes(k));
  const choiceList = [...new Set([...data.choices, ...draft.specialties])];

  async function save() {
    if (!draft || !data) return;
    setTried(true);
    if (blocked || saving) return;
    setSaving(true);
    try {
      const next = await putPractice(data.role, draft);
      notify.success("Saqlandi");
      setTried(false);
      if (next) {
        setLoad({ status: "ready", data: next });
        setDraft(draftOf(next));
      } else {
        await fetchNow();
      }
    } catch (e) {
      notify.error(errDetail(e) || "Saqlab bo'lmadi. Qayta urinib ko'ring.", { error: e });
    } finally {
      if (alive.current) setSaving(false);
    }
  }

  return (
    <main className="pd">
      <Head role={data.role} active={data.active} />

      {pendingSaved.length ? (
        <p className="pd-note" data-tone="warn" role="status">
          <span>
            <b>Ko'rib chiqilmoqda: </b>
            {pendingSaved.map(dirLabel).join(", ")}. Yo'nalish tasdiqlanishi kutilmoqda.
          </span>
        </p>
      ) : null}
      {data.rejected.length ? (
        <p className="pd-note" data-tone="bad" role="status">
          <span>
            <b>Rad etilgan: </b>
            {data.rejected.map(dirLabel).join(", ")}. Kerak bo'lsa, yo'nalishni qayta tanlab yuboring yoki qo'llab-quvvatlashga murojaat qiling.
          </span>
        </p>
      ) : null}

      <form
        className="pd-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        noValidate
      >
        <section className="pd-card" aria-labelledby="pd-dir">
          <header className="pd-card__h">
            <h2 id="pd-dir">Asosiy yo'nalishlar</h2>
            <p>{advocate ? "Qaysi turdagi ishlarni qabul qilishingizni belgilang." : "Yuristlar fuqarolik va iqtisodiy ishlar bo'yicha ishlaydi."}</p>
          </header>
          <div className="pd-dirs" role="group" aria-labelledby="pd-dir">
            {allowed.map((k) => {
              const on = draft.directions.includes(k);
              const approved = data.approved.includes(k);
              const rejected = data.rejected.includes(k);
              const inSaved = data.directions.includes(k);
              const state = approved ? "approved" : rejected ? "rejected" : on ? "pending" : "";
              const stateText = approved ? "Tasdiqlangan" : rejected ? "Rad etilgan" : on ? (inSaved ? "Ko'rib chiqilmoqda" : "Saqlangach ko'rib chiqiladi") : "";
              return (
                <button key={k} type="button" className="pd-dir" aria-pressed={on} data-state={state || undefined} onClick={() => patch({ directions: toggle(draft.directions, k) })}>
                  <span className="pd-dir__box" aria-hidden="true">
                    <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M3 8.5l3.2 3L13 4.5" />
                    </svg>
                  </span>
                  <span className="pd-dir__txt">
                    <b>{DIRECTION_COPY[k].label}</b>
                    <small>{DIRECTION_COPY[k].hint}</small>
                    {stateText ? <em className="pd-tag" data-state={state}>{stateText}</em> : null}
                  </span>
                </button>
              );
            })}
          </div>
          {tried && noDirection ? (
            <p className="pd-err" role="alert">
              Kamida bitta yo'nalishni tanlang.
            </p>
          ) : null}
        </section>

        <section className="pd-card" aria-labelledby="pd-spec">
          <header className="pd-card__h">
            <h2 id="pd-spec">
              Torroq ixtisoslik <span className="pd-opt">ixtiyoriy</span>
            </h2>
            <p>Tanlasangiz, sizga keladigan ishlar faqat shu ixtisosliklar bilan cheklanadi. Tanlamasangiz, yo'nalishingizdagi barcha ishlar keladi.</p>
          </header>
          {choiceList.length ? (
            <div className="pd-chips" role="group" aria-labelledby="pd-spec">
              {choiceList.map((c) => {
                const on = draft.specialties.includes(c);
                return (
                  <button key={c} type="button" className="pd-chip" aria-pressed={on} onClick={() => patch({ specialties: toggle(draft.specialties, c) })}>
                    {c}
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="pd-muted">Hozircha tanlash uchun ixtisosliklar ro'yxati yo'q.</p>
          )}
        </section>

        <section className="pd-card" aria-labelledby="pd-duty">
          <header className="pd-card__h">
            <h2 id="pd-duty">Navbatchilik</h2>
            <p>Yagona navbatchilik tugmasi yoqilgan paytda siz buyurtmalarni qabul qilishga tayyor hisoblanasiz.</p>
          </header>
          <div className="pd-sws">
            <Switch on={draft.onDuty} onChange={(v) => patch({ onDuty: v })} label="Navbatchilik" hint={draft.onDuty ? "Siz hozir navbatchisiz." : "Hozir navbatchi emassiz."} />
            {advocate ? (
              <>
                <Switch
                  on={draft.sos}
                  onChange={(v) => patch({ sos: v, ordinaryDuringSos: v ? draft.ordinaryDuringSos : false })}
                  label="SOS chaqiruvlarini yoqish"
                  hint="Shoshilinch yordam so'rovlarini qabul qilish. Bir vaqtning o'zida faqat bitta faol SOS bo'ladi."
                />
                <Switch
                  on={draft.sos && draft.ordinaryDuringSos}
                  onChange={(v) => patch({ ordinaryDuringSos: v })}
                  label="SOS paytida oddiy buyurtmalar"
                  hint={draft.sos ? "Yoqilsa, SOS davomida ham oddiy buyurtmalar kelishda davom etadi. Odatda o'chirilgan." : "Avval SOS chaqiruvlarini yoqing."}
                  disabled={!draft.sos}
                />
              </>
            ) : null}
          </div>
        </section>

        <section className="pd-card" aria-labelledby="pd-sch">
          <header className="pd-card__h">
            <h2 id="pd-sch">Ish jadvali</h2>
            <p>Hafta kunlari va soatlarni belgilang. Tugash vaqti boshlanishdan oldin bo'lsa, ish ertasi kuniga o'tadi (masalan, 22:00–06:00).</p>
          </header>
          {draft.schedule.length ? (
            <ul className="pd-rows">
              {draft.schedule.map((r, i) => {
                const issue = rowIssue(r);
                return (
                  <li key={i} className="pd-row" data-bad={(tried && issue) || undefined}>
                    <div className="pd-row__days" role="group" aria-label={`${i + 1}-qator: hafta kunlari`}>
                      {DAYS.map((d) => (
                        <button key={d.n} type="button" className="pd-day" aria-pressed={r.days.includes(d.n)} aria-label={d.full} title={d.full} onClick={() => setRow(i, { days: toggle(r.days.map(String), String(d.n)).map(Number).sort((a, b) => a - b) })}>
                          {d.short}
                        </button>
                      ))}
                    </div>
                    <div className="pd-row__time">
                      <label>
                        <span>Boshlanishi</span>
                        <TimePicker value={r.start} onChange={(v) => setRow(i, { start: v })} placeholder="09:00" ariaLabel={`${i + 1}-qator: boshlanish vaqti`} step={15} />
                      </label>
                      <label>
                        <span>Tugashi</span>
                        <TimePicker value={r.end} onChange={(v) => setRow(i, { end: v })} placeholder="18:00" ariaLabel={`${i + 1}-qator: tugash vaqti`} step={15} />
                      </label>
                      <button type="button" className="pd-btn pd-btn--ghost" onClick={() => patch({ schedule: draft.schedule.filter((_, j) => j !== i) })} aria-label={`${i + 1}-qatorni o'chirish`}>
                        O'chirish
                      </button>
                    </div>
                    {isOvernight(r) ? <p className="pd-row__hint">Tungi smena: ertasi kuni {r.end} gacha davom etadi.</p> : null}
                    {tried && issue ? (
                      <p className="pd-err" role="alert">
                        {ISSUE_TEXT[issue]}
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="pd-muted">Jadval qo'shilmagan.</p>
          )}
          <button type="button" className="pd-btn" disabled={draft.schedule.length >= SCHEDULE_MAX} onClick={() => patch({ schedule: [...draft.schedule, { days: [1, 2, 3, 4, 5], start: "09:00", end: "18:00" }] })}>
            + Vaqt oralig'i qo'shish
          </button>
        </section>

        <div className="pd-bar" data-dirty={dirty || undefined}>
          <span className="pd-bar__txt" role="status">
            {dirty ? "Saqlanmagan o'zgarishlar bor" : "Barcha o'zgarishlar saqlangan"}
          </span>
          <button type="button" className="pd-btn" disabled={!dirty || saving} onClick={() => (setDraft(saved), setTried(false))}>
            Bekor qilish
          </button>
          <button type="submit" className="pd-btn pd-btn--pri" disabled={!dirty || saving}>
            {saving ? "Saqlanmoqda…" : "Saqlash"}
          </button>
        </div>
      </form>
    </main>
  );
}

function Head({ role, active }: { role?: "advokat" | "yurist"; active?: boolean }): ReactElement {
  return (
    <header className="pd-head">
      <Link href="/workspace/pro" className="pd-back">
        <span aria-hidden="true">←</span> Mutaxassislar
      </Link>
      <div className="pd-head__row">
        <div className="pd-head__txt">
          <h1>Amaliyot sozlamalari</h1>
          <p>Yo'nalishlar, navbatchilik va ish jadvalingiz shu yerda boshqariladi.</p>
        </div>
        {role ? (
          <div className="pd-badges">
            <span className="pd-badge">{role === "advokat" ? "Advokat" : "Yurist"}</span>
            <span className="pd-badge" data-on={active || undefined}>
              {active ? "Faol" : "Faol emas"}
            </span>
          </div>
        ) : null}
      </div>
    </header>
  );
}
