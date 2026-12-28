"use client";

import "./wsos.css";
import "./clientSos.css";
import { useTranslations } from "next-intl";
import { ArrowRight, CircleCheck, Plus } from "lucide-react";
import { Tile } from "@/components/ui/fresh";
import { Link } from "@/i18n/navigation";
import { caseHref } from "./ClientCaseCards";
import TrialPill from "./TrialPill";

// The advocate has closed the consultation: said where the client was waiting
// for it, instead of an empty form. The case itself is in the history.
export default function AttendanceOver({ id, trial, onNew }: { id: string; trial: boolean; onNew: () => void }) {
  const t = useTranslations("wsos");
  return (
    <section className="wsx-flow lx-card sx-over fx-in" role="status" data-ai-id="sos.att.over">
      <Tile tone="green" solid px={64}><CircleCheck /></Tile>
      <h2 className="cx-h3">{t("att.overTitle")}</h2>
      <p>{t("att.overText")}</p>
      {trial ? <TrialPill /> : null}
      <div className="sx-over__a">
        <Link className="btn btn--pri" href={caseHref(id)}>
          {t("att.overOpen")}
          <ArrowRight aria-hidden />
        </Link>
        <button type="button" className="btn btn--line" onClick={onNew} data-ai-id="sos.att.new">
          <Plus aria-hidden />
          {t("att.overNew")}
        </button>
      </div>
    </section>
  );
}
