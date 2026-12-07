"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import Spotlight from "@/components/guide/Spotlight";
import { IconChevronLeft, IconChevronRight, IconClose, IconAlert } from "@/components/icons";
import { waitForTarget } from "@/lib/guide/targets";
import { revealTarget } from "@/lib/guide/targets";
import { patchAgent, useAgent } from "@/lib/agent/store";
import type { TourStep } from "@/lib/agent/types";

// A guided tour from the agent (section H.1, I.2 rule 4): one step at a
// time, each may first open its screen; the target is ringed and the step's
// text sits in a caption with Back / Next / Close. A target that is not on
// the screen is skipped with a hint, never blocks the tour.
export default function TourOverlay({ goTo }: { goTo: (step: TourStep) => Promise<void> }) {
  const t = useTranslations("agent.tour");
  const { tour } = useAgent();
  const [found, setFound] = useState<"wait" | "yes" | "no">("wait");
  const step = tour ? tour.steps[tour.index] : null;
  const total = tour?.steps.length ?? 0;
  const index = tour?.index ?? 0;
  const capRef = useRef<HTMLDivElement>(null);
  const key = step ? `${index}:${step.screen}:${step.target}` : "";

  useEffect(() => {
    if (!step) return;
    let live = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setFound("wait");
    void (async () => {
      await goTo(step);
      if (!step.target) {
        if (live) setFound("no");
        return;
      }
      await revealTarget(step.target);
      const el = await waitForTarget(step.target, 3000, undefined, false);
      if (!live) return;
      if (el) el.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      setFound(el ? "yes" : "no");
    })();
    return () => {
      live = false;
    };
    // The step is identified by its key; goTo is stable enough.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() => {
    if (!tour) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  useEffect(() => {
    if (step) capRef.current?.querySelector<HTMLButtonElement>(".agt-tour__next")?.focus({ preventScroll: true });
  }, [key, step]);

  if (!tour || !step) return null;
  const last = index >= total - 1;
  function close() {
    patchAgent({ tour: null, open: true });
  }
  const next = () => (last ? close() : patchAgent({ tour: { ...tour!, index: index + 1 } }));
  const prev = () => (index > 0 ? patchAgent({ tour: { ...tour!, index: index - 1 } }) : undefined);

  return (
    <>
      {found === "yes" && step.target ? <Spotlight targetId={step.target} stepKey={key} variant="soft" strict /> : null}
      <div className="agt-tour" role="dialog" aria-modal="false" aria-label={t("label")} ref={capRef} data-ai-ignore="" data-layer-ignore="">
        <div className="agt-tour__top">
          <span className="agt-tour__n sx-num">{t("step", { n: index + 1, total })}</span>
          <button type="button" className="agt-tour__x" onClick={close} aria-label={t("close")} title={t("close")}>
            <IconClose aria-hidden="true" />
          </button>
        </div>
        <p className="agt-tour__text" aria-live="polite">
          {step.text}
        </p>
        {found === "no" && step.target ? (
          <p className="agt-tour__miss" role="status">
            <IconAlert aria-hidden="true" />
            <span>{t("missing")}</span>
          </p>
        ) : null}
        <div className="agt-tour__acts">
          <button type="button" className="btn btn--line btn--sm" onClick={prev} disabled={index === 0}>
            <IconChevronLeft aria-hidden="true" />
            {t("back")}
          </button>
          <button type="button" className="btn btn--pri btn--sm agt-tour__next" onClick={next}>
            {last ? t("done") : t("next")}
            {last ? null : <IconChevronRight aria-hidden="true" />}
          </button>
        </div>
      </div>
    </>
  );
}
