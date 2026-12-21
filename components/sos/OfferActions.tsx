"use client";

import "./wsos.css";
import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { notify } from "@/lib/toast";
import { answerSosOffer, faultOf } from "@/lib/services/workspaceSos";
import { faultText } from "./format";

const REASONS = ["busy", "area", "far", "other"] as const;
export const SOS_CHANGED = "wsx:sos-changed";
// Other tabs of the same browser drop an offer answered here.
export const OFFER_CHANNEL = "wsx-sos-offer";
export function announceOffer(sosId: string): void {
  window.dispatchEvent(new CustomEvent(SOS_CHANGED, { detail: { sosId } }));
  try {
    const ch = new BroadcastChannel(OFFER_CHANNEL);
    ch.postMessage({ sosId });
    ch.close();
  } catch {
    /* no BroadcastChannel: the other tab finds out on its next read */
  }
}

// Accept or decline one SOS offer (§3). Both buttons lock while a request
// is out; an expired window, a refusal or a 409 ends the offer here and the
// case is re-read — the server picks the next advocate.
export default function OfferActions({ sosId, expired, onDone }: { sosId: string; expired: boolean; onDone: (outcome: "accepted" | "rejected" | "gone") => void }) {
  const t = useTranslations("wsos");
  const [mode, setMode] = useState<"ask" | "reason">("ask");
  const [reason, setReason] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);

  async function send(decision: "accept" | "reject") {
    if (lock.current || expired) return;
    const why = reason === "other" ? text.trim() : reason ? t(`offer.reasons.${reason}`) : "";
    if (decision === "reject" && !why) return;
    lock.current = true;
    setBusy(true);
    try {
      await answerSosOffer(sosId, decision === "accept" ? { decision: "accept" } : { decision: "reject", reason: why });
      notify.success(decision === "accept" ? t("offer.accepted") : t("offer.rejected"));
      announceOffer(sosId);
      onDone(decision === "accept" ? "accepted" : "rejected");
    } catch (e) {
      const f = faultOf(e);
      if (f === "conflict" || f === "gone") {
        notify.info(t("offer.gone"));
        announceOffer(sosId);
        onDone("gone");
      } else notify.error(faultText(t, e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  // The countdown beside these buttons already says the window has closed.
  if (expired) return null;
  if (mode === "reason") {
    return (
      <div className="wsx-offer__reason">
        <p className="wsx-field__l">{t("offer.reasonTitle")}</p>
        <div className="wsx-chips" role="radiogroup" aria-label={t("offer.reasonTitle")}>
          {REASONS.map((r) => (
            <button key={r} type="button" role="radio" aria-checked={reason === r} className={`wsx-chip${reason === r ? " on" : ""}`} onClick={() => setReason(r)} disabled={busy}>
              <span>{t(`offer.reasons.${r}`)}</span>
            </button>
          ))}
        </div>
        {reason === "other" ? <input className="wsx-input" value={text} maxLength={500} onChange={(e) => setText(e.target.value)} placeholder={t("offer.otherPh")} disabled={busy} aria-label={t("offer.otherPh")} /> : null}
        <div className="wsx-offer__acts">
          <button type="button" className="btn btn--line btn--sm" onClick={() => setMode("ask")} disabled={busy}>
            {t("common.back")}
          </button>
          <button type="button" className="btn btn--danger btn--sm" onClick={() => send("reject")} disabled={busy || !reason || (reason === "other" && text.trim().length < 3)} data-ai-id="sos.offer.send-reject">
            {t("offer.sendReject")}
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="wsx-offer__acts">
      <button type="button" className="btn btn--pri btn--sm" onClick={() => send("accept")} disabled={busy} data-ai-id="sos.offer.accept">
        {t("offer.accept")}
      </button>
      <button type="button" className="btn btn--line btn--sm" onClick={() => setMode("reason")} disabled={busy} data-ai-id="sos.offer.reject">
        {t("offer.reject")}
      </button>
    </div>
  );
}
