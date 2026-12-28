"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import Select from "@/components/Select";
import { Link } from "@/i18n/navigation";
import { IconExternal, IconInfo } from "@/components/icons";
import { AlertTriangle, BriefcaseBusiness, FileQuestion, Hourglass, ListChecks, ListTree, Route, ScrollText, type LucideIcon } from "lucide-react";
import { Tile, type Tone } from "@/components/ui/fresh";
import { errKey, intakeEligible, linesOf, root, useData, write, type CaseCard, type ErrKey } from "./model";
import { CaseName, Lines, Wait, useAim, type Aim } from "./bits";
import { pingDesk } from "./plan";
import { ProInterview } from "./ProInterview";

const SECTIONS = ["summary", "facts", "risks", "deadlines", "missing", "tasks", "advice"] as const;

const LOOK: Record<(typeof SECTIONS)[number], [LucideIcon, Tone]> = { summary: [ScrollText, "blue"], facts: [ListTree, "teal"], risks: [AlertTriangle, "rose"], deadlines: [Hourglass, "amber"], missing: [FileQuestion, "violet"], tasks: [ListChecks, "blue"], advice: [Route, "green"] };

// The order's case card: whether the agent works on it (inherit, on, off),
// the interview invitation and the brief. Empty sections are normal while
// no brief exists yet.
export function CasePanel({ order, intake, calls, role, label, aim }: { order: string; intake: boolean; calls: boolean; role: string; label: string; aim?: Aim }) {
  const t = useTranslations("thAgent.case");
  const te = useTranslations("thAgent.err");
  const path = `${root}/cases/${encodeURIComponent(order)}`;
  const q = useData<CaseCard>(path);
  const [failure, setFailure] = useState<ErrKey | "">("");
  const [busy, setBusy] = useState(false);
  const data = q.data;
  const missed = useAim(aim, !!data);
  if (!data) {
    return (
      <section className="lx-card lxp-main">
        <Wait {...q} />
      </section>
    );
  }
  async function change(v: string) {
    if (!data || busy) return;
    setBusy(true);
    try {
      await write(path, { revision: data.revision, enabled: v === "null" ? null : v === "true" }, "PUT");
      setFailure("");
    } catch (err) {
      setFailure(errKey(err));
    } finally {
      setBusy(false);
      q.reload();
      pingDesk();
    }
  }
  // Deadlines and tasks can be there before the brief itself is written.
  const noBrief = data.brief_ready === false || SECTIONS.every((k) => !linesOf(data[k]).length);
  return (
    <section className="lx-card lxp-main tha-case" aria-labelledby="tha-case-h">
      <div className="tha-case__h">
        <Tile tone={data.enabled ? "blue" : "slate"} solid={!!data.enabled} px={52}><BriefcaseBusiness /></Tile>
        <div className="tha-head__t">
          <h2 id="tha-case-h"><span className="sr-only">{t("title")}: </span><CaseName text={label} /></h2>
          <small>{data.enabled ? t("on") : t("off")}</small>
        </div>
        <div className="tha-case__mode">
          <span id="tha-case-mode" className="sr-only">{t("mode")}</span>
          <Select
            labelId="tha-case-mode"
            value={String(data.override)}
            disabled={busy}
            onChange={(v) => void change(v)}
            options={[
              { value: "null", label: t("inherit") },
              { value: "true", label: t("enabled") },
              { value: "false", label: t("disabled") },
            ]}
          />
        </div>
        <Link className="tha-ico" href={`/portal/${role}/marketplace-orders/${encodeURIComponent(order)}`} aria-label={t("openOrder")} title={t("openOrder")}>
          <IconExternal aria-hidden="true" />
        </Link>
      </div>
      {failure ? <p className="tha-warn" role="alert">{te(failure)}</p> : null}
      {intake && data.enabled ? <ProInterview order={order} status={data.status} label={label} calls={calls} /> : null}
      {!data.enabled || !intake || !intakeEligible(order, data.status) ? (
        <p className="tha-info">
          <IconInfo aria-hidden="true" />
          {!data.enabled ? t("ivOffCase") : !intake ? t("ivOffRight") : t("ivClosed")}
        </p>
      ) : null}
      {missed ? <p className="tha-warn" role="alert">{t("deadlineGone")}</p> : null}
      {noBrief ? <p className="tha-mute">{t("noBrief")}</p> : null}
      <div className="tha-brief fx-in">
        {SECTIONS.map((k) => {
          const v = data[k];
          if (!linesOf(v).length) return null;
          const [Icon, tone] = LOOK[k];
          return (
            <div key={k} className={`tha-brief__s tha-brief__s--${k} t-${tone}`} {...(k === "deadlines" ? { "data-aim": "deadlines", tabIndex: -1 } : {})}>
              <h3><Tile tone={tone} px={32}><Icon /></Tile>{t(`s.${k}`)}</h3>
              <Lines data={v} aim={k === "deadlines" ? "deadline" : undefined} />
            </div>
          );
        })}
      </div>
    </section>
  );
}
