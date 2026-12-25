"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { MessageSquarePlus } from "lucide-react";
import Modal from "@/components/admin/Modal";
import Select from "@/components/Select";
import { errDetail, logApiError } from "@/lib/http";
import { notify } from "@/lib/toast";
import { wsText } from "@/lib/workspaceText";
import { requestMetric, resolveRequest, type DevRequest, type Metric, type ReportSpace } from "@/lib/services/workspaceReports";

const TONE = { new: "gray", doing: "blue", done: "ok" } as const;

// A figure that is not there yet: asked for here, taken up and finished by
// the developer, and marked "new" for its owner until they have seen it. The
// owner's cards are never rearranged for them.
export default function MetricRequests({ space, items, developer, metrics, asking, onAsk, onChanged }: { space: ReportSpace; items: DevRequest[]; developer: boolean; metrics: Metric[]; asking: boolean; onAsk: (v: boolean) => void; onChanged: () => void }) {
  const t = useTranslations("ws.requests");
  const locale = useLocale();
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [ready, setReady] = useState<Record<string, string>>({});
  // Only in the developer's own space are other people's requests listed.
  const works = developer && space === "developer";

  async function send() {
    if (busy || !title.trim()) return;
    setBusy("new");
    setErr("");
    try {
      await requestMetric(space, title.trim(), text.trim());
      notify.success(t("sent"));
      setTitle("");
      setText("");
      onAsk(false);
      onChanged();
    } catch (e) {
      logApiError("workspace.request", e);
      setErr(errDetail(e) || t("failed"));
    } finally {
      setBusy("");
    }
  }
  async function set(r: DevRequest, status: "doing" | "done" | "seen") {
    if (busy) return;
    setBusy(r.id);
    try {
      await resolveRequest(r.id, status, status === "done" ? (ready[r.id] ?? "") : "");
      onChanged();
    } catch (e) {
      notify.error(errDetail(e) || t("failed"));
    } finally {
      setBusy("");
    }
  }

  return (
    <>
      {items.length || works ? (
        <section className="wsx-asec" data-ai-id="admin.reports.requests">
          <div className="ws-req__h">
            <h2 className="cx-h3">{t(works ? "titleDev" : "title")}</h2>
            <button type="button" className="btn btn--line btn--sm" onClick={() => onAsk(true)}><MessageSquarePlus />{t("ask")}</button>
          </div>
          {!items.length ? <p className="wsx-note">{t("empty")}</p> : null}
          <ul className="ws-req">
            {items.map((r) => (
              <li key={r.id}>
                <div className="ws-req__m">
                  <b>{r.title}</b>
                  {r.description ? <p>{r.description}</p> : null}
                </div>
                {r.unseen && !works ? <span className="wsx-pill wsx-pill--warn">{t("fresh")}</span> : null}
                <span className={`wsx-pill wsx-pill--${TONE[r.status]}`}>{t(`status.${r.status}`)}</span>
                {works && r.status !== "done" ? (
                  <div className="ws-req__acts">
                    {r.status === "new" ? <button type="button" className="btn btn--line btn--sm" disabled={!!busy} onClick={() => void set(r, "doing")}>{t("take")}</button> : null}
                    <Select value={ready[r.id] ?? ""} onChange={(v) => setReady({ ...ready, [r.id]: v })} ariaLabel={t("metric")} options={[{ value: "", label: t("noMetric") }, ...metrics.map((m) => ({ value: m.key, label: wsText(m.label, locale) }))]} />
                    <button type="button" className="btn btn--pri btn--sm" disabled={!!busy} onClick={() => void set(r, "done")}>{t("finish")}</button>
                  </div>
                ) : r.unseen && !works ? (
                  <button type="button" className="btn btn--line btn--sm" disabled={!!busy} onClick={() => void set(r, "seen")}>{t("seen")}</button>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <Modal
        open={asking}
        onClose={() => onAsk(false)}
        title={t("ask")}
        description={t("askText")}
        size="sm"
        busy={busy === "new"}
        dirty={!!title.trim() || !!text.trim()}
        footer={
          <>
            <button type="button" className="btn btn--line" onClick={() => onAsk(false)} disabled={!!busy}>{t("cancel")}</button>
            <button type="button" className="btn btn--pri" onClick={() => void send()} disabled={!!busy || !title.trim()}>{t("send")}</button>
          </>
        }
      >
        <div className="ws-form">
          <label className="wsx-field">
            <span className="wsx-field__l">{t("name")}</span>
            <input className="wsx-input" value={title} maxLength={150} onChange={(e) => setTitle(e.target.value)} placeholder={t("namePh")} />
          </label>
          <label className="wsx-field">
            <span className="wsx-field__l">{t("text")}</span>
            <textarea className="wsx-input wsx-input--area" rows={4} value={text} maxLength={3000} onChange={(e) => setText(e.target.value)} placeholder={t("textPh")} />
          </label>
          {err ? <p className="wsx-err" role="alert">{err}</p> : null}
        </div>
      </Modal>
    </>
  );
}
