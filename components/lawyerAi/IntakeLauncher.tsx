"use client";

import "./lawyerAi.css";
import { useState, type ReactElement } from "react";
import { useTranslations } from "next-intl";
import { MessageCircleQuestion } from "lucide-react";
import Modal from "@/components/admin/Modal";
import type { LaiContext } from "@/lib/lawyerAi/api";
import { useLaiFeature } from "@/lib/lawyerAi/useLai";
import IntakePanel from "./IntakePanel";

// "Savollar" on a client, case or order card: opens the intake questions
// with that item as the context. Hidden unless the account has the feature.
export default function IntakeLauncher({ context, title, variant = "card" }: { context: LaiContext; title?: string; variant?: "card" | "button" }): ReactElement | null {
  const on = useLaiFeature("intake") === "on";
  const t = useTranslations("lawyerAi.intake");
  const [open, setOpen] = useState(false);
  if (!on) return null;

  const button = (
    <button type="button" className="btn btn--soft btn--sm" onClick={() => setOpen(true)}>
      <MessageCircleQuestion aria-hidden />
      {t("open")}
    </button>
  );
  return (
    <>
      {variant === "card" ? (
        <div className="lai-entry lai-intake-entry">
          <span className="lai-entry__ic" aria-hidden>
            <MessageCircleQuestion />
          </span>
          <span className="lai-entry__m">
            <b>{t("entryTitle")}</b>
            <small>{t("entryText")}</small>
          </span>
          {button}
        </div>
      ) : (
        button
      )}
      {open ? (
        <Modal open onClose={() => setOpen(false)} title={title ? t("modalTitleOf", { name: title }) : t("modalTitle")} size="xl">
          <IntakePanel context={context} compact />
        </Modal>
      ) : null}
    </>
  );
}
