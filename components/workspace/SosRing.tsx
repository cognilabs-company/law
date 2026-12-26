"use client";

import "@/components/sos/wsos.css";
import "./workspace.css";
import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Siren, X } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { useFloatHeight } from "@/components/sos/useFloatHeight";
import { announceSettled, onSettled, ringOnce } from "@/lib/ringTab";
import { fmtAge } from "@/lib/date";
import { useSosDesk } from "./useSosDesk";
import { useSosKind } from "./sosText";

const RING_MS = 20_000;

// A call for help nobody has taken yet: a card in the corner of whatever the
// operator is doing, ringing for a while when a new one comes in.
export default function SosRing({ on, href }: { on: boolean; href: string }) {
  const t = useTranslations("ws.sosDesk");
  const locale = useLocale();
  const kindOf = useSosKind();
  const { queue } = useSosDesk(on);
  const [hidden, setHidden] = useState<string[]>([]);
  const waiting = on ? (queue?.items ?? []).filter((x) => !x.mine && x.kind !== "urgent_attendance" && !hidden.includes(x.id)) : [];
  const first = waiting[0];
  const box = useRef<HTMLDivElement>(null);
  useFloatHeight(box, "--wsx-offer-h", !!first);

  const rung = useRef(new Set<string>());
  const ids = waiting.map((x) => x.id).join(",");
  useEffect(() => {
    const fresh = ids ? ids.split(",").filter((id) => !rung.current.has(id)) : [];
    if (!fresh.length) return;
    fresh.forEach((id) => rung.current.add(id));
    // One of the operator's tabs makes the sound; opened or hidden in any of
    // them, it stops in all (guide §13.2).
    const stop = ringOnce("sos", RING_MS);
    const off = onSettled((id) => {
      if (id.startsWith("sos:") && fresh.includes(id.slice(4).replace(/^hide:/, ""))) stop();
    });
    return () => {
      off();
      stop();
    };
  }, [ids]);
  useEffect(
    () =>
      onSettled((id) => {
        if (id.startsWith("sos:hide:")) setHidden((cur) => (cur.includes(id.slice(9)) ? cur : [...cur, id.slice(9)]));
      }),
    [],
  );

  if (!first) return null;
  return (
    <div ref={box} className="wsx-offers" role="region" aria-live="assertive" aria-label={t("ringTitle")}>
      <section className="wsx-offer lx-card" data-sos-ring={first.id}>
        <div className="wsx-offer__head">
          <span className="wsx-offer__ic" aria-hidden><Siren /></span>
          <div className="wsx-offer__hm">
            <b className="wsx-offer__t">{t("ringTitle")}</b>
            <span className="wsx-note">{[kindOf(first.kind), first.createdAt ? fmtAge(first.createdAt, locale) : ""].filter(Boolean).join(" · ")}</span>
          </div>
          <button type="button" className="ws-ico" aria-label={t("hide")} onClick={() => (setHidden([...hidden, first.id]), announceSettled(`sos:hide:${first.id}`))}><X /></button>
        </div>
        <div className="ws-doc__acts">
          {waiting.length > 1 ? <span className="wsx-note">{t("ringMore", { n: waiting.length - 1 })}</span> : null}
          <Link href={`${href}${href.includes("?") ? "&" : "?"}sos=${encodeURIComponent(first.id)}`} className="btn btn--pri btn--sm" onClick={() => announceSettled(`sos:${first.id}`)}>{t("open")}</Link>
        </div>
      </section>
    </div>
  );
}
