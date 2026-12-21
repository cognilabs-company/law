"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { notify } from "@/lib/toast";
import { fmtDateTime } from "@/lib/date";
import { humanizeSlug } from "@/lib/lawyers";
import { EmptyState } from "@/components/portal/DataState";
import { IconArrowRight, IconCircleCheck, IconClipboardCheck, IconRefresh } from "@/components/icons";
import { errKey, useData, write, type Decision, type ErrKey } from "./model";
import { Head, Lines, Wait } from "./bits";

// Reviewed sends (contract "Reviewed sends and spoken decisions"): an edit is
// saved first and does not send anything; the refreshed draft, with its new
// hash, has to be reviewed again before approval. A 409 reloads the latest
// state and asks for a fresh decision.
function Review({ item, reload }: { item: Decision; reload: () => void }) {
  const t = useTranslations("thAgent.approvals");
  const te = useTranslations("thAgent.err");
  const locale = useLocale();
  const original = item.client_message?.body_text ?? "";
  const [draft, setDraft] = useState(original);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrKey | "">("");
  const path = `/agent/approvals/${encodeURIComponent(item.id)}`;
  const edited = !!item.client_message && draft !== original;
  async function submit(action: "edit" | "approve" | "reject") {
    setBusy(true);
    setError("");
    try {
      if (action === "edit") {
        await write(`${path}/message`, { body_text: draft, payload_hash: item.payload_hash }, "PATCH");
        notify.info(t("editSaved"));
      } else {
        await write(`${path}/decision`, { decision: action, channel: "in_app", payload_hash: item.payload_hash });
        notify.success(action === "approve" ? t("approved") : t("rejected"));
      }
      reload();
    } catch (e) {
      const k = errKey(e);
      setError(k);
      setBusy(false);
      // Stale hash or a timeout: read the live state before anything else.
      if (k === "stale" || k === "down" || k === "generic") reload();
    }
  }
  const kindKey = `kind.${item.action_type.replace(/[^a-zA-Z0-9]+/g, "_")}`;
  const kind = t.has(kindKey) ? t(kindKey) : humanizeSlug(item.action_type.split(".").pop() || item.action_type);
  return (
    <div className="tha-review">
      <div className="tha-review__meta">
        <span className="tha-tag">{kind}</span>
        {item.risk ? <span className={`tha-tag tha-tag--${item.risk}`}>{t.has(`risk.${item.risk}`) ? t(`risk.${item.risk}`) : item.risk}</span> : null}
        {item.expires_at ? <small>{t("expires", { at: fmtDateTime(item.expires_at, locale) })}</small> : null}
      </div>
      {item.client_message ? (
        <label className="tha-field tha-field--block">
          <span>{t("to", { name: item.client_message.client_name || t("client") })}</span>
          <textarea data-unsaved={edited} maxLength={2000} rows={5} value={draft} disabled={busy} onChange={(e) => setDraft(e.target.value)} />
        </label>
      ) : (
        <Lines data={item.payload} empty={t("noPreview")} />
      )}
      <p className="tha-mute">{edited ? t("editFirst") : t("notSentYet")}</p>
      <div className="tha-row">
        <button type="button" className="btn btn--line btn--sm tha-danger" disabled={busy} onClick={() => void submit("reject")}>{t("reject")}</button>
        <span className="tha-row__grow" />
        {edited ? (
          <>
            <button type="button" className="btn btn--line btn--sm" disabled={busy} onClick={() => setDraft(original)}>{t("undo")}</button>
            <button type="button" className="btn btn--pri btn--sm" disabled={busy || draft.trim().length < 10} onClick={() => void submit("edit")}>{t("saveEdit")}</button>
          </>
        ) : (
          <button
            type="button"
            className="btn btn--pri btn--sm"
            disabled={busy || !item.payload_hash || (item.action_type === "agent.client_message.send" && !item.client_message)}
            onClick={() => void submit("approve")}
          >
            <IconCircleCheck aria-hidden="true" />
            {item.client_message ? t("approveSend") : t("approve")}
          </button>
        )}
      </div>
      {error ? <p className="tha-warn" role="alert">{te(error)}</p> : null}
    </div>
  );
}

function Opened({ id, reload }: { id: string; reload: () => void }) {
  const t = useTranslations("thAgent.approvals");
  const q = useData<Decision>(`/agent/approvals/${encodeURIComponent(id)}`);
  if (!q.data) return <Wait {...q} rows={2} />;
  if (q.data.status !== "pending") return <p className="tha-mute" role="status">{t("changed")}</p>;
  return (
    <Review
      key={q.data.payload_hash}
      item={q.data}
      reload={() => {
        q.reload();
        reload();
      }}
    />
  );
}

export function Approvals() {
  const t = useTranslations("thAgent.approvals");
  const q = useData<{ items: Decision[] }>("/agent/approvals?status=pending&limit=100");
  const [open, setOpen] = useState("");
  const items = q.data?.items ?? [];
  return (
    <section className="lx-card lxp-main tha-approvals" aria-labelledby="tha-appr-h">
      <Head id="tha-appr-h" icon={<IconClipboardCheck />} title={t("title")} lead={t("lead")}>
        <button type="button" className="btn btn--line btn--sm" onClick={q.reload}>
          <IconRefresh aria-hidden="true" />
          {t("refresh")}
        </button>
      </Head>
      {!q.data ? (
        <Wait {...q} />
      ) : !items.length ? (
        <EmptyState icon={<IconClipboardCheck />} title={t("empty")} text={t("emptyText")} />
      ) : (
        <ul className="tha-appr">
          {items.map((a) => (
            <li key={a.id} className={`tha-appr__i${open === a.id ? " is-open" : ""}`}>
              <button type="button" className="tha-appr__open" aria-expanded={open === a.id} onClick={() => setOpen(open === a.id ? "" : a.id)}>
                <span className="tha-row__grow">{a.summary || t("untitled")}</span>
                <IconArrowRight aria-hidden="true" />
              </button>
              {open === a.id ? <Opened key={a.id + a.payload_hash} id={a.id} reload={q.reload} /> : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
