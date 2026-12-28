"use client";

import "./work1228.css";
import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Banknote, CircleCheck, MapPin } from "lucide-react";
import { notify } from "@/lib/toast";
import { attendanceDecision, DEST_MAX, faultOf, type AttendanceItem } from "@/lib/services/workspaceSos";
import { faultText } from "./format";

// What the advocate decides after the talk: offer the visit, or close the
// case. In the work panel and in the dialog that opens when the call ends.
// The item may say outright whether a decision is allowed; when it does not,
// the server's answer decides.
export default function DecideForm({ it, onChanged }: { it: AttendanceItem; onChanged: () => Promise<void> | void }) {
  const t = useTranslations("wsos");
  const [dest, setDest] = useState(it.destination);
  const [busy, setBusy] = useState<"" | "finish" | "offer">("");
  const [note, setNote] = useState("");
  const lock = useRef(false);
  const blocked = it.canDecide === false || !!it.activeCallId;

  async function decide(action: "finish" | "offer") {
    if (lock.current || blocked) return;
    lock.current = true;
    setBusy(action);
    setNote("");
    try {
      await attendanceDecision(it.uid, { action, destination: action === "offer" ? dest : undefined });
      notify.success(action === "finish" ? t("work.finished") : t("work.offered"));
      await onChanged();
    } catch (e) {
      const f = faultOf(e);
      if (f === "conflict" || f === "invalid") setNote(t("work.decisionRefused"));
      else setNote(faultText(t, e));
      if (f === "gone") await onChanged();
    } finally {
      lock.current = false;
      setBusy("");
    }
  }

  return (
    <>
      <p>{t("work.decisionWait")}</p>
      <label>
        <span>{t("work.destLabel")}</span>
        <span className="swk-in"><MapPin aria-hidden /><input value={dest} maxLength={DEST_MAX} onChange={(e) => setDest(e.target.value)} disabled={!!busy || blocked} placeholder={t("att.destPh")} data-ai-id="sos.work.destination" /></span>
      </label>
      {note ? <p className="wsx-err" role="alert">{note}</p> : null}
      <div className="swk-decide__a">
        <button type="button" className="btn btn--pri" onClick={() => void decide("offer")} disabled={!!busy || blocked} aria-busy={busy === "offer"} data-ai-id="sos.work.offer">
          <Banknote aria-hidden />
          {t("work.offerVisit")}
        </button>
        <button type="button" className="btn btn--line" onClick={() => void decide("finish")} disabled={!!busy || blocked} aria-busy={busy === "finish"} data-ai-id="sos.work.finish">
          <CircleCheck aria-hidden />
          {t("work.finish")}
        </button>
      </div>
    </>
  );
}
