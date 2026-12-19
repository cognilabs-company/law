"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocale } from "next-intl";
import { CalendarClock, Inbox, Plus, Repeat, RotateCcw, Search, ShieldAlert } from "lucide-react";
import DeskFrame from "@/components/deskFrame/DeskFrame";
import { isAborted, isForbidden } from "@/lib/http";
import { fmtDate } from "@/lib/date";
import { notify } from "@/lib/toast";
import ExpenseForm from "./ExpenseForm";
import ExpenseDetail from "./ExpenseDetail";
import { StatusPill } from "./parts";
import {
  INTERVAL_LABEL,
  SOON_DAYS,
  budgetsByDepartment,
  distinct,
  dueStateOf,
  dueText,
  failureOf,
  isOpen,
  loadDesk,
  moneyText,
  remainingOf,
  todayYmd,
  totalsByCurrency,
  type Desk,
  type Expense,
} from "./model";
import "./expenseDesk.css";

type View = "all" | "open" | "overdue" | "paid" | "cancelled";

const VIEWS: { value: View; label: string }[] = [
  { value: "open", label: "Ochiq" },
  { value: "overdue", label: "Muddati o'tgan" },
  { value: "paid", label: "To'langan" },
  { value: "cancelled", label: "Bekor qilingan" },
  { value: "all", label: "Hammasi" },
];

const PAGE = 40;

type State = { desk: Desk | null; loading: boolean; error: string; denied: string };

export default function ExpenseDesk() {
  const locale = useLocale();
  const [state, setState] = useState<State>({ desk: null, loading: true, error: "", denied: "" });
  const [today, setToday] = useState(todayYmd());
  const [view, setView] = useState<View>("open");
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [department, setDepartment] = useState("");
  const [currency, setCurrency] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState("");
  const [lockedManage, setLockedManage] = useState(false);
  const [lockedApprove, setLockedApprove] = useState(false);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      const desk = await loadDesk(signal);
      setToday(todayYmd());
      setState({ desk, loading: false, error: "", denied: "" });
    } catch (e) {
      if (isAborted(e)) return;
      const f = failureOf(e);
      setState((s) => (isForbidden(e) ? { desk: null, loading: false, error: "", denied: f.message } : { ...s, loading: false, error: f.message }));
    }
  }, []);

  useEffect(() => {
    const c = new AbortController();
    queueMicrotask(() => void refresh(c.signal));
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      c.abort();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  const desk = state.desk;
  const items = useMemo(() => desk?.items ?? [], [desk]);
  const manage = !!desk?.manage && !lockedManage;
  const approve = !!desk?.approve && !lockedApprove;

  const categories = useMemo(() => distinct(items, (x) => x.category), [items]);
  const departments = useMemo(() => distinct(items, (x) => x.department), [items]);
  const vendors = useMemo(() => distinct(items, (x) => x.vendor), [items]);
  const currencies = useMemo(() => distinct(items, (x) => x.currency), [items]);

  const totals = useMemo(() => totalsByCurrency(items, today, desk?.totals), [items, today, desk?.totals]);
  const budgets = useMemo(() => budgetsByDepartment(items), [items]);

  const reminders = useMemo(
    () =>
      items
        .filter((x) => {
          const s = dueStateOf(x, today);
          return s === "overdue" || s === "today" || s === "soon";
        })
        .sort((a, b) => a.due_date.localeCompare(b.due_date)),
    [items, today],
  );

  const rows = useMemo(() => {
    const needle = q.trim().toLocaleLowerCase();
    const list = items.filter((x) => {
      if (view === "open" && !isOpen(x)) return false;
      if (view === "overdue" && dueStateOf(x, today) !== "overdue") return false;
      if (view === "paid" && x.status !== "paid") return false;
      if (view === "cancelled" && x.status !== "cancelled") return false;
      if (category && x.category !== category) return false;
      if (department && x.department !== department) return false;
      if (currency && x.currency !== currency) return false;
      if (needle && ![x.title, x.vendor, x.category, x.department, x.note].some((v) => v.toLocaleLowerCase().includes(needle))) return false;
      return true;
    });
    return list.sort((a, b) => {
      const ao = isOpen(a) ? 0 : 1;
      const bo = isOpen(b) ? 0 : 1;
      if (ao !== bo) return ao - bo;
      return ao === 0 ? a.due_date.localeCompare(b.due_date) : b.due_date.localeCompare(a.due_date);
    });
  }, [items, view, q, category, department, currency, today]);

  const counts = useMemo(
    () => ({
      all: items.length,
      open: items.filter(isOpen).length,
      overdue: items.filter((x) => dueStateOf(x, today) === "overdue").length,
      paid: items.filter((x) => x.status === "paid").length,
      cancelled: items.filter((x) => x.status === "cancelled").length,
    }),
    [items, today],
  );

  const current: Expense | null = openId ? (items.find((x) => x.id === openId) ?? null) : null;
  const filtered = Boolean(q || category || department || currency);

  const reset = () => {
    setQ("");
    setCategory("");
    setDepartment("");
    setCurrency("");
  };

  const denied = (message: string, what: "manage" | "approve") => {
    notify.error(message);
    if (what === "manage") setLockedManage(true);
    else setLockedApprove(true);
    setCreating(false);
    setOpenId("");
    void refresh();
  };

  const backLink = { href: "/workspace/admin", label: "Ish maydoni" };
  const LEAD = "Kompaniya xarajatlari, to'lov muddatlari va bo'limlar byudjeti bir joyda.";

  if (state.denied) {
    return (
      <DeskFrame title="Xarajatlar" lead={LEAD} back={backLink} className="xd">
        <div className="xd-empty">
          <span className="xd-empty__ic">
            <ShieldAlert aria-hidden size={22} strokeWidth={1.6} />
          </span>
          <p>{state.denied}</p>
        </div>
      </DeskFrame>
    );
  }

  return (
    <DeskFrame
      title="Xarajatlar"
      lead={LEAD}
      back={backLink}
      className="xd"
      busy={state.loading}
      actions={
        manage ? (
          <button type="button" className="xd-btn xd-btn--pri" onClick={() => setCreating(true)}>
            <Plus aria-hidden size={16} strokeWidth={2} />
            Yangi xarajat
          </button>
        ) : null
      }
    >
      <div className="xd-wrap">
        {state.loading ? (
          <div className="xd-skel" aria-busy="true" aria-label="Yuklanmoqda">
            <span />
            <span />
            <span />
          </div>
        ) : state.error && !desk ? (
          <div className="xd-empty">
            <span className="xd-empty__ic xd-empty__ic--bad">
              <RotateCcw aria-hidden size={20} strokeWidth={1.6} />
            </span>
            <p>{state.error}</p>
            <button type="button" className="xd-btn xd-btn--line" onClick={() => (setState((s) => ({ ...s, loading: true, error: "" })), void refresh())}>
              Qayta urinish
            </button>
          </div>
        ) : (
          <>
            {state.error ? (
              <p className="xd-fail" role="alert">
                {state.error}
              </p>
            ) : null}

            {totals.length ? (
              <section className="df-tablewrap" aria-label="Valyutalar bo'yicha jami">
                <table className="df-table xd-totals">
                  <thead>
                    <tr>
                      <th scope="col">Valyuta</th>
                      <th scope="col" className="df-num">Reja</th>
                      <th scope="col" className="df-num">Qoldiq</th>
                      <th scope="col" className="df-num">Muddati o'tgan</th>
                      <th scope="col" className="df-num">{SOON_DAYS} kun ichida</th>
                      <th scope="col" className="df-num">To'langan</th>
                    </tr>
                  </thead>
                  <tbody>
                    {totals.map((t) => (
                      <tr key={t.currency}>
                        <th scope="row">
                          {t.currency}
                          <small>{t.count} ta xarajat</small>
                        </th>
                        <td className="df-num">{moneyText(t.planned, t.currency, locale)}</td>
                        <td className="df-num">{moneyText(t.open, t.currency, locale)}</td>
                        <td className={t.overdue > 0 ? "df-num is-late" : "df-num"}>{moneyText(t.overdue, t.currency, locale)}</td>
                        <td className="df-num">{moneyText(t.soon, t.currency, locale)}</td>
                        <td className="df-num">{moneyText(t.paid, t.currency, locale)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            ) : null}

            {reminders.length || budgets.length ? (
              <div className="xd-side2">
                {reminders.length ? (
                  <section className="xd-card" aria-labelledby="xd-rem">
                    <h2 id="xd-rem" className="xd-card__h">
                      <CalendarClock aria-hidden size={18} strokeWidth={1.7} />
                      To'lov eslatmalari
                    </h2>
                    <ul className="xd-rem">
                      {reminders.slice(0, 6).map((x) => {
                        const s = dueStateOf(x, today);
                        return (
                          <li key={x.id}>
                            <button type="button" onClick={() => setOpenId(x.id)}>
                              <span className={`xd-dot xd-dot--${s}`} aria-hidden />
                              <span className="xd-rem__t">
                                <b>{x.title}</b>
                                <em>
                                  {dueText(x, today)} · {fmtDate(x.due_date, locale)}
                                </em>
                              </span>
                              <span className="xd-num">{moneyText(remainingOf(x), x.currency, locale)}</span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                    {reminders.length > 6 ? <p className="xd-help">Yana {reminders.length - 6} ta to'lov ro'yxatda.</p> : null}
                  </section>
                ) : null}

                {budgets.length ? (
                  <section className="xd-card" aria-labelledby="xd-bud">
                    <h2 id="xd-bud" className="xd-card__h">
                      Bo'limlar byudjeti
                    </h2>
                    <ul className="xd-buds">
                      {budgets.map((b) => {
                        const used = Math.min(100, Math.round((b.planned / b.budget) * 100));
                        const over = b.planned > b.budget;
                        return (
                          <li key={`${b.department}-${b.currency}`}>
                            <div className="xd-buds__t">
                              <b>{b.department}</b>
                              <span className={over ? "xd-num is-late" : "xd-num"}>
                                {moneyText(b.planned, b.currency, locale)} / {moneyText(b.budget, b.currency, locale)}
                              </span>
                            </div>
                            <div className={over ? "xd-bar xd-bar--late" : "xd-bar"} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={used} aria-label={`${b.department} byudjeti`}>
                              <span style={{ width: `${used}%` }} />
                            </div>
                            <p className="xd-help">
                              {over ? `Byudjetdan ${moneyText(b.planned - b.budget, b.currency, locale)} oshgan` : `Qolgan ${moneyText(b.budget - b.planned, b.currency, locale)}`} · to'langan {moneyText(b.paid, b.currency, locale)}
                            </p>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                ) : null}
              </div>
            ) : null}

            <section className="xd-list" aria-label="Xarajatlar ro'yxati">
              <div className="xd-views" role="radiogroup" aria-label="Holat bo'yicha">
                {VIEWS.map((v) => (
                  <button key={v.value} type="button" role="radio" aria-checked={view === v.value} className={view === v.value ? "xd-view is-on" : "xd-view"} onClick={() => (setView(v.value), setShown(PAGE))}>
                    {v.label}
                    <span>{counts[v.value]}</span>
                  </button>
                ))}
              </div>

              <div className="xd-filters">
                <label className="xd-search">
                  <Search aria-hidden size={16} strokeWidth={1.75} />
                  <input className="xd-input" type="search" value={q} onChange={(e) => (setQ(e.target.value), setShown(PAGE))} placeholder="Nomi, yetkazib beruvchi yoki izoh bo'yicha qidirish" aria-label="Qidirish" />
                </label>
                {categories.length > 1 ? (
                  <select className="xd-input" value={category} onChange={(e) => (setCategory(e.target.value), setShown(PAGE))} aria-label="Kategoriya">
                    <option value="">Barcha kategoriyalar</option>
                    {categories.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                ) : null}
                {departments.length > 1 ? (
                  <select className="xd-input" value={department} onChange={(e) => (setDepartment(e.target.value), setShown(PAGE))} aria-label="Bo'lim">
                    <option value="">Barcha bo'limlar</option>
                    {departments.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                ) : null}
                {currencies.length > 1 ? (
                  <select className="xd-input" value={currency} onChange={(e) => (setCurrency(e.target.value), setShown(PAGE))} aria-label="Valyuta">
                    <option value="">Barcha valyutalar</option>
                    {currencies.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                ) : null}
                {filtered ? (
                  <button type="button" className="xd-btn xd-btn--quiet" onClick={reset}>
                    Tozalash
                  </button>
                ) : null}
              </div>

              {!rows.length ? (
                <div className="xd-empty">
                  <span className="xd-empty__ic">
                    <Inbox aria-hidden size={22} strokeWidth={1.6} />
                  </span>
                  <p>{items.length ? "Tanlangan shartlarga mos xarajat topilmadi." : "Hozircha xarajatlar yo'q."}</p>
                  {items.length ? (
                    <button type="button" className="xd-btn xd-btn--line" onClick={() => (reset(), setView("all"))}>
                      Filtrlarni tozalash
                    </button>
                  ) : manage ? (
                    <button type="button" className="xd-btn xd-btn--pri" onClick={() => setCreating(true)}>
                      <Plus aria-hidden size={16} strokeWidth={2} />
                      Birinchi xarajatni qo'shish
                    </button>
                  ) : (
                    <p className="xd-help">Xarajatlar qo'shilgach, shu yerda ko'rinadi.</p>
                  )}
                </div>
              ) : (
                <>
                  <ul className="xd-rows">
                    {rows.slice(0, shown).map((x) => {
                      const s = dueStateOf(x, today);
                      return (
                        <li key={x.id}>
                          <button type="button" className={`xd-row xd-row--${s}`} onClick={() => setOpenId(x.id)}>
                            <span className="xd-row__main">
                              <b>{x.title}</b>
                              <span className="xd-row__meta">
                                {[x.category, x.department, x.vendor].filter(Boolean).join(" · ") || "—"}
                                {x.interval !== "once" ? (
                                  <span className="xd-tag">
                                    <Repeat aria-hidden size={12} strokeWidth={1.8} />
                                    {INTERVAL_LABEL[x.interval]}
                                  </span>
                                ) : null}
                              </span>
                            </span>
                            <span className="xd-row__due">
                              <span>{fmtDate(x.due_date, locale)}</span>
                              {isOpen(x) ? <em className={`xd-when xd-when--${s}`}>{dueText(x, today)}</em> : null}
                            </span>
                            <span className="xd-row__amt">
                              <b className="xd-num">{moneyText(x.amount, x.currency, locale)}</b>
                              {x.status === "partial" ? <em>qoldiq {moneyText(remainingOf(x), x.currency, locale)}</em> : null}
                            </span>
                            <StatusPill status={x.status} due={s} />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  {rows.length > shown ? (
                    <button type="button" className="xd-btn xd-btn--line xd-more" onClick={() => setShown((n) => n + PAGE)}>
                      Yana ko'rsatish ({rows.length - shown})
                    </button>
                  ) : null}
                </>
              )}
            </section>
          </>
        )}
      </div>

      {creating ? (
        <ExpenseForm
          categories={categories}
          departments={departments}
          vendors={vendors}
          currencies={currencies}
          onClose={() => setCreating(false)}
          onSaved={() => {
            setCreating(false);
            notify.success("Xarajat qo'shildi.");
            void refresh();
          }}
          onDenied={(m) => denied(m, "manage")}
        />
      ) : null}

      {current ? (
        <ExpenseDetail
          key={`${current.id}-${current.status}-${current.paid}`}
          expense={current}
          manage={manage}
          approve={approve}
          onClose={() => setOpenId("")}
          onChanged={(m) => {
            notify.success(m);
            void refresh();
          }}
          onDenied={denied}
          onStale={(m) => {
            notify.warning(m);
            void refresh();
          }}
        />
      ) : null}
    </DeskFrame>
  );
}
