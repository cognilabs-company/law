"use client";

import { useTranslations } from "next-intl";
import { ArrowRight } from "lucide-react";
import Modal from "@/components/admin/Modal";
import { Link } from "@/i18n/navigation";
import { useAdminPages } from "@/lib/adminPages";
import { useCan } from "@/lib/useCan";
import { placeOf } from "@/lib/workspaceMetrics";
import { FUNNELS, hasShares, rowsOf, type FilterKey, type Metric } from "@/lib/services/workspaceReports";
import { MetricChange } from "./MetricCard";
import MetricChart, { MetricTable, useMetricText } from "./MetricChart";

// One figure opened from its card: what it counts, the filters it was read
// with, all of its rows, and the page where its records are, when this
// account may open that page. The address comes from the registry in code,
// never from a saved layout.
export default function MetricDrawer({ m, now, before, filters, ignored, onClose }: { m: Metric; now: string; before: string; filters: { key: FilterKey; label: string; value: string }[]; ignored: FilterKey[]; onClose: () => void }) {
  const t = useTranslations("ws.reports");
  const td = useTranslations("ws.reports.defs");
  const { say, name, unit } = useMetricText();
  const can = useCan();
  const opens = useAdminPages();
  const href = placeOf(m.key, can);
  const reachable = !!href && opens(href.split("?")[0]);
  const used = filters.filter((f) => !ignored.includes(f.key));

  return (
    <Modal
      open
      onClose={onClose}
      variant="drawer"
      title={name(m)}
      footer={reachable ? <Link className="btn btn--pri" href={href} data-ai-id="admin.reports.open-page">{t("openPage")}<ArrowRight aria-hidden /></Link> : undefined}
    >
      <div className="wsx-admin ws ws-drawer" data-drawer={m.key}>
        <div>
          <p className="ws-card__v"><b>{say(m, m.value)}</b>{m.value !== null && unit(m) ? <span>{unit(m)}</span> : null}</p>
          <MetricChange m={m} />
        </div>
        {td.has(m.key) ? <section><h3>{t("about")}</h3><p>{td(m.key)}</p></section> : null}
        <dl className="ws-facts">
          <div><dt>{t("period")}</dt><dd>{now}</dd></div>
          <div><dt>{t("colBefore")}</dt><dd>{before}</dd></div>
          {used.map((f) => <div key={f.key}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}
        </dl>
        {ignored.length ? <p className="ws-card__n">{t("ignores", { list: ignored.map((f) => t(f)).join(", ") })}</p> : null}
        {m.rows.length ? (
          <section>
            <h3>{t("parts")}</h3>
            {FUNNELS.has(m.key) ? <MetricChart m={m} chart="bars" all /> : null}
            <MetricTable m={m} rows={rowsOf(m)} columns={hasShares(m) ? ["now", "before", "diff", "share"] : ["now", "before", "diff"]} total={hasShares(m)} />
          </section>
        ) : <p className="ws-card__n">{t("noParts")}</p>}
      </div>
    </Modal>
  );
}
