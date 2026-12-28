"use client";

import { useTranslations } from "next-intl";
import { Pencil, Phone } from "lucide-react";
import { REGISTER_OTP_METHODS, type OtpDeliveryMethod } from "@/lib/otpDelivery";
import { formatUzSubscriber } from "@/lib/phone";
import OtpMethodPicker from "@/components/auth/OtpMethodPicker";

/** How the code is sent: a card per channel, and the number it goes to. */
export default function MethodStep({
  phone,
  method,
  onMethod,
  onEditPhone,
  disabled,
}: {
  phone: string;
  method: OtpDeliveryMethod;
  onMethod: (m: OtpDeliveryMethod) => void;
  onEditPhone: () => void;
  disabled?: boolean;
}) {
  const t = useTranslations("register");
  return (
    <div className="rf__step">
      <span className="rfx-art rfx-art--way" aria-hidden />
      <h1 className="rf__title">{t("method.title")}</h1>
      <p className="rfx-num" data-ai-private>
        <Phone aria-hidden />
        <b>+998 {formatUzSubscriber(phone)}</b>
        <button type="button" onClick={onEditPhone} disabled={disabled}>
          <Pencil aria-hidden />
          {t("method.edit")}
        </button>
      </p>
      <div className="rfx-ways">
        <OtpMethodPicker name="rf-otp-method" ariaLabel={t("method.title")} methods={REGISTER_OTP_METHODS} value={method} onChange={onMethod} disabled={disabled} />
      </div>
    </div>
  );
}
