"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import Select from "@/components/Select";
import { Link } from "@/i18n/navigation";
import { IconBriefcase, IconExternal, IconInfo } from "@/components/icons";
import { errKey, intakeEligible, linesOf, root, useData, write, type CaseCard, type ErrKey } from "./model";
import { Head, Lines, Wait, useAim, type Aim } from "./bits";
import { pingDesk } from "./plan";
import { ProInterview } from "./ProInterview";

const SECTIONS = ["summary", "facts", "risks", "deadlines", "missing", "tasks", "advice"] as const;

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
      <Head id="tha-case-h" icon={<IconBriefcase />} title={t("title")} lead={data.enabled ? t("on") : t("off")}>
        <Link className="btn btn--line btn--sm" href={`/portal/${role}/marketplace-orders/${encodeURIComponent(order)}`}>
          <IconExternal aria-hidden="true" />
          {t("openOrder")}
        </Link>
      </Head>
      <div className="tha-field">
        <span id="tha-case-mode">{t("mode")}</span>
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
      <div className="tha-brief">
        {SECTIONS.map((k) => {
          const v = data[k];
          if (!linesOf(v).length) return null;
          return (
            <div key={k} className={`tha-brief__s tha-brief__s--${k}`} {...(k === "deadlines" ? { "data-aim": "deadlines", tabIndex: -1 } : {})}>
              <h3>{t(`s.${k}`)}</h3>
              <Lines data={v} aim={k === "deadlines" ? "deadline" : undefined} />
            </div>
          );
        })}
      </div>
    </section>
  );
}
