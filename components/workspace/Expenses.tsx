"use client";

import "@/components/sos/wsos.css";
import "./workspace.css";
import { useEffect, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { CalendarClock, CloudOff, Plus, Repeat, RotateCcw, SearchX, WalletCards } from "lucide-react";
import FilterBar, { type FilterField } from "@/components/filters/FilterBar";
import ListPager, { PAGE_STEP } from "@/components/ui/ListPager";
import { WsxEmpty, WsxSkeleton } from "@/components/sos/WsxState";
import { fmtDate, fmtNum } from "@/lib/date";
import { ApiError, isAborted, logApiError } from "@/lib/http";
import { matchesSearch } from "@/lib/searchText";
import { getExpenses, upcoming, type Expense, type Expenses } from "@/lib/services/workspaceExpenses";
import ExpenseForm from "./ExpenseForm";
import ExpenseSheet, { TONE } from "./ExpenseSheet";

const EMPTY = { state: "", category: "", department: "", currency: "" };

// Operating expenses: what is due, what is late and what repeats. Salaries
// are never here (HRM), and currencies are never added together.
export default function ExpensesPage() {
  const t = useTranslations("ws.expenses");
  const locale = useLocale();
  const [data, setData] = useState<Expenses | null>(null);
  const [failed, setFailed] = useState<"" | "load" | "denied">("");
  const [tries, setTries] = useState(0);
  const [q, setQ] = useState("");
  const [f, setF] = useState(EMPTY);
  const [count, setCount] = useState(PAGE_STEP);
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState("");

  useEffect(() => {
    const ctl = new AbortController();
    getExpenses(ctl.signal)
      .then((d) => {
        setData(d);
        setFailed("");
      })
      .catch((e) => {
        if (isAborted(e)) return;
        logApiError("workspace.expenses", e);
        const denied = e instanceof ApiError && (e.status === 401 || e.status === 403);
        if (denied) setData(null);
        setFailed(denied ? "denied" : "load");
      });
    return () => ctl.abort();
  }, [tries]);
  const reload = () => setTries((n) => n + 1);

  const items = useMemo(() => data?.items ?? [], [data]);
  const values = (k: "category" | "department" | "currency") => [...new Set(items.map((x) => x[k]).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const shown = useMemo(
    () =>
      items
        .filter((x) => (!f.state || (f.state === "overdue" ? x.overdue : x.status === f.state)) && (!f.category || x.category === f.category) && (!f.department || x.department === f.department) && (!f.currency || x.currency === f.currency))
        .filter((x) => !q.trim() || matchesSearch([x.title, x.category, x.department, x.vendor, x.note].join(" "), q))
        // What waits for money first, the earliest due date on top.
        .sort((a, b) => Number(b.remaining > 0) - Number(a.remaining > 0) || (a.remaining > 0 ? a.dueDate.localeCompare(b.dueDate) : b.dueDate.localeCompare(a.dueDate))),
    [items, f, q],
  );
  const open = items.find((x) => x.id === openId) ?? null;
  const put = (patch: Partial<typeof EMPTY>) => {
    setF({ ...f, ...patch });
    setCount(PAGE_STEP);
  };
  const pick = (k: "category" | "department" | "currency"): FilterField => ({
    key: k,
    label: t(k),
    hidden: values(k).length < 2,
    value: f[k],
    onChange: (v) => put({ [k]: v }),
    options: [{ value: "", label: t("any") }, ...values(k).map((v) => ({ value: v, label: v }))],
  });
  const fields: FilterField[] = [
    { key: "state", label: t("state"), value: f.state, onChange: (v) => put({ state: v }), options: [{ value: "", label: t("any") }, ...(["overdue", "planned", "partial", "paid", "cancelled"] as const).map((v) => ({ value: v, label: t(`states.${v}`) }))] },
    pick("category"),
    pick("department"),
    pick("currency"),
  ];
  const retry = <button type="button" className="btn btn--line btn--sm" onClick={reload}><RotateCcw />{t("retry")}</button>;

  return (
    <div className="wsx-admin ws" data-ai-id="admin.expenses">
      <header className="wsx-ahead ws-head">
        <span className="wsx-ahead__ic" aria-hidden><WalletCards /></span>
        <div className="wsx-ahead__m">
          <h1 className="wsx-ahead__t">{t("title")}</h1>
          <p className="wsx-lead">{t("lead")}</p>
        </div>
        {data?.manage ? (
          <div className="ws-head__acts">
            <button type="button" className="btn btn--pri btn--sm" onClick={() => setAdding(true)} data-ai-id="admin.expenses.add"><Plus />{t("add")}</button>
          </div>
        ) : null}
      </header>

      {failed && data ? <div className="wsx-warn wsx-warn--row" role="alert"><span>{t("stale")}</span>{retry}</div> : null}
      {failed && !data ? <WsxEmpty icon={<CloudOff />} tone="err" title={t(failed === "denied" ? "denied" : "failed")}>{failed === "denied" ? null : retry}</WsxEmpty> : null}
      {!data && !failed ? <WsxSkeleton label={t("loading")} rows={4} /> : null}

      {data && Object.keys(data.totals).length ? (
        <div className="ws-sums">
          {Object.entries(data.totals).map(([cur, s]) => (
            <section key={cur} className="ws-sum" aria-label={cur} data-currency={cur}>
              <p className="ws-sum__k">{t("toPay")}</p>
              <p className="ws-sum__v"><b>{fmtNum(s.remaining, locale, 2)}</b> <span>{cur}</span></p>
              <span className="ws-bar" aria-hidden><i style={{ width: `${s.planned ? Math.min(100, (s.paid * 100) / s.planned) : 0}%` }} /></span>
              <p className="ws-sum__f">
                <span>{t("paidOf", { paid: fmtNum(s.paid, locale, 2), all: fmtNum(s.planned, locale, 2) })}</span>
                {s.overdue > 0 ? <span className="is-late">{t("lateSum", { sum: fmtNum(s.overdue, locale, 2) })}</span> : null}
              </p>
            </section>
          ))}
        </div>
      ) : null}

      {data && !items.length ? (
        <WsxEmpty icon={<WalletCards />} title={t("none")} text={t(data.manage ? "noneText" : "noneRead")}>
          {data.manage ? <button type="button" className="btn btn--pri btn--sm" onClick={() => setAdding(true)}><Plus />{t("add")}</button> : null}
        </WsxEmpty>
      ) : null}
      {items.length ? (
        <>
          <FilterBar
            fields={fields}
            search={{ value: q, onChange: (v) => { setQ(v); setCount(PAGE_STEP); }, placeholder: t("search") }}
            onReset={() => { setF(EMPTY); setQ(""); setCount(PAGE_STEP); }}
            aiTarget="workspace-expenses:filters"
            aiLabel={t("title")}
          />
          {shown.length ? (
            <ul className="ws-list">
              {shown.slice(0, count).map((x) => (
                <li key={x.id}><Row x={x} onOpen={() => setOpenId(x.id)} /></li>
              ))}
            </ul>
          ) : (
            <WsxEmpty icon={<SearchX />} title={t("noMatch")} text={t("noMatchText")} />
          )}
          <ListPager count={Math.min(count, shown.length)} total={shown.length} onMore={() => setCount(count + PAGE_STEP)} onLess={() => setCount(PAGE_STEP)} />
        </>
      ) : null}

      {adding ? (
        <ExpenseForm
          used={{ category: values("category"), department: values("department") }}
          onClose={() => setAdding(false)}
          onSaved={() => { setAdding(false); reload(); }}
        />
      ) : null}
      {open && data ? <ExpenseSheet key={open.id} x={open} manage={data.manage} approve={data.approve} onClose={() => setOpenId("")} onChanged={reload} onFresh={setData} /> : null}
    </div>
  );
}

function Row({ x, onOpen }: { x: Expense; onOpen: () => void }) {
  const t = useTranslations("ws.expenses");
  const locale = useLocale();
  // The first one of a series knows what comes next.
  const next = x.id === x.seriesId ? upcoming(x.dueDate, x.interval, x.until, x.next, 1)[0] : "";
  return (
    <button type="button" className={`ws-row${x.status === "cancelled" ? " is-off" : ""}`} onClick={onOpen} data-expense={x.id}>
      <span className="ws-row__m">
        <b>{x.title}</b>
        <span className="ws-row__s">{[x.category, x.department, x.vendor].filter(Boolean).join(" · ")}</span>
        <span className="ws-row__tags">
          <span className={x.overdue ? "is-late" : undefined}><CalendarClock aria-hidden />{fmtDate(x.dueDate, locale)}</span>
          {x.interval !== "once" ? <span><Repeat aria-hidden />{t(`intervals.${x.interval}`)}{next ? ` · ${t("nextAt", { date: fmtDate(next, locale) })}` : ""}</span> : null}
        </span>
      </span>
      <span className="ws-row__n">
        <b>{fmtNum(x.amount, locale, 2)} <small>{x.currency}</small></b>
        {x.status === "partial" ? <small>{t("left", { sum: fmtNum(x.remaining, locale, 2) })}</small> : null}
        <span className="ws-row__pills">
          {x.overBudget ? <span className="wsx-pill wsx-pill--red">{t("overBudget")}</span> : null}
          <span className={`wsx-pill wsx-pill--${x.overdue ? "red" : TONE[x.status]}`}>{t(`states.${x.overdue ? "overdue" : x.status}`)}</span>
        </span>
      </span>
    </button>
  );
}
