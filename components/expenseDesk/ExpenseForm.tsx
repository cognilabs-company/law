"use client";

import { useId, useMemo, useRef, useState } from "react";
import { useLocale } from "next-intl";
import DatePicker from "@/components/DatePicker";
import Sheet from "./Sheet";
import {
  BASE_CURRENCIES,
  INTERVAL_LABEL,
  addInterval,
  createExpense,
  failureOf,
  moneyText,
  newRequestId,
  parseAmount,
  todayYmd,
  type Interval,
  type NewExpense,
} from "./model";

type Kind = "once" | "recurring" | "installment";

const KINDS: { value: Kind; label: string; hint: string }[] = [
  { value: "once", label: "Bir martalik", hint: "Bitta to'lov, bitta muddat" },
  { value: "recurring", label: "Muntazam", hint: "Belgilangan oraliqda takrorlanadi" },
  { value: "installment", label: "Bo'lib to'lash", hint: "Umumiy summa teng qismlarga bo'linadi" },
];

const RECURRING: Interval[] = ["daily", "weekly", "monthly", "quarterly", "yearly"];
const INSTALLMENT: Interval[] = ["weekly", "monthly", "quarterly"];

export default function ExpenseForm({
  categories,
  departments,
  vendors,
  currencies,
  onClose,
  onSaved,
  onDenied,
}: {
  categories: string[];
  departments: string[];
  vendors: string[];
  currencies: string[];
  onClose: () => void;
  onSaved: () => void;
  onDenied: (message: string) => void;
}) {
  const uid = useId();
  const locale = useLocale();
  const [kind, setKind] = useState<Kind>("once");
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("");
  const [department, setDepartment] = useState("");
  const [vendor, setVendor] = useState("");
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState(currencies[0] ?? "UZS");
  const [due, setDue] = useState(todayYmd());
  const [interval, setIntervalValue] = useState<Interval>("monthly");
  const [until, setUntil] = useState("");
  const [count, setCount] = useState("3");
  const [budget, setBudget] = useState("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);

  const money = useMemo(() => [...new Set([...BASE_CURRENCIES, ...currencies])], [currencies]);
  const total = parseAmount(amount);
  const parts = Number.parseInt(count, 10);
  const share = kind === "installment" && total > 0 && parts >= 2 ? Math.floor(Math.round(total * 100) / parts) / 100 : 0;
  const lastDue = kind === "installment" && parts >= 2 && due ? addInterval(due, interval, parts - 1) : "";

  const pickKind = (k: Kind) => {
    setKind(k);
    setErrors({});
    if (k === "recurring" && !RECURRING.includes(interval)) setIntervalValue("monthly");
    if (k === "installment" && !INSTALLMENT.includes(interval)) setIntervalValue("monthly");
  };

  const attempt = useRef<{ key: string; id: string } | null>(null);
  const submit = async () => {
    if (busy) return;
    const next: Record<string, string> = {};
    if (!category.trim()) next.category = "Kategoriya kiriting.";
    if (kind === "installment" && share <= 0) next.amount = "To‘lov miqdori yetarli emas.";
    if (!title.trim()) next.title = "Xarajat nomini kiriting.";
    if (!(total > 0)) next.amount = "Summani to'g'ri kiriting, masalan 1 500 000.";
    if (!due) next.due_date = "To'lov muddatini tanlang.";
    const budgetValue = budget.trim() ? parseAmount(budget) : 0;
    if (Number.isNaN(budgetValue)) next.budget = "Byudjet summasini to'g'ri kiriting.";
    if (kind === "recurring" && until && due && until < due) next.until = "Tugash sanasi birinchi muddatdan oldin bo'lmasin.";
    if (kind === "installment" && !(parts >= 2 && parts <= 60)) next.count = "To'lovlar soni 2 dan 60 gacha bo'lsin.";
    setErrors(next);
    if (Object.keys(next).length) return;

    const label = money.includes(currency) ? currency : "UZS";
    const planNote = kind === "installment" ? `Bo'lib to'lash: ${parts} ta to'lov, jami ${moneyText(total, label, locale)}.` : "";
    const body: NewExpense = {
      title: title.trim(),
      category: category.trim(),
      department: department.trim(),
      vendor: vendor.trim(),
      amount: kind === "installment" ? share : total,
      installment_total: kind === "installment" ? total : null,
      currency: label,
      due_date: due,
      interval: kind === "once" ? "once" : interval,
      until: kind === "recurring" ? until || null : kind === "installment" ? lastDue : null,
      budget: budgetValue,
      note: [planNote, note.trim()].filter(Boolean).join("\n"),
    };
    setBusy(true);
    setFailure("");
    try {
      const key = JSON.stringify(body);
      if (attempt.current?.key !== key) attempt.current = { key, id: newRequestId() };
      await createExpense(body, attempt.current.id);
      attempt.current = null;
      onSaved();
    } catch (e) {
      const f = failureOf(e);
      if (f.kind === "forbidden") {
        onDenied(f.message);
        return;
      }
      setErrors(f.fields);
      setFailure(f.message);
    } finally {
      setBusy(false);
    }
  };

  const err = (k: string) => errors[k];
  const field = (k: string) => (err(k) ? { "aria-invalid": true, "aria-describedby": `${uid}-${k}-e` } : {});
  const msg = (k: string) =>
    err(k) ? (
      <p id={`${uid}-${k}-e`} className="xd-err" role="alert">
        {err(k)}
      </p>
    ) : null;

  return (
    <Sheet
      title="Yangi xarajat"
      lead="Xarajat turini o'zingiz belgilaysiz. Kategoriya va bo'limlar ro'yxati sizning yozuvlaringizdan hosil bo'ladi."
      onClose={onClose}
      foot={
        <>
          <button type="button" className="xd-btn xd-btn--ghost" onClick={onClose} disabled={busy}>
            Bekor qilish
          </button>
          <button type="button" className="xd-btn xd-btn--pri" onClick={() => void submit()} disabled={busy}>
            {busy ? "Saqlanmoqda…" : "Saqlash"}
          </button>
        </>
      }
    >
      <form
        className="xd-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="xd-kinds" role="radiogroup" aria-label="To'lov tartibi">
          {KINDS.map((k) => (
            <button key={k.value} type="button" role="radio" aria-checked={kind === k.value} className={kind === k.value ? "xd-kind is-on" : "xd-kind"} onClick={() => pickKind(k.value)}>
              <b>{k.label}</b>
              <span>{k.hint}</span>
            </button>
          ))}
        </div>

        <div className="xd-f">
          <label htmlFor={`${uid}-title`}>Nomi</label>
          <input id={`${uid}-title`} data-autofocus className="xd-input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder="Masalan, ofis ijarasi" {...field("title")} />
          {msg("title")}
        </div>

        <div className="xd-grid">
          <div className="xd-f">
            <label htmlFor={`${uid}-category`}>Kategoriya</label>
            <input id={`${uid}-category`} className="xd-input" list={`${uid}-cats`} value={category} onChange={(e) => setCategory(e.target.value)} maxLength={80} placeholder="O'zingiz yozing" {...field("category")} />
            <datalist id={`${uid}-cats`}>
              {categories.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
            {msg("category")}
          </div>
          <div className="xd-f">
            <label htmlFor={`${uid}-department`}>Bo'lim</label>
            <input id={`${uid}-department`} className="xd-input" list={`${uid}-deps`} value={department} onChange={(e) => setDepartment(e.target.value)} maxLength={80} placeholder="Qaysi bo'lim hisobidan" {...field("department")} />
            <datalist id={`${uid}-deps`}>
              {departments.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
            {msg("department")}
          </div>
        </div>

        <div className="xd-f">
          <label htmlFor={`${uid}-vendor`}>Yetkazib beruvchi</label>
          <input id={`${uid}-vendor`} className="xd-input" list={`${uid}-vend`} value={vendor} onChange={(e) => setVendor(e.target.value)} maxLength={120} placeholder="Kimga to'lanadi" {...field("vendor")} />
          <datalist id={`${uid}-vend`}>
            {vendors.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
          {msg("vendor")}
        </div>

        <div className="xd-grid xd-grid--money">
          <div className="xd-f">
            <label htmlFor={`${uid}-amount`}>{kind === "installment" ? "Umumiy summa" : "Summa"}</label>
            <input id={`${uid}-amount`} className="xd-input xd-num" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0" autoComplete="off" {...field("amount")} />
            {msg("amount")}
          </div>
          <div className="xd-f">
            <label htmlFor={`${uid}-currency`}>Valyuta</label>
            <select id={`${uid}-currency`} className="xd-input" value={currency} onChange={(e) => setCurrency(e.target.value)}>
              {money.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="xd-grid">
          <div className="xd-f">
            <span className="xd-lbl" id={`${uid}-due-l`}>
              {kind === "once" ? "To'lov muddati" : "Birinchi to'lov muddati"}
            </span>
            <DatePicker value={due} onChange={setDue} ariaLabel={kind === "once" ? "To'lov muddati" : "Birinchi to'lov muddati"} placeholder="Sanani tanlang" />
            {msg("due_date")}
          </div>
          {kind !== "once" ? (
            <div className="xd-f">
              <label htmlFor={`${uid}-interval`}>{kind === "installment" ? "To'lovlar oralig'i" : "Takrorlanishi"}</label>
              <select id={`${uid}-interval`} className="xd-input" value={interval} onChange={(e) => setIntervalValue(e.target.value as Interval)}>
                {(kind === "installment" ? INSTALLMENT : RECURRING).map((i) => (
                  <option key={i} value={i}>
                    {INTERVAL_LABEL[i]}
                  </option>
                ))}
              </select>
              {msg("interval")}
            </div>
          ) : null}
        </div>

        {kind === "recurring" ? (
          <div className="xd-f">
            <span className="xd-lbl">Tugash sanasi (ixtiyoriy)</span>
            <DatePicker value={until} onChange={setUntil} ariaLabel="Tugash sanasi" placeholder="Muddatsiz" min={due || undefined} />
            <p className="xd-help">Bo'sh qoldirsangiz, to'lov seriyani to'xtatguningizcha davom etadi.</p>
            {msg("until")}
          </div>
        ) : null}

        {kind === "installment" ? (
          <div className="xd-f">
            <label htmlFor={`${uid}-count`}>To'lovlar soni</label>
            <input id={`${uid}-count`} className="xd-input xd-num" inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value.replace(/\D/g, "").slice(0, 2))} {...field("count")} />
            {share > 0 ? (
              <p className="xd-help" aria-live="polite">
                Asosiy to‘lov (qoldiq oxirgi to‘lovga qo‘shiladi): <b>{moneyText(share, currency, locale)}</b>
                {lastDue ? ` · oxirgisi ${lastDue.split("-").reverse().join(".")}` : ""}
              </p>
            ) : null}
            {msg("count")}
          </div>
        ) : null}

        <div className="xd-f">
          <label htmlFor={`${uid}-budget`}>Bo'lim byudjeti (ixtiyoriy)</label>
          <input id={`${uid}-budget`} className="xd-input xd-num" inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="Shu bo'lim uchun ajratilgan summa" autoComplete="off" {...field("budget")} />
          <p className="xd-help">Bo'lim va valyuta bo'yicha sarflangan qism byudjet bilan solishtiriladi.</p>
          {msg("budget")}
        </div>

        <div className="xd-f">
          <label htmlFor={`${uid}-note`}>Izoh</label>
          <textarea id={`${uid}-note`} className="xd-input xd-area" rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} {...field("note")} />
          {msg("note")}
        </div>

        {failure ? (
          <p className="xd-fail" role="alert">
            {failure}
          </p>
        ) : null}
        <button type="submit" hidden />
      </form>
    </Sheet>
  );
}
