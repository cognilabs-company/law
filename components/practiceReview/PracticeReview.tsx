"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { Link } from "@/i18n/navigation";
import { errDetail, isAborted, isConflict, isForbidden, isRouteMissing } from "@/lib/http";
import { getReviews, initialDecisions, pendingCount, putReview, type Decision, type PracticeReview as Review } from "./api";
import "./practiceReview.css";

type Load = { status: "loading" } | { status: "ready"; rows: Review[] } | { status: "forbidden" } | { status: "error" };
type Filter = "pending" | "decided" | "all";
type Notice = { tone: "ok" | "warn" | "bad"; text: string } | null;

const LICENSE_HREF = "/admin/call-center?tab=licenses";

const DIRECTION_LABEL: Record<string, string> = {
  criminal: "Jinoiy ishlar",
  administrative: "Ma'muriy ishlar",
  civil: "Fuqarolik ishlari",
  economic: "Iqtisodiy ishlar",
};

const ROLE_LABEL: Record<string, string> = { advokat: "Advokat", yurist: "Yurist" };

const FILTERS: { key: Filter; label: string }[] = [
  { key: "pending", label: "Kutilmoqda" },
  { key: "decided", label: "Ko'rib chiqilgan" },
  { key: "all", label: "Barchasi" },
];

const dirLabel = (k: string) => DIRECTION_LABEL[k] ?? k;
const roleLabel = (r: string) => ROLE_LABEL[r] ?? r;
const norm = (s: string) => s.toLocaleLowerCase("uz").trim();

function initials(name: string): string {
  const p = name.trim().split(/\s+/).filter(Boolean);
  if (!p.length) return "?";
  return (p[0][0] + (p.length > 1 ? p[1][0] : "")).toLocaleUpperCase("uz");
}

function stateOf(r: Review): { label: string; tone: "wait" | "ok" | "mix" | "none" } {
  if (!r.directions.length) return { label: "Yo'nalish yo'q", tone: "none" };
  const left = pendingCount(r);
  if (left > 0) return { label: `${left} ta kutilmoqda`, tone: "wait" };
  if (r.rejected.length && !r.approved.length) return { label: "Rad etilgan", tone: "mix" };
  if (r.rejected.length) return { label: "Qisman tasdiqlangan", tone: "mix" };
  return { label: "Tasdiqlangan", tone: "ok" };
}

export default function PracticeReview(): ReactElement {
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("pending");
  const [role, setRole] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const alive = useRef(true);
  const detailRef = useRef<HTMLElement | null>(null);
  const confirmRef = useRef<HTMLDivElement | null>(null);

  const fetchNow = useCallback(async (): Promise<Review[] | null> => {
    try {
      const rows = await getReviews();
      if (!alive.current) return null;
      setLoad({ status: "ready", rows });
      return rows;
    } catch (e) {
      if (!alive.current || isAborted(e)) return null;
      setLoad({ status: isForbidden(e) || isRouteMissing(e) ? "forbidden" : "error" });
      return null;
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    const t = window.setTimeout(() => void fetchNow(), 0);
    return () => {
      alive.current = false;
      window.clearTimeout(t);
    };
  }, [fetchNow]);

  const rows = useMemo(() => (load.status === "ready" ? load.rows : []), [load]);
  const selected = useMemo(() => rows.find((r) => r.userId === selectedId) ?? null, [rows, selectedId]);

  const counts = useMemo(() => {
    const pending = rows.filter((r) => pendingCount(r) > 0).length;
    return { pending, decided: rows.length - pending, all: rows.length };
  }, [rows]);

  const roles = useMemo(() => [...new Set(rows.map((r) => r.role).filter(Boolean))], [rows]);

  const visible = useMemo(() => {
    const q = norm(query);
    return rows.filter((r) => {
      const waiting = pendingCount(r) > 0;
      if (filter === "pending" && !waiting) return false;
      if (filter === "decided" && waiting) return false;
      if (role && r.role !== role) return false;
      if (q && !norm(r.name).includes(q) && !r.userId.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [rows, query, filter, role]);

  useEffect(() => {
    if (confirming) confirmRef.current?.focus();
  }, [confirming]);

  const open = (r: Review) => {
    setSelectedId(r.userId);
    setDecisions(initialDecisions(r));
    setConfirming(false);
    setNotice(null);
    window.setTimeout(() => detailRef.current?.focus({ preventScroll: false }), 0);
  };

  const reload = async (keep?: string) => {
    setLoad({ status: "loading" });
    const next = await fetchNow();
    if (!next) return;
    const id = keep ?? selectedId;
    const row = next.find((r) => r.userId === id);
    if (row) {
      setSelectedId(row.userId);
      setDecisions(initialDecisions(row));
    } else {
      setSelectedId(null);
      setDecisions({});
    }
    setConfirming(false);
  };

  const submit = async () => {
    if (!selected || saving) return;
    setSaving(true);
    try {
      await putReview(selected, decisions);
      if (!alive.current) return;
      setSaving(false);
      await reload(selected.userId);
      if (alive.current) setNotice({ tone: "ok", text: `${selected.name || "Mutaxassis"} bo'yicha qaror saqlandi.` });
    } catch (e) {
      if (!alive.current || isAborted(e)) return;
      setSaving(false);
      setConfirming(false);
      if (isConflict(e)) {
        await reload(selected.userId);
        if (alive.current)
          setNotice({
            tone: "warn",
            text: "Ma'lumot siz ko'rayotganda o'zgargan yoki profil/litsenziya yetishmaydi. Ro'yxat yangilandi — qarorni qayta tekshiring.",
          });
        return;
      }
      if (isForbidden(e)) {
        setNotice({ tone: "bad", text: "Bu amalni bajarishga ruxsatingiz yo'q. Faqat tekshiruvchi qaror qabul qila oladi." });
        return;
      }
      setNotice({ tone: "bad", text: errDetail(e) || "Qarorni saqlab bo'lmadi. Aloqani tekshirib, qayta urinib ko'ring." });
    }
  };

  if (load.status === "loading" && !rows.length) {
    return (
      <main className="pr" aria-busy="true">
        <Head />
        <div className="pr-skel" aria-hidden="true" />
        <div className="pr-skel" aria-hidden="true" />
        <span className="pr-sr" role="status">
          Yuklanmoqda…
        </span>
      </main>
    );
  }

  if (load.status === "forbidden") {
    return (
      <main className="pr">
        <Head />
        <p className="pr-note" role="alert" data-tone="bad">
          Bu sahifa faqat tekshiruvchilar uchun. Hisobingizda kirish huquqi yo'q.
        </p>
      </main>
    );
  }

  if (load.status === "error") {
    return (
      <main className="pr">
        <Head />
        <div className="pr-note" data-tone="bad" role="alert">
          <span>Ro'yxatni yuklab bo'lmadi. Aloqani tekshirib, qayta urinib ko'ring.</span>
          <button type="button" className="pr-btn" onClick={() => void reload()}>
            Qayta yuklash
          </button>
        </div>
      </main>
    );
  }

  const allDecided = !!selected && selected.directions.length > 0 && selected.directions.every((k) => decisions[k]);
  const missing = selected ? selected.directions.filter((k) => !decisions[k]).length : 0;

  return (
    <main className="pr">
      <Head />

      <div className="pr-tools">
        <div className="pr-seg" role="group" aria-label="Holat bo'yicha filtr">
          {FILTERS.map((f) => (
            <button key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>
              {f.label}
              <span>{counts[f.key]}</span>
            </button>
          ))}
        </div>
        <div className="pr-find">
          <label className="pr-sr" htmlFor="pr-q">
            Ism bo'yicha qidirish
          </label>
          <input id="pr-q" type="search" value={query} placeholder="Ism bo'yicha qidirish" autoComplete="off" onChange={(e) => setQuery(e.target.value)} />
          {roles.length > 1 ? (
            <>
              <label className="pr-sr" htmlFor="pr-role">
                Rol
              </label>
              <select id="pr-role" value={role} onChange={(e) => setRole(e.target.value)}>
                <option value="">Barcha rollar</option>
                {roles.map((r) => (
                  <option key={r} value={r}>
                    {roleLabel(r)}
                  </option>
                ))}
              </select>
            </>
          ) : null}
        </div>
      </div>

      {notice && !selected ? (
        <p className="pr-note" data-tone={notice.tone} role="status">
          {notice.text}
        </p>
      ) : null}

      <div className="pr-grid">
        <section aria-label="Mutaxassislar ro'yxati">
          {visible.length === 0 ? (
            <p className="pr-empty">
              {rows.length === 0
                ? "Hozircha tekshiruvga mutaxassis yo'q."
                : "Tanlangan filtr bo'yicha hech kim topilmadi."}
            </p>
          ) : (
            <ul className="pr-list">
              {visible.map((r) => {
                const st = stateOf(r);
                return (
                  <li key={r.userId}>
                    <button type="button" className="pr-row" aria-current={r.userId === selectedId || undefined} onClick={() => open(r)}>
                      <span className="pr-av" aria-hidden="true">
                        {initials(r.name)}
                      </span>
                      <span className="pr-row__main">
                        <b>{r.name || "Ismsiz foydalanuvchi"}</b>
                        <small>
                          {roleLabel(r.role)}
                          {r.directions.length ? ` · ${r.directions.length} ta yo'nalish` : ""}
                        </small>
                      </span>
                      <span className="pr-chip" data-tone={st.tone}>
                        {st.label}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="pr-detail" ref={detailRef} tabIndex={-1} aria-label="Tekshiruv tafsilotlari">
          {!selected ? (
            <p className="pr-empty">Qaror qabul qilish uchun ro'yxatdan mutaxassisni tanlang.</p>
          ) : (
            <>
              <header className="pr-detail__head">
                <span className="pr-av pr-av--lg" aria-hidden="true">
                  {initials(selected.name)}
                </span>
                <div>
                  <h2>{selected.name || "Ismsiz foydalanuvchi"}</h2>
                  <p>
                    {roleLabel(selected.role)}
                    {selected.sos ? " · SOS xizmatida" : ""}
                  </p>
                </div>
              </header>

              {selected.specialties.length ? (
                <p className="pr-spec">
                  <span>Mutaxassisliklari:</span> {selected.specialties.join(", ")}
                </p>
              ) : null}

              <p className="pr-hint">
                Har bir yo'nalish bo'yicha qaror kerak. Profil yoki litsenziya to'liq bo'lmasa, server qarorni qabul qilmaydi.{" "}
                <Link href={LICENSE_HREF} className="pr-link">
                  Litsenziyani tekshirish
                </Link>
              </p>

              {selected.directions.length === 0 ? (
                <p className="pr-note" data-tone="warn">
                  Mutaxassis hali yo'nalish tanlamagan.
                </p>
              ) : (
                <fieldset className="pr-dirs" disabled={saving}>
                  <legend className="pr-sr">Yo'nalishlar bo'yicha qarorlar</legend>
                  {selected.directions.map((k) => {
                    const v = decisions[k];
                    const set = (d: Decision) => {
                      setDecisions((s) => ({ ...s, [k]: d }));
                      setConfirming(false);
                    };
                    return (
                      <div className="pr-dir" key={k} role="radiogroup" aria-label={dirLabel(k)}>
                        <span className="pr-dir__name">{dirLabel(k)}</span>
                        <div className="pr-choice">
                          <button type="button" role="radio" aria-checked={v === "approved"} data-kind="ok" onClick={() => set("approved")}>
                            Tasdiqlash
                          </button>
                          <button type="button" role="radio" aria-checked={v === "rejected"} data-kind="no" onClick={() => set("rejected")}>
                            Rad etish
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </fieldset>
              )}

              {notice ? (
                <p className="pr-note" data-tone={notice.tone} role={notice.tone === "bad" ? "alert" : "status"}>
                  {notice.text}
                </p>
              ) : null}

              {confirming ? (
                <div className="pr-confirm" ref={confirmRef} tabIndex={-1} role="alertdialog" aria-labelledby="pr-cf-t" aria-describedby="pr-cf-d">
                  <h3 id="pr-cf-t">Qarorni yuborishni tasdiqlaysizmi?</h3>
                  <p id="pr-cf-d">Qaror mutaxassisning profiliga ta'sir qiladi.</p>
                  <ul>
                    {selected.directions.map((k) => (
                      <li key={k} data-kind={decisions[k] === "approved" ? "ok" : "no"}>
                        <span>{dirLabel(k)}</span>
                        <b>{decisions[k] === "approved" ? "Tasdiqlanadi" : "Rad etiladi"}</b>
                      </li>
                    ))}
                  </ul>
                  <div className="pr-actions">
                    <button type="button" className="pr-btn pr-btn--ghost" onClick={() => setConfirming(false)} disabled={saving}>
                      Bekor qilish
                    </button>
                    <button type="button" className="pr-btn pr-btn--main" onClick={() => void submit()} disabled={saving} aria-busy={saving}>
                      {saving ? "Yuborilmoqda…" : "Ha, yuborish"}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="pr-actions">
                  {selected.directions.length > 0 && !allDecided ? (
                    <span className="pr-left">Qaror kutayotgan yo'nalish: {missing}</span>
                  ) : null}
                  <button type="button" className="pr-btn pr-btn--main" disabled={!allDecided || saving} onClick={() => setConfirming(true)}>
                    Qarorni ko'rib chiqish
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </main>
  );
}

function Head(): ReactElement {
  return (
    <header className="pr-head">
      <h1>Amaliyot yo'nalishlarini tekshirish</h1>
      <p>Advokat va yuristlar tanlagan yo'nalishlarni tasdiqlang yoki rad eting. Har bir yo'nalish bo'yicha alohida qaror kerak.</p>
    </header>
  );
}
