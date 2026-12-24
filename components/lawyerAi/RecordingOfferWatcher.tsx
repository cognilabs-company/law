"use client";

import { useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import { useAuth } from "@/lib/auth";
import { notify } from "@/lib/toast";
import { subscribeUserEvents } from "@/lib/userSocket";
import { acceptRecording, recordingEventOf } from "@/lib/lawyerAi/api";
import { laiErrorKind, noteLaiError } from "@/lib/lawyerAi/gate";

// After an in-app call recorded with consent the server offers the
// recording (lawyer_recording.offered): ask "Matnga aylantiraymi?" right
// away, on any page. Accepting starts the transcription; the recordings tab
// shows the same question for an offer missed here.
export default function RecordingOfferWatcher() {
  const { session } = useAuth();
  const t = useTranslations("lawyerAi.rec");
  const seller = session?.role === "advocate" || session?.role === "lawyer";
  const asked = useRef(new Set<string>());

  useEffect(() => {
    if (!seller) return;
    return subscribeUserEvents((e) => {
      const ev = String(e.event ?? "");
      const n = (e.notification ?? {}) as Record<string, unknown>;
      const kind = ev === "notification.created" ? String(n.kind ?? (n.data as Record<string, unknown> | undefined)?.event ?? "") : ev;
      if (kind !== "lawyer_recording.offered") return;
      const hit = recordingEventOf(e);
      if (!hit || asked.current.has(hit.id)) return;
      asked.current.add(hit.id);
      const id = `lai-offer-${hit.id}`;
      notify.info(t("offerAsk"), {
        id,
        sticky: true,
        body: t("offerBody"),
        action: {
          label: t("accept"),
          onClick: () => {
            acceptRecording(hit.id).then(
              () => notify.success(t("accepted"), { id }),
              (err) => {
                if (noteLaiError("recordings", err)) return notify.dismiss(id);
                notify.error(laiErrorKind(err) === "consent" ? t("needConsent") : t("acceptFailed"), { id, error: err });
              },
            );
          },
        },
      });
    });
  }, [seller, t]);

  return null;
}
