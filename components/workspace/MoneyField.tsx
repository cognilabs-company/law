"use client";

import { useState } from "react";
import { useLocale } from "next-intl";
import { fmtNum } from "@/lib/date";
import { moneyDecimal, moneyEdit, moneySeparator, moneyText } from "@/components/admin/studio/sx/form/logic";

// An amount typed with its thousands apart ("1 250 000"), up to two decimals.
export default function MoneyField({ value, onChange, label, placeholder, invalid, disabled, describedBy }: { value: number | undefined; onChange: (v: number | undefined) => void; label: string; placeholder?: string; invalid?: boolean; disabled?: boolean; describedBy?: string }) {
  const locale = useLocale();
  const sep = moneySeparator(fmtNum(1000, locale));
  const dec = moneyDecimal(sep);
  const [draft, setDraft] = useState<{ text: string; value: number | undefined } | null>(null);
  const shown = draft && draft.value === value ? draft.text : moneyText(value, sep, dec);
  return (
    <input
      className="wsx-input wsx-input--num"
      inputMode="decimal"
      autoComplete="off"
      value={shown}
      disabled={disabled}
      placeholder={placeholder}
      aria-label={label}
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      onChange={(e) => {
        const el = e.currentTarget;
        const step = moneyEdit(el.value, el.selectionStart ?? el.value.length, sep, dec);
        const v = step.invalid || step.value === undefined ? undefined : Math.round(step.value * 100) / 100;
        setDraft({ text: step.text, value: v });
        onChange(v);
        requestAnimationFrame(() => {
          if (document.activeElement === el) el.setSelectionRange(step.caret, step.caret);
        });
      }}
      onBlur={() => setDraft(null)}
    />
  );
}
