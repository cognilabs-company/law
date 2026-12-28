"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { formatUzSubscriber, uzSubscriber, isValidUzPhone } from "@/lib/phone";

/** The number the code will go to: one field. The page's own footer button
    submits this form (formId). */
export default function PhoneStep({
  phone,
  onChange,
  formId,
  onDone,
}: {
  phone: string;
  onChange: (v: string) => void;
  formId: string;
  onDone: () => void;
}) {
  const t = useTranslations("register.phone");
  const [bad, setBad] = useState(false);

  return (
    <div className="rf__step">
      <span className="rfx-art" aria-hidden />
      <h1 className="rf__title">{t("title")}</h1>
      <form
        id={formId}
        className="cform rfx-form rfx-form--one"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (isValidUzPhone(phone)) onDone();
          else setBad(true);
        }}
      >
        <div>
          <label htmlFor="rf-phone" className="sr-only">{t("label")}</label>
          <div className="phonf">
            <span className="phonf__cc">+998</span>
            <input
              id="rf-phone"
              type="tel"
              inputMode="tel"
              value={formatUzSubscriber(phone)}
              onChange={(e) => {
                const d = uzSubscriber(e.target.value);
                onChange(d ? "+998" + d : "");
                setBad(false);
              }}
              placeholder="90 123 45 67"
              autoComplete="tel"
              autoFocus
              aria-invalid={bad || undefined}
              aria-describedby={bad ? "rf-phone-err" : undefined}
            />
          </div>
        </div>
        {bad ? <p id="rf-phone-err" className="rf__err" role="alert">{t("invalid")}</p> : null}
      </form>
    </div>
  );
}
