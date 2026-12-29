"use client";

import { useTranslations } from "next-intl";
import { Headset, PhoneCall } from "lucide-react";
import SupportPhone from "@/components/support/SupportPhone";

// Nobody has answered this case yet: it is with the operators, and the client
// may call them first. The rings say the call is still going out.
export default function OperatorReach() {
  const t = useTranslations("wsos.op.reach");
  return (
    <div className="sc-reach">
      <span className="sc-reach__ic" aria-hidden="true">
        <i />
        <i />
        <i />
        <Headset />
      </span>
      <span className="sc-reach__m">
        <b>{t("title")}</b>
        <span>{t("text")}</span>
      </span>
      <span className="sc-reach__call">
        <span className="sc-reach__ph" aria-hidden="true">
          <PhoneCall />
        </span>
        <span>
          <small>{t("call")}</small>
          <SupportPhone icon={false} aiId="sos.op.phone" />
        </span>
      </span>
    </div>
  );
}
