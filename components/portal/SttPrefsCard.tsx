"use client";

import "./profile1920.css";
import { useId } from "react";
import { useTranslations } from "next-intl";
import { AudioLines } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { notify } from "@/lib/toast";
import { chooseSttVariant, useSttPrefs } from "@/lib/stt/prefs";
import { variantChip, type SttVariant } from "@/lib/stt/protocol";
import { radioKeys, VariantText } from "@/components/chat/messenger/Dictation";

// The language and alphabet of chat dictation (GET/PUT /me/stt-preferences,
// kd3 contract). The backend opens dictation account by account, so the card
// is shown only where the read answers; everyone else sees nothing new.
// Shared by the client, advocate/lawyer, staff and call-centre profiles,
// next to the notification settings.
export default function SttPrefsCard() {
  const t = useTranslations("secureChat");
  const tv = useTranslations("secureChat.dictVariant");
  const uid = useId();
  const { session } = useAuth();
  const stt = useSttPrefs(session?.id);
  if (stt.status !== "on" || !stt.prefs) return null;
  const prefs = stt.prefs;

  async function pick(v: SttVariant) {
    if (v === prefs.variant) return;
    const ok = await chooseSttVariant(v);
    if (ok) notify.success(t("dictSaved"), { id: "stt-pref" });
    else notify.error(t("dictSaveFailed"), { id: "stt-pref" });
  }

  return (
    <div className="ppanel stt-card" data-ai-target="profile:stt-prefs" data-ai-id="profile.stt-prefs" data-ai-type="section">
      <div className="ppanel__h">
        <b className="ppanel__t" id={`${uid}-t`}>
          <span className="pico">
            <AudioLines />
          </span>
          {t("dictTitle")}
        </b>
      </div>
      <p className="ppanel__note">{t("dictSettingsLead")}</p>
      <div className="prefs prefs--groups">
        <section className="prefs__group" aria-labelledby={`${uid}-g`}>
          <h3 className="cx-h4 prefs__gh" id={`${uid}-g`}>
            {t("dictLanguage")}
          </h3>
          <div className="prefs__rows" role="radiogroup" aria-labelledby={`${uid}-g`} onKeyDown={radioKeys}>
            {prefs.variants.map((v) => {
              const on = v === prefs.variant;
              return (
                <button key={v} type="button" role="radio" aria-checked={on} aria-label={tv(v)} className={`prefs__row stt-card__row${on ? " on" : ""}`} tabIndex={on ? 0 : -1} onClick={() => void pick(v)}>
                  <span className="stt-card__lbl">
                    <span className="stt-card__chip" aria-hidden>
                      {variantChip(v)}
                    </span>
                    <VariantText v={v} />
                  </span>
                  <span className="stt-card__dot" aria-hidden />
                </button>
              );
            })}
          </div>
        </section>
      </div>
      <p className="ppanel__note" style={{ marginTop: 10 }}>
        {t("dictCheck")}
      </p>
    </div>
  );
}
