"use client";

import "./registrationConsents.css";
import { useCallback, useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { useTranslations } from "next-intl";
import { BookOpenText, Check, FileText, RefreshCw } from "lucide-react";
import Modal from "@/components/admin/Modal";
import CheckBox from "@/components/CheckBox";
import StatusNote from "@/components/ui/StatusNote";
import { Ring } from "@/components/ui/fresh";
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
  const total = res.status === "ready" ? res.docs.length : 0;
  const done = total ? res.docs.filter(ticked).length : 0;
  // The sentence with the document's name set apart in it.
  const sentence = (title: string) => {
    const [before, after] = t("consent.accept", { doc: "\u0000" }).split("\u0000");
    return <>{before}<b>{title}</b>{after}</>;
  };

  return (
    <section className="consent rcons" aria-labelledby={titleId} aria-busy={res.status === "loading"} data-ai-id="register.documents">
      <div className="rcons__h">
        {total ? (
          <Ring value={done / total} tone={done === total ? "green" : "blue"} px={46} width={11}>
            {done === total ? <Check aria-hidden /> : `${done}/${total}`}
          </Ring>
        ) : null}
        <b className="consent__t" id={titleId}>{t("consent.title")}</b>
      </div>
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
          <div className={`consent__i${ticked(d) ? " is-on" : ""}`} key={d.id}>
            <CheckBox className="consent__row" checked={ticked(d)} onChange={(on) => onTick(d, on)} disabled={disabled}>
              {sentence(d.title)}
            </CheckBox>
            <div className="rcons__meta">
              <button type="button" className="rcons__read" aria-haspopup="dialog" aria-label={`${tr("read")}: ${d.title}`} onClick={() => setOpen(d)}>
                <BookOpenText aria-hidden />
                {tr("read")}
              </button>
              {d.fallback ? <span className="legal__uz">{tr(`textIn.${langOf(d.language)}`)}</span> : null}
            </div>
          </div>
        ))
      )}
      {open ? <Reader doc={open} onClose={close} onAccept={ticked(open) || disabled ? undefined : () => (onTick(open, true), close())} /> : null}
    </section>
  );
}

// The reader's own history entry, taken back a tick after it closes: React's
// development remount finds it still there and keeps it.
let leaving: ReturnType<typeof setTimeout> | undefined;

// One document in full, as plain text. On a phone it fills the screen, so
// Back closes it like a page instead of leaving the sign-up. Accepting here is
// a press of its own, open once the text has been scrolled to its end.
function Reader({ doc, onClose, onAccept }: { doc: RegistrationDoc; onClose: () => void; onAccept?: () => void }) {
  const t = useTranslations("legal");
  const tr = useTranslations("register.docs");
  const tc = useTranslations("common.a11y");
  const popped = useRef(false);
  const text = useRef<HTMLDivElement>(null);
  const [read, setRead] = useState(0);
  useEffect(() => {
    const box = text.current?.closest<HTMLElement>(".amodal__b");
    if (!box) return;
    const measure = () => {
      const room = box.scrollHeight - box.clientHeight;
      setRead((r) => Math.max(r, room < 8 ? 1 : Math.min(1, (box.scrollTop + 8) / room)));
    };
    const h = requestAnimationFrame(measure);
    box.addEventListener("scroll", measure, { passive: true });
    return () => {
      cancelAnimationFrame(h);
      box.removeEventListener("scroll", measure);
    };
  }, []);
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
        <div className="rcons__foot">
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            {tc("close")}
          </button>
          {onAccept ? (
            <button type="button" className={`rcons__accept${read >= 1 ? " is-read" : ""}`} style={{ "--read": read } as CSSProperties} disabled={read < 1} onClick={onAccept}>
              <Check aria-hidden />
              <span>{tr("accept")}</span>
            </button>
          ) : null}
        </div>
      }
    >
      <div className="rcons__text" ref={text} lang={doc.language || undefined}>{doc.body}</div>
    </Modal>
  );
}
