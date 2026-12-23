"use client";

import { useId, useState } from "react";
import { errorCode } from "@/lib/http";
import { notify } from "@/lib/toast";
import { IconSend } from "@/components/icons";
import { replyAgentRun } from "@/lib/services/agentControls";
import { useAgentText } from "./shared";

const MAX = 4000;

// The answer to a run parked on a question (POST /agent/runs/{id}/reply):
// the lawyer's own, or the client's reply passed on by the lawyer. The run
// goes on a moment later, so the form gives way to a "sent" line.
export default function AgentReply({ runId, client, onSent }: { runId: string; client?: boolean; onSent: () => void }) {
  const { t, failure } = useAgentText();
  const id = useId();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [sent, setSent] = useState(false);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const message = text.trim();
    if (!message) {
      setProblem(t("rp.empty"));
      return;
    }
    setBusy(true);
    setProblem("");
    try {
      await replyAgentRun(runId, message);
      setSent(true);
      notify.success(t("rp.sent"), { id: `agent-reply-${runId}` });
      onSent();
    } catch (x) {
      setProblem(failure(x));
      // The run moved on by itself: show its current state.
      if (errorCode(x) === "run_not_waiting_for_reply") onSent();
    } finally {
      setBusy(false);
    }
  }

  if (sent) return <p className="agc-ok agc-wide" role="status">{t("rp.sent")}</p>;
  return (
    <form className="agc-approval" onSubmit={send} noValidate>
      <label className="agc-lbl" htmlFor={id}>{client ? t("rp.clientLabel") : t("rp.label")}</label>
      <textarea id={id} className="agc-ta" maxLength={MAX} value={text} disabled={busy} placeholder={client ? t("rp.clientPh") : t("rp.ph")} aria-invalid={!!problem} aria-describedby={problem ? `${id}-e` : undefined} onChange={(e) => { setText(e.target.value); setProblem(""); }} />
      {problem ? <p className="agc-hint is-err" id={`${id}-e`} role="alert">{problem}</p> : null}
      <div className="agc-acts">
        <button type="submit" className="btn btn--pri btn--sm" disabled={busy}><IconSend />{busy ? t("sending") : t("rp.send")}</button>
      </div>
    </form>
  );
}
