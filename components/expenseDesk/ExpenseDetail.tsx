"use client";

import { useId, useRef, useState } from "react";
import { useLocale } from "next-intl";
import { Ban, CalendarClock, Repeat, Wallet } from "lucide-react";
import { fmtDate, fmtDateTime } from "@/lib/date";
import Sheet from "./Sheet";
import { StatusPill } from "./parts";
import { INTERVAL_LABEL, actOnExpense, dueStateOf, dueText, failureOf, isOpen, moneyText, newRequestId, parseAmount, remainingOf, todayYmd, type Expense, type ExpenseAction } from "./model";

type Step = "view" | "pay" | "cancel" | "stop";

export default function ExpenseDetail({
  expense,
  manage,
  approve,
  onClose,
  onChanged,
  onDenied,
  onStale,
}: {
  expense: Expense;
  manage: boolean;
  approve: boolean;
  onClose: () => void;
  onChanged: (message: string) => void;
  onDenied: (message: string, what: "manage" | "approve") => void;
  onStale: (message: string) => void;
}) {
  const uid = useId();
  const locale = useLocale();
  const today = todayYmd();
  const left = remainingOf(expense);
  const open = isOpen(expense);
  const due = dueStateOf(expense, today);
  const recurring = expense.interval !== "once";
  const share = expense.amount > 0 ? Math.min(100, Math.round((expense.paid / expense.amount) * 100)) : 0;

  const [step, setStep] = useState<Step>("view");
  const [amount, setAmount] = useState(String(left || ""));
  const [reference, setReference] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const attempt = useRef<{ key: string; id: string } | null>(null);

  const canPay = approve && open;
  const canCancel = manage && expense.status === "planned";
  const canStop = manage && recurring;

  const run = async (body: ExpenseAction, done: string) => {
    const key = JSON.stringify([expense.id, body]);
    if (!attempt.current || attempt.current.key !== key) attempt.current = { key, id: newRequestId() };
    setBusy(true);
    setError("");
    try {
      await actOnExpense(expense.id, body, attempt.current.id);
      attempt.current = null;
      onChanged(done);
    } catch (e) {
      const f = failureOf(e);
      if (f.kind === "forbidden") onDenied(f.message, body.action === "pay" ? "approve" : "manage");
      else if (f.kind === "conflict") onStale(f.message);
      else setError(f.message);
    } finally {
      setBusy(false);
    }
  };

  const pay = () => {
    const value = parseAmount(amount);
    if (!(value > 0)) {
      setError("To'lov summasini to'g'ri kiriting.");
      return;
    }
    if (value > left) {
      setError(`Summa qoldiqdan oshmasin: ${moneyText(left, expense.currency, locale)}.`);
      return;
    }
    void run({ action: "pay", amount: value, reference: reference.trim() }, value >= left ? "To'lov to'liq qayd etildi." : "Qisman to'lov qayd etildi.");
  };

  const payments = [...expense.payments].sort((a, b) => b.at.localeCompare(a.at));

  return (
    <Sheet
      wide
      title={expense.title || "Xarajat"}
      lead={[expense.category, expense.department].filter(Boolean).join(" · ") || undefined}
      onClose={onClose}
      foot={
        step === "view" ? (
          <>
            {canCancel ? (
              <button type="button" className="xd-btn xd-btn--quiet" onClick={() => (setStep("cancel"), setError(""))}>
                <Ban aria-hidden size={16} strokeWidth={1.75} />
                Bekor qilish
              </button>
            ) : null}
            {canStop ? (
              <button type="button" className="xd-btn xd-btn--quiet" onClick={() => (setStep("stop"), setError(""))}>
                <Repeat aria-hidden size={16} strokeWidth={1.75} />
                Seriyani to'xtatish
              </button>
            ) : null}
            {canPay ? (
              <button type="button" className="xd-btn xd-btn--pri" onClick={() => (setStep("pay"), setAmount(String(left)), setError(""))}>
                <Wallet aria-hidden size={16} strokeWidth={1.75} />
                To'lovni qayd etish
              </button>
            ) : null}
          </>
        ) : step === "pay" ? (
          <>
            <button type="button" className="xd-btn xd-btn--ghost" onClick={() => (setStep("view"), setError(""))} disabled={busy}>
              Orqaga
            </button>
            <button type="button" className="xd-btn xd-btn--pri" onClick={pay} disabled={busy}>
              {busy ? "Saqlanmoqda…" : "To'lovni tasdiqlash"}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="xd-btn xd-btn--ghost" onClick={() => (setStep("view"), setError(""))} disabled={busy}>
              Yo'q, qaytish
            </button>
            <button
              type="button"
              className="xd-btn xd-btn--danger"
              disabled={busy}
              onClick={() => void run({ action: step === "cancel" ? "cancel" : "stop" }, step === "cancel" ? "Xarajat bekor qilindi." : "Takrorlanuvchi to'lovlar seriyasi to'xtatildi.")}
            >
              {busy ? "Bajarilmoqda…" : step === "cancel" ? "Ha, bekor qilish" : "Ha, to'xtatish"}
            </button>
          </>
        )
      }
    >
      <div className="xd-detail">
        <div className="xd-detail__top">
          <StatusPill status={expense.status} due={due} />
          <p className="xd-detail__sum">
            <b className="xd-num">{moneyText(expense.amount, expense.currency, locale)}</b>
            {expense.status !== "cancelled" ? <span>to'langan {moneyText(expense.paid, expense.currency, locale)}</span> : null}
          </p>
        </div>

        {expense.status !== "cancelled" ? (
          <div className="xd-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={share} aria-label="To'langan ulush">
            <span style={{ width: `${share}%` }} />
          </div>
        ) : null}

        {step === "pay" ? (
          <div className="xd-box">
            <h3>To'lovni qayd etish</h3>
            <p className="xd-help">
              Qoldiq: <b>{moneyText(left, expense.currency, locale)}</b>. Qisman to'lash uchun kamroq summa kiriting — qoldiq keyingi to'lovda yopiladi.
            </p>
            <div className="xd-f">
              <label htmlFor={`${uid}-a`}>To'lov summasi ({expense.currency})</label>
              <input id={`${uid}-a`} data-autofocus className="xd-input xd-num" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoComplete="off" />
            </div>
            <div className="xd-f">
              <label htmlFor={`${uid}-r`}>To'lov raqami yoki izoh (ixtiyoriy)</label>
              <input id={`${uid}-r`} className="xd-input" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} placeholder="Masalan, to'lov topshirig'i №124" />
            </div>
          </div>
        ) : null}

        {step === "cancel" || step === "stop" ? (
          <div className="xd-box xd-box--warn">
            <h3>{step === "cancel" ? "Xarajatni bekor qilamizmi?" : "Seriyani to'xtatamizmi?"}</h3>
            <p className="xd-help">
              {step === "cancel"
                ? "Faqat shu xarajat bekor qilinadi. Takroriy jadval bo‘lsa, keyingi xarajatlar saqlanadi."
                : "Keyingi takrorlanishlar yaratilmaydi. Mavjud va to'langan yozuvlar o'z joyida qoladi."}
            </p>
          </div>
        ) : null}

        {error ? (
          <p className="xd-fail" role="alert">
            {error}
          </p>
        ) : null}

        <dl className="xd-facts">
          <div>
            <dt>Muddat</dt>
            <dd>
              {fmtDate(expense.due_date, locale)}
              {open ? <span className={`xd-when xd-when--${due}`}>{dueText(expense, today)}</span> : null}
            </dd>
          </div>
          {open ? (
            <div>
              <dt>Qoldiq</dt>
              <dd className="xd-num">{moneyText(left, expense.currency, locale)}</dd>
            </div>
          ) : null}
          <div>
            <dt>Takrorlanishi</dt>
            <dd>
              {INTERVAL_LABEL[expense.interval]}
              {recurring && expense.until ? ` · ${fmtDate(expense.until, locale)} gacha` : recurring ? " · muddatsiz" : ""}
            </dd>
          </div>
          {expense.vendor ? (
            <div>
              <dt>Yetkazib beruvchi</dt>
              <dd>{expense.vendor}</dd>
            </div>
          ) : null}
          {expense.department ? (
            <div>
              <dt>Bo'lim</dt>
              <dd>{expense.department}</dd>
            </div>
          ) : null}
          {expense.category ? (
            <div>
              <dt>Kategoriya</dt>
              <dd>{expense.category}</dd>
            </div>
          ) : null}
          {expense.budget > 0 ? (
            <div>
              <dt>Bo'lim byudjeti</dt>
              <dd className="xd-num">{moneyText(expense.budget, expense.currency, locale)}</dd>
            </div>
          ) : null}
        </dl>

        {expense.note ? <p className="xd-note">{expense.note}</p> : null}

        {!canPay && open && manage && !approve ? <p className="xd-help">To'lovni qayd etish uchun tasdiqlash huquqi kerak.</p> : null}

        <section aria-labelledby={`${uid}-h`}>
          <h3 id={`${uid}-h`} className="xd-sub">
            To'lovlar tarixi
          </h3>
          {payments.length ? (
            <ul className="xd-pays">
              {payments.map((p, i) => (
                <li key={`${p.at}-${i}`}>
                  <span className="xd-pays__ic" aria-hidden>
                    <CalendarClock size={16} strokeWidth={1.75} />
                  </span>
                  <div>
                    <b className="xd-num">{moneyText(p.amount, expense.currency, locale)}</b>
                    <span>{p.at ? fmtDateTime(p.at, locale) : ""}</span>
                    {p.reference ? <em>{p.reference}</em> : null}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="xd-help">Hozircha to'lov qayd etilmagan.</p>
          )}
        </section>
      </div>
    </Sheet>
  );
}
