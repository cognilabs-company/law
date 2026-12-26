"use client";

import { useId, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import Modal from "@/components/admin/Modal";
import DatePicker from "@/components/DatePicker";
import Select from "@/components/Select";
import Segmented from "@/components/ui/Segmented";
import { fmtDate, fmtNum } from "@/lib/date";
import { ApiError, logApiError } from "@/lib/http";
import { notify } from "@/lib/toast";
import { bodyOf, createExpense, INTERVALS, issuesOf, occurrence, partOf, PARTS_MAX, PLANS, requestKey, upcoming, type ExpenseForm as Form, type FormIssue, type Interval } from "@/lib/services/workspaceExpenses";
import { todayTk } from "@/lib/services/workspaceReports";
import MoneyField from "./MoneyField";

const CURRENCIES = ["UZS", "USD", "EUR", "RUB", "KZT", "CNY", "GBP", "TRY", "AED", "KRW"];

export default function ExpenseForm({ used, onClose, onSaved }: { used: { category: string[]; department: string[] }; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations("ws.expenses");
  const locale = useLocale();
  const uid = useId();
  const [blank] = useState<Form>(() => ({ title: "", category: "", department: "", vendor: "", note: "", currency: "UZS", plan: "once", amount: undefined, parts: 3, interval: "monthly", dueDate: todayTk(), until: "", budget: undefined }));
  const [f, setF] = useState(blank);
  const [partsText, setPartsText] = useState("3");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [keyOf] = useState(requestKey);
  const issues = issuesOf(f);
  const bad = (k: FormIssue) => tried && issues.includes(k);
  const set = (p: Partial<Form>) => setF((c) => ({ ...c, ...p }));
  const money = (n: number) => `${fmtNum(n, locale, 2)} ${f.currency}`;
  const day = (d: string) => fmtDate(d, locale);

  async function save() {
    setTried(true);
    if (issues.length || busy) return;
    setBusy(true);
    setErr("");
    const body = bodyOf(f);
    try {
      await createExpense(body, keyOf(body));
      notify.success(t("added"));
      onSaved();
    } catch (e) {
      logApiError("workspace.expense.create", e);
      const s = e instanceof ApiError ? e.status : 0;
      setErr(t(s === 403 ? "denied" : s === 422 ? "rejected" : "unsent"));
    } finally {
      setBusy(false);
    }
  }

  const text = (k: "title" | "category" | "department" | "vendor", required = false) => (
    <div className="wsx-field">
      <label className="wsx-field__l" htmlFor={uid + k}>{t(k === "title" ? "name" : k)}</label>
      <input id={uid + k} className="wsx-input" value={f[k]} maxLength={200} placeholder={t(`ph.${k}`)} onChange={(e) => set({ [k]: e.target.value })} aria-invalid={(required && bad(k as FormIssue)) || undefined} aria-required={required || undefined} />
      {(k === "category" || k === "department") && used[k].some((v) => v !== f[k]) ? (
        <span className="ws-chips">
          {used[k].filter((v) => v !== f[k]).slice(0, 5).map((v) => <button key={v} type="button" onClick={() => set({ [k]: v })}>{v}</button>)}
        </span>
      ) : null}
      {required && bad(k as FormIssue) ? <span className="wsx-err">{t(`need.${k}`)}</span> : null}
    </div>
  );
  const parts = f.plan === "parts" && f.amount && f.dueDate && !issues.includes("parts") && !issues.includes("amount") ? partOf(f.amount, f.parts) : null;
  const ahead = f.plan === "repeat" && f.dueDate && !issues.includes("until") ? upcoming(f.dueDate, f.interval, f.until, 0, 4) : [];

  return (
    <Modal
      open
      onClose={onClose}
      title={t("add")}
      busy={busy}
      dirty={JSON.stringify(f) !== JSON.stringify(blank)}
      footer={
        <>
          <button type="button" className="btn btn--line" onClick={onClose} disabled={busy}>{t("back")}</button>
          <button type="button" className="btn btn--pri" onClick={() => void save()} disabled={busy} aria-busy={busy}>{t(busy ? "saving" : "save")}</button>
        </>
      }
    >
      <div className="ws-form">
        {text("title", true)}
        <div className="ws-two">
          {text("category", true)}
          {text("department")}
        </div>
        <Segmented value={f.plan} options={PLANS.map((p) => ({ value: p, label: t(`plans.${p}`) }))} onChange={(plan) => set({ plan })} label={t("plan")} full />
        <div className="ws-two">
          <div className="wsx-field">
            <span className="wsx-field__l">{t(f.plan === "parts" ? "wholeSum" : "amount")}</span>
            <MoneyField value={f.amount} onChange={(amount) => set({ amount })} label={t(f.plan === "parts" ? "wholeSum" : "amount")} invalid={bad("amount")} />
            {bad("amount") ? <span className="wsx-err">{t("need.amount")}</span> : null}
          </div>
          <div className="wsx-field">
            <span className="wsx-field__l">{t("currency")}</span>
            <Select value={f.currency} onChange={(currency) => set({ currency })} ariaLabel={t("currency")} options={CURRENCIES.map((c) => ({ value: c, label: c }))} />
          </div>
          <div className="wsx-field">
            <span className="wsx-field__l">{t(f.plan === "once" ? "dueDate" : "firstDate")}</span>
            <DatePicker value={f.dueDate} onChange={(dueDate) => set({ dueDate })} placeholder={t("dueDate")} ariaLabel={t(f.plan === "once" ? "dueDate" : "firstDate")} />
            {bad("dueDate") ? <span className="wsx-err">{t("need.dueDate")}</span> : null}
          </div>
          {f.plan !== "once" ? (
            <div className="wsx-field">
              <span className="wsx-field__l">{t("interval")}</span>
              <Select value={f.interval} onChange={(v) => set({ interval: v as Exclude<Interval, "once"> })} ariaLabel={t("interval")} options={INTERVALS.map((v) => ({ value: v, label: t(`intervals.${v}`) }))} />
            </div>
          ) : null}
          {f.plan === "repeat" ? (
            <div className="wsx-field">
              <span className="wsx-field__l">{t("until")}</span>
              <DatePicker value={f.until} onChange={(until) => set({ until })} placeholder={t("noEnd")} ariaLabel={t("until")} min={f.dueDate || undefined} />
              {bad("until") ? <span className="wsx-err">{t("need.until")}</span> : null}
            </div>
          ) : null}
          {f.plan === "parts" ? (
            <div className="wsx-field">
              <label className="wsx-field__l" htmlFor={`${uid}parts`}>{t("parts")}</label>
              <input id={`${uid}parts`} className="wsx-input wsx-input--num" inputMode="numeric" value={partsText} aria-invalid={bad("parts") || undefined} onChange={(e) => { const v = e.target.value.replace(/\D/g, "").slice(0, 2); setPartsText(v); set({ parts: Number(v) }); }} />
              {bad("parts") ? <span className="wsx-err">{t("need.parts", { max: PARTS_MAX })}</span> : null}
            </div>
          ) : null}
          <div className="wsx-field">
            <span className="wsx-field__l">{t("budget")}</span>
            <MoneyField value={f.budget} onChange={(budget) => set({ budget })} label={t("budget")} />
          </div>
        </div>
        {parts ? (
          <p className="ws-plan" aria-live="polite">
            <b>{t("partsPlan", { n: f.parts, sum: money(parts.each) })}</b>
            <span>{t("partsSpan", { from: day(f.dueDate), to: day(occurrence(f.dueDate, f.interval, f.parts - 1)) })}</span>
            {parts.last !== parts.each ? <span>{t("lastPart", { sum: money(parts.last) })}</span> : null}
          </p>
        ) : null}
        {ahead.length ? (
          <p className="ws-plan" aria-live="polite">
            <b>{t("ahead")}</b>
            <span>{ahead.map(day).join(" · ")}{upcoming(f.dueDate, f.interval, f.until, 0, 5).length > ahead.length ? " …" : ""}</span>
          </p>
        ) : null}
        {text("vendor")}
        <label className="wsx-field">
          <span className="wsx-field__l">{t("note")}</span>
          <textarea className="wsx-input wsx-input--area" rows={3} maxLength={500} value={f.note} onChange={(e) => set({ note: e.target.value })} />
        </label>
        {err ? <p className="wsx-err" role="alert">{err}</p> : null}
      </div>
    </Modal>
  );
}
