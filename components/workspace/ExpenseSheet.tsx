"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import Modal from "@/components/admin/Modal";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { fmtDate, fmtDateTime, fmtNum } from "@/lib/date";
import { ApiError, logApiError } from "@/lib/http";
import { notify } from "@/lib/toast";
import { actOnExpense, getExpenses, requestKey, upcoming, type Expense, type ExpenseAction, type Expenses } from "@/lib/services/workspaceExpenses";
import MoneyField from "./MoneyField";

export const TONE = { planned: "blue", partial: "warn", paid: "ok", cancelled: "gray" } as const;

// One expense: its money, its payments, and what may be done with it.
// Cancelling this one date and ending the repetition are separate actions.
export default function ExpenseSheet({ x, manage, approve, onClose, onChanged, onFresh }: { x: Expense; manage: boolean; approve: boolean; onClose: () => void; onChanged: () => void; onFresh: (d: Expenses) => void }) {
  const t = useTranslations("ws.expenses");
  const locale = useLocale();
  const [amount, setAmount] = useState<number | undefined>(x.remaining || undefined);
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [keyOf] = useState(requestKey);
  const money = (n: number) => `${fmtNum(n, locale, 2)} ${x.currency}`;
  const next = x.id === x.seriesId ? upcoming(x.dueDate, x.interval, x.until, x.next, 3) : [];
  const payable = approve && x.remaining > 0;
  const badSum = !amount || amount <= 0 || amount > x.remaining;

  async function run(act: ExpenseAction, done: string) {
    if (busy) return;
    setBusy(act.action);
    setErr("");
    const id = keyOf(act);
    try {
      await actOnExpense(x.id, act, id);
      notify.success(done);
      onChanged();
      onClose();
      return;
    } catch (e) {
      logApiError("workspace.expense.action", e);
      const s = e instanceof ApiError ? e.status : 0;
      setErr(t(s === 403 ? "denied" : s === 409 || s === 404 ? "changed" : "unsent"));
    }
    // The answer may have been lost after the money was written down: the
    // list says whether it was, before anyone sends it again.
    try {
      const fresh = await getExpenses();
      onFresh(fresh);
      const now = fresh.items.find((i) => i.id === x.id);
      if (now?.payments.some((p) => p.id === id)) {
        notify.success(done);
        onClose();
      }
    } catch (e) {
      logApiError("workspace.expenses", e);
    } finally {
      setBusy("");
    }
  }
  async function pay() {
    if (badSum || !amount) return;
    if (await confirmDialog({ title: t("payAsk", { sum: money(amount) }), text: x.title, confirmLabel: t("pay"), cancelLabel: t("back"), tone: "primary" })) await run({ action: "pay", amount, reference: reference.trim() }, t("paidDone"));
  }
  async function cancel() {
    if (await confirmDialog({ title: t("cancelAsk"), text: t(x.interval === "once" ? "cancelText" : "cancelOneText", { date: fmtDate(x.dueDate, locale) }), confirmLabel: t("cancelOk"), cancelLabel: t("back"), tone: "danger" })) await run({ action: "cancel" }, t("cancelled"));
  }
  async function stop() {
    if (await confirmDialog({ title: t("stopAsk"), text: t("stopText"), confirmLabel: t("stopOk"), cancelLabel: t("back"), tone: "danger" })) await run({ action: "stop" }, t("stopped"));
  }

  const facts: [string, string][] = [
    [t("amount"), money(x.amount)],
    [t("paid"), money(x.paid)],
    [t("leftWord"), money(x.remaining)],
    [t("dueDate"), fmtDate(x.dueDate, locale)],
    [t("category"), x.category],
    [t("department"), x.department],
    [t("vendor"), x.vendor],
    [t("budget"), x.budget ? money(x.budget) : ""],
    [t("wholeSum"), x.total ? money(x.total) : ""],
    [t("interval"), x.interval === "once" ? "" : t(`intervals.${x.interval}`)],
    [t("until"), x.interval !== "once" && x.until ? fmtDate(x.until, locale) : ""],
    [t("ahead"), next.map((d) => fmtDate(d, locale)).join(" · ")],
  ];

  return (
    <Modal
      open
      onClose={onClose}
      title={x.title}
      busy={!!busy}
      dirty={payable && (!!reference.trim() || (amount !== undefined && amount !== x.remaining))}
      footer={
        <>
          {manage && x.interval !== "once" ? <button type="button" className="btn btn--line" onClick={() => void stop()} disabled={!!busy}>{t("stop")}</button> : null}
          {manage && x.status === "planned" ? <button type="button" className="btn btn--line" onClick={() => void cancel()} disabled={!!busy}>{t("cancel")}</button> : null}
          {payable ? <button type="button" className="btn btn--pri" onClick={() => void pay()} disabled={!!busy || badSum} aria-busy={busy === "pay"}>{t(busy === "pay" ? "saving" : "pay")}</button> : <button type="button" className="btn btn--line" onClick={onClose} disabled={!!busy}>{t("close")}</button>}
        </>
      }
    >
      <div className="ws-form">
        <p className="ws-row__pills">
          <span className={`wsx-pill wsx-pill--${x.overdue ? "red" : TONE[x.status]}`}>{t(`states.${x.overdue ? "overdue" : x.status}`)}</span>
          {x.overBudget ? <span className="wsx-pill wsx-pill--red">{t("overBudget")}</span> : null}
        </p>
        <dl className="ws-facts">
          {facts.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
        </dl>
        {x.note ? <p className="ws-note">{x.note}</p> : null}
        {x.payments.length ? (
          <section className="ws-form" aria-label={t("history")}>
            <h3 className="wsx-field__l">{t("history")}</h3>
            <ul className="ws-pays">
              {x.payments.map((p) => (
                <li key={p.id}>
                  <b>{money(p.amount)}</b>
                  <span>{[p.reference, p.at ? fmtDateTime(p.at, locale) : ""].filter(Boolean).join(" · ")}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {payable ? (
          <div className="ws-two">
            <div className="wsx-field">
              <span className="wsx-field__l">{t("paySum")}</span>
              <MoneyField value={amount} onChange={setAmount} label={t("paySum")} invalid={badSum} disabled={!!busy} />
              {badSum ? <span className="wsx-err">{t("payMax", { sum: money(x.remaining) })}</span> : null}
            </div>
            <label className="wsx-field">
              <span className="wsx-field__l">{t("reference")}</span>
              <input className="wsx-input" value={reference} maxLength={255} disabled={!!busy} placeholder={t("ph.reference")} onChange={(e) => setReference(e.target.value)} />
            </label>
          </div>
        ) : null}
        {err ? <p className="wsx-err" role="alert">{err}</p> : null}
      </div>
    </Modal>
  );
}
