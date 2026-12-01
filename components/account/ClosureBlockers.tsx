"use client";

import "@/components/auth/accountClosure.css";
import type { ReactElement } from "react";
import { useLocale, useTranslations } from "next-intl";
import { isClosureBlockerKind, type ClosureBlocker } from "@/lib/services/accountClosure";
import { dateTimeFull } from "@/lib/date";

// Every blocker the server returned, each with its own label. The server's
// title is shown only as a description under the label.
export default function ClosureBlockers({ blockers, renewOff }: { blockers: ClosureBlocker[]; renewOff?: boolean }): ReactElement {
  const t = useTranslations("accountClosure.kinds");
  const tb = useTranslations("accountClosure.blocked");
  const locale = useLocale();
  return (
    <ul className="aclose__list" data-ai-id="account.closure.blockers" data-ai-type="list">
      {blockers.map((b, i) => {
        const renew = renewOff ? false : b.autoRenew;
        return (
          <li key={`${b.kind}-${b.id || i}`} className="aclose__item" data-kind={b.kind}>
            <b>{isClosureBlockerKind(b.kind) ? t(b.kind) : t("other")}</b>
            {b.title ? <span>{b.title}</span> : null}
            {b.endsAt || renew !== undefined ? (
              <small>
                {[b.endsAt ? tb("endsAt", { date: dateTimeFull(b.endsAt, locale) }) : "", renew === true ? tb("renewOn") : renew === false ? tb("renewOff") : ""].filter(Boolean).join(" · ")}
              </small>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
