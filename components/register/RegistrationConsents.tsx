"use client";

import "./registrationConsents.css";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { FileText, RefreshCw } from "lucide-react";
import Modal from "@/components/admin/Modal";
import CheckBox from "@/components/CheckBox";
import StatusNote from "@/components/ui/StatusNote";
import type { RegistrationDoc } from "@/lib/services/backend";
import type { RegistrationDocs } from "@/lib/useRegistrationDocs";

const langOf = (l: string) => (l === "ru" || l === "en" ? l : "uz");

// The documents of a client's or an advocate's sign-up: a box of its own for
// each, never ticked for the person, and a button that opens the full text.
// Reading a text ticks nothing. Until the server's documents are here there
// is nothing to agree to, so no boxes are drawn.
export default function RegistrationConsents({
  res,
  ticked,
  onTick,
  changed,
  disabled,
}: {
  res: RegistrationDocs;
  ticked: (d: RegistrationDoc) => boolean;
  onTick: (d: RegistrationDoc, on: boolean) => void;
  // The server refused the pair agreed to before: said above the new texts.
  changed: boolean;
  disabled: boolean;
}) {
  const t = useTranslations("legal");
  const tr = useTranslations("register.docs");
  const tc = useTranslations("common");
  const titleId = useId();
  const [open, setOpen] = useState<RegistrationDoc | null>(null);
  const close = useCallback(() => setOpen(null), []);

  return (
    <section className="consent rcons" aria-labelledby={titleId} aria-busy={res.status === "loading"} data-ai-id="register.documents">
      <b className="consent__t" id={titleId}>{t("consent.title")}</b>
      <p className="rf__hint">{t("consent.hint")}</p>
      {changed ? (
        <div role="alert">
          <StatusNote tone="warn" title={tr("changedTitle")}>{tr("changedText")}</StatusNote>
        </div>
      ) : null}
      {res.status === "loading" ? (
        <>
          <p className="rcons__sr" role="status">{tr("loading")}</p>
          <span className="rcons__wait" aria-hidden />
          <span className="rcons__wait" aria-hidden />
        </>
      ) : res.status === "error" ? (
        <div role="alert" className="rcons__err">
          <StatusNote tone="err" title={tr("errorTitle")}>{tr("errorText")}</StatusNote>
          <button type="button" className="btn btn--line btn--sm" onClick={res.reload}>
            <RefreshCw aria-hidden />
            {tc("retry")}
          </button>
        </div>
      ) : (
        res.docs.map((d) => (
          <div className="consent__i" key={d.id}>
            <CheckBox className="consent__row" checked={ticked(d)} onChange={(on) => onTick(d, on)} disabled={disabled}>
              {t("consent.accept", { doc: d.title })}
            </CheckBox>
            <div className="rcons__meta">
              <span>{t("version", { version: d.version })}</span>
              {d.fallback ? <span className="legal__uz">{tr(`textIn.${langOf(d.language)}`)}</span> : null}
              <button type="button" className="rcons__read" aria-haspopup="dialog" aria-label={`${tr("read")}: ${d.title}`} onClick={() => setOpen(d)}>
                <FileText aria-hidden />
                {tr("read")}
              </button>
            </div>
          </div>
        ))
      )}
      {open ? <Reader doc={open} onClose={close} /> : null}
    </section>
  );
}

// The reader's own history entry, taken back a tick after it closes: React's
// development remount finds it still there and keeps it.
let leaving: ReturnType<typeof setTimeout> | undefined;

// One document in full, as plain text. On a phone it fills the screen, so
// Back closes it like a page instead of leaving the sign-up.
function Reader({ doc, onClose }: { doc: RegistrationDoc; onClose: () => void }) {
  const t = useTranslations("legal");
  const tr = useTranslations("register.docs");
  const tc = useTranslations("common.a11y");
  const popped = useRef(false);
  useEffect(() => {
    popped.current = false;
    clearTimeout(leaving);
    if (!window.history.state?.regDoc) window.history.pushState({ ...window.history.state, regDoc: true }, "");
    const onPop = () => {
      popped.current = true;
      onClose();
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      if (popped.current) return;
      leaving = setTimeout(() => {
        if (window.history.state?.regDoc) window.history.back();
      }, 0);
    };
  }, [onClose]);
  return (
    <Modal
      open
      onClose={onClose}
      title={doc.title}
      description={
        <span className="rcons__meta rcons__meta--in">
          <span>{t("version", { version: doc.version })}</span>
          {doc.fallback ? <span className="legal__uz">{tr(`textIn.${langOf(doc.language)}`)}</span> : null}
        </span>
      }
      icon={<FileText aria-hidden />}
      size="lg"
      aiId="register.document"
      footer={
        <button type="button" className="btn btn--pri" onClick={onClose}>
          {tc("close")}
        </button>
      }
    >
      <div className="rcons__text" lang={doc.language || undefined}>{doc.body}</div>
    </Modal>
  );
}
