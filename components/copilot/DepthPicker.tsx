"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { useTranslations } from "next-intl";
import { CheckIcon, ChevronDownIcon, TelescopeIcon } from "lucide-react";
import { isLegalDepth, LEGAL_DEPTHS, type LegalDepth } from "@/lib/services/legalResearch";

const KEY = "lexgo_copilot_depth";
const ICON = { size: 15, strokeWidth: 1.75, "aria-hidden": true } as const;

export function readDepth(): LegalDepth {
  try {
    const v = typeof window === "undefined" ? null : window.localStorage.getItem(KEY);
    return isLegalDepth(v) ? v : "normal";
  } catch {
    return "normal";
  }
}

export function saveDepth(d: LegalDepth): void {
  try {
    window.localStorage.setItem(KEY, d);
  } catch {
    /* private mode: the choice lasts for this page only */
  }
}

// How deep the legal AI researches the next question. Normal, detailed,
// extended, or the service's own choice. No duration is promised: the
// research runs as long as it needs and can be stopped at any time.
export default function DepthPicker({ value, disabled, onChange }: { value: LegalDepth; disabled: boolean; onChange: (d: LegalDepth) => void }) {
  const t = useTranslations("copilot.depth");
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const id = useId();
  const shown = open && !disabled;

  useEffect(() => {
    if (!shown) return;
    const onDown = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    const raf = window.requestAnimationFrame(() => pop.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus({ preventScroll: true }));
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      window.cancelAnimationFrame(raf);
    };
  }, [shown]);

  // Never taller than the room above it inside the panel: on a phone held
  // sideways, or with a long question typed, the menu scrolls instead of
  // losing its first options.
  useLayoutEffect(() => {
    if (!shown) return;
    const fit = () => {
      const el = pop.current;
      const panel = el?.closest(".cpl");
      if (!el || !panel) return;
      const room = el.getBoundingClientRect().bottom - panel.getBoundingClientRect().top - 10;
      el.style.maxHeight = `${Math.max(120, Math.floor(room))}px`;
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [shown]);

  const close = (focus: boolean) => {
    setOpen(false);
    if (focus) window.requestAnimationFrame(() => btn.current?.focus({ preventScroll: true }));
  };

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(true);
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
    const items = Array.from(pop.current?.querySelectorAll<HTMLElement>('[role="radio"]') ?? []);
    if (!items.length) return;
    e.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : (at + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[next].focus();
  }

  return (
    <div
      ref={wrap}
      className="cpl-depth"
      onBlur={(e) => {
        if (e.relatedTarget instanceof Node && !e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <span className="cpl-depth__l" id={`${id}-l`}>
        {t("label")}
      </span>
      <button
        ref={btn}
        type="button"
        className="cpl-depth__btn"
        aria-haspopup="true"
        aria-expanded={shown}
        aria-controls={`${id}-pop`}
        aria-label={`${t("label")}: ${t(`name.${value}`)}`}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        data-ai-id="copilot.depth"
      >
        <TelescopeIcon {...ICON} size={14} />
        <span>{t(`short.${value}`)}</span>
        <ChevronDownIcon {...ICON} size={14} className={shown ? "cpl-rot" : undefined} />
      </button>
      {shown ? (
        <div ref={pop} id={`${id}-pop`} className="cpl-depth__pop" role="radiogroup" aria-labelledby={`${id}-l`} onKeyDown={onKey}>
          {LEGAL_DEPTHS.map((d) => (
            <button
              key={d}
              type="button"
              role="radio"
              aria-checked={d === value}
              tabIndex={d === value ? 0 : -1}
              className="cpl-depth__opt"
              onClick={() => {
                onChange(d);
                close(false);
              }}
              data-ai-id={`copilot.depth.${d}`}
            >
              <span className="cpl-depth__tx">
                <b>{t(`name.${d}`)}</b>
                <small>{t(`hint.${d}`)}</small>
              </span>
              {d === value ? <CheckIcon {...ICON} className="cpl-depth__ok" /> : null}
            </button>
          ))}
          <p className="cpl-depth__note">{t("note")}</p>
        </div>
      ) : null}
    </div>
  );
}
