"use client";

import "./wsos.css";
import "./clientSos.css";
import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ChevronRight, FileText, Gavel, Headset } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { shortDateTime } from "@/lib/date";
import type { SosKind, SosRecord } from "@/lib/services/clientSos";
import { caseHref } from "./ClientCaseCards";
import { Tile } from "@/components/ui/fresh";
import { caseHead } from "./format";

const ICON = { call: Headset, document: FileText, attendance: Gavel } as const;
const SHOWN = 4;

// What a history row needs; a record from GET /sos/me fits as it is.
export type ClosedCase = Pick<SosRecord, "id" | "status" | "category" | "title" | "createdAt"> & { kind: SosKind; reason?: string };

// The client's closed cases (§4 C, §7 W12): delivered, finished, expired,
// cancelled and false alarms. A case that ran out says so here, with what to
// do next, instead of vanishing from the page. Each row opens the case.
export default function ClientCaseHistory({ items }: { items: ClosedCase[] }) {
  const t = useTranslations("wsos");
  const locale = useLocale();
  const [all, setAll] = useState(false);
  if (!items.length) return null;
  const shown = all ? items : items.slice(0, SHOWN);
  return (
    <section className="sch" aria-labelledby="wsx-hist-h" data-ai-id="sos.history">
      <h2 className="cx-h3" id="wsx-hist-h">
        {t("history.title")} <span className="cx-count">{items.length}</span>
      </h2>
      <ul className="wsx-hist" id="wsx-hist-list">
        {shown.map((r) => {
          const Ic = ICON[r.kind];
          const head = caseHead(t, r);
          const note = r.reason || (head.tone === "gray" ? head.note : "");
          return (
            <li key={r.id}>
              <Link className="wsx-histrow" href={caseHref(r.id)} data-case={r.id} data-status={r.status}>
                <Tile tone={head.tone === "ok" ? "green" : head.tone === "err" ? "rose" : "slate"} px={46}><Ic /></Tile>
                <span className="wsx-case__m">
                  <span className="wsx-case__top">
                    <b className="wsx-case__t">{head.title}</b>
                    <span className={`wsx-pill wsx-pill--${head.tone}`}>{head.status}</span>
                  </span>
                  {note ? <span className="wsx-case__s">{note}</span> : null}
                  {r.createdAt ? <span className="wsx-note">{shortDateTime(r.createdAt, locale)}</span> : null}
                </span>
                <ChevronRight className="wsx-histrow__go" aria-hidden />
              </Link>
            </li>
          );
        })}
      </ul>
      {items.length > SHOWN ? (
        <button type="button" className="btn btn--line btn--sm wsx-self" onClick={() => setAll((v) => !v)} aria-expanded={all} aria-controls="wsx-hist-list" data-ai-id="sos.history.all">
          {all ? t("history.less") : t("history.all", { n: items.length })}
        </button>
      ) : null}
    </section>
  );
}
