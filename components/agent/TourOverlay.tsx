"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import Spotlight from "@/components/guide/Spotlight";
import { IconChevronLeft, IconChevronRight, IconClose, IconAlert } from "@/components/icons";
import { findTarget, revealTarget, waitForTarget } from "@/lib/guide/targets";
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
  const [top, setTop] = useState(false);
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
      let el = await waitForTarget(step.target, 3000, undefined, false);
      // A slow page: say so, but ring the place as soon as it does appear.
      while (live && !el) {
        setFound("no");
        el = await waitForTarget(step.target, 10_000, undefined, false);
      }
      if (!live) return;
      el?.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      setFound("yes");
    })();
    return () => {
      live = false;
    };
    // The step is identified by its key; goTo is stable enough.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // The caption leaves the bottom of the screen when it would lie on the
  // item it talks about (short screens, items at the end of a page).
  const target = step?.target ?? "";
  useEffect(() => {
    if (found !== "yes" || !target) return;
    let raised = false;
    const place = () => {
      const cap = capRef.current?.getBoundingClientRect();
      const r = findTarget(target, true, false)?.getBoundingClientRect();
      if (!cap || !r) return;
      const gap = 26;
      const over = (from: number, to: number) => Math.max(0, Math.min(r.bottom, to) - Math.max(r.top, from));
      const atBottom = over(window.innerHeight - cap.height - gap, window.innerHeight);
      const atTop = over(0, cap.height + gap);
      // A phone held sideways: the caption takes half the screen, so a place
      // in the middle is under it either way. Bring it to the top, once.
      if (atBottom && atTop && !raised) {
        raised = true;
        const el = findTarget(target, true, false) as HTMLElement | null;
        if (el) {
          const was = el.style.scrollMarginTop;
          el.style.scrollMarginTop = "14px";
          el.scrollIntoView({ block: "start" });
          el.style.scrollMarginTop = was;
        }
        return;
      }
      if (r.right < cap.left || r.left > cap.right) setTop(false);
      else setTop((now) => (atBottom === atTop ? now : atTop < atBottom));
    };
    place();
    const iv = window.setInterval(place, 250);
    // Turning the phone moves the place off the screen: bring it back.
    const turned = () => {
      raised = false;
      findTarget(target, true, false)?.scrollIntoView({ block: "center" });
    };
    window.addEventListener("resize", turned);
    return () => {
      window.clearInterval(iv);
      window.removeEventListener("resize", turned);
    };
  }, [found, target, key]);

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
    patchAgent({ tour: null, open: true, peek: window.matchMedia("(max-width: 900px)").matches });
  }
  const next = () => (last ? close() : patchAgent({ tour: { ...tour!, index: index + 1 } }));
  const prev = () => (index > 0 ? patchAgent({ tour: { ...tour!, index: index - 1 } }) : undefined);

  return (
    <>
      {found === "yes" && step.target ? <Spotlight targetId={step.target} stepKey={key} variant="soft" strict /> : null}
      <div className={`agt-tour${top && found === "yes" ? " is-top" : ""}`} role="dialog" aria-modal="false" aria-label={t("label")} ref={capRef} data-ai-ignore="" data-layer-ignore="">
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
          {index > 0 ? (
            <button type="button" className="btn btn--line btn--sm" onClick={prev}>
              <IconChevronLeft aria-hidden="true" />
              {t("back")}
            </button>
          ) : null}
          <button type="button" className="btn btn--pri btn--sm agt-tour__next" onClick={next}>
            {last ? t("done") : t("next")}
            {last ? null : <IconChevronRight aria-hidden="true" />}
          </button>
        </div>
      </div>
    </>
  );
}
