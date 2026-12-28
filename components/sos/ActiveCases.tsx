"use client";

import "./clientSos.css";
import { useTranslations } from "next-intl";
import { ChevronRight, FileText, Gavel, Headset } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { Ring, Tile, type Tone } from "@/components/ui/fresh";
import type { SosRecord } from "@/lib/services/clientSos";
import { fmtCountdown, secondsLeft } from "@/lib/services/workspaceSos";
import { caseHref, progressOf } from "./ClientCaseCards";
import { caseHead, type CaseTone } from "./format";
import { useNow } from "./useNow";

export type ActiveCase = { kind: "att" | "doc" | "sos"; id: string; rec: Pick<SosRecord, "kind" | "status" | "category" | "title">; until: string; since: string };
const LOOK = { att: [Gavel, "violet"], doc: [FileText, "blue"], sos: [Headset, "rose"] } as const;
const SHADE: Record<CaseTone, Tone> = { blue: "blue", warn: "amber", ok: "green", gray: "slate" };

// What is under way, beside the page: one line each with how far it has come.
// A press opens it in the main column; an operator's case has its own page.
export default function ActiveCases({ items, current, onPick }: { items: ActiveCase[]; current?: string; onPick: (c: ActiveCase) => void }) {
  const t = useTranslations("wsos");
  const now = useNow(items.some((c) => !!c.until));
  if (!items.length) return null;
  return (
    <section className="ax" id="sos-active" aria-labelledby="ax-h" data-ai-id="sos.active">
      <h2 id="ax-h">
        <i className="fx-live" aria-hidden />
        {t("hub.activeTitle")}
        <span className="cx-count">{items.length}</span>
      </h2>
      <ul>
        {items.map((c, i) => {
          const [Icon, tone] = LOOK[c.kind];
          const head = caseHead(t, c.rec);
          const left = c.until ? secondsLeft(c.until, now) : Number.NaN;
          const inner = (
            <>
              <Ring value={progressOf(c.kind, c.rec.status)} tone={tone} px={58} width={7}><Tile tone={tone} px={40}><Icon /></Tile></Ring>
              <span className="ax__m">
                <b>{head.title}</b>
                <small className={`t-${SHADE[head.tone]}`}>{head.status}</small>
              </span>
              {left > 0 && left < 86_400 ? <time className={left < 120 ? "is-late" : undefined}>{fmtCountdown(left)}</time> : <ChevronRight aria-hidden />}
            </>
          );
          return (
            <li key={c.id} style={{ animationDelay: `${i * 55}ms` }}>
              {c.kind === "sos" ? (
                <Link className="ax__r" href={caseHref(c.id)} data-row={c.id} data-status={c.rec.status}>{inner}</Link>
              ) : (
                <button type="button" className="ax__r" aria-current={current === c.id || undefined} onClick={() => onPick(c)} data-row={c.id} data-status={c.rec.status}>{inner}</button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
