"use client";

import "./consentGate.css";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Link, usePathname } from "@/i18n/navigation";
import { useAuth } from "@/lib/auth";
import { acceptDocuments } from "@/lib/consents";
import { isTopLayer, useLayer } from "@/lib/layers";
import { legalLang } from "@/lib/legal";
import type { RegistrationRole } from "@/lib/services/backend";
import { signUpRole, useOutstandingDocs, type OutstandingDocs } from "@/lib/useOutstandingDocs";
import { isTicked, withTick, type RegistrationTick } from "@/lib/useRegistrationDocs";
import RegistrationConsents from "@/components/register/RegistrationConsents";
import StatusNote from "@/components/ui/StatusNote";
import { IconAlert, IconShieldCheck } from "../icons";

// Routes that stay usable without (re-)accepting: the documents themselves,
// the auth screens, SOS and the secure chat / call room.
const SKIP = ["/legal", "/login", "/register", "/reset-password", "/portal/client/sos", "/portal/chat"];
// Call overlays (CallRoom, IncomingCallWatcher's incoming-call card): while one
// is on screen the gate is not rendered at all, so it can never cover them,
// take their focus or trap Tab away from them. It comes back when they close.
const CALL_UI = ".callroom, .incall";

// Above dialogs and drawers (200/201), below the call room.
const GATE_Z = 210;

const hasCallUi = () => document.querySelector(CALL_UI) !== null;
const noCallUi = () => false;
function watchCallUi(onChange: () => void): () => void {
  // The store re-reads hasCallUi() from this callback and re-renders on change.
  const mo = new MutationObserver(onChange);
  mo.observe(document.body, { childList: true, subtree: true });
  return () => mo.disconnect();
}
const watchNothing = () => () => {};

// The sign-up documents asked of a signed-in account that has not accepted
// them (an account older than the documents, or a version replaced since):
// the same documents, list and reader as the sign-up step, from the same
// endpoint. Only what is missing is asked for, over the page the person was
// going to, which is there again once it is accepted. Mounted in the locale
// layout so it covers every route. Tokenless sessions are never gated.
export default function ConsentGate() {
  const { session, ready, logout } = useAuth();
  const pathname = usePathname();
  const id = session?.id ?? "";
  const phone = session?.phone ?? "";
  const role = ready && session?.token ? signUpRole(session.backendRole) : null;
  const docs = useOutstandingDocs(role, id, phone, legalLang(useLocale()));

  // Only observe the DOM while a gate is pending.
  const callUi = useSyncExternalStore(docs.open ? watchCallUi : watchNothing, docs.open ? hasCallUi : noCallUi, noCallUi);

  const skip = SKIP.some((p) => pathname === p || pathname.startsWith(p + "/"));
  if (!role || !docs.open || skip || callUi) return null;

  return (
    <ConsentGateDialog
      key={`${id || phone}:${role}`}
      docs={docs}
      role={role}
      id={id}
      phone={phone}
      // Clients can still reach SOS; the gate returns when they leave it.
      sos={role === "client"}
      onLogout={logout}
    />
  );
}

function ConsentGateDialog({
  docs,
  role,
  id,
  phone,
  sos,
  onLogout,
}: {
  docs: OutstandingDocs;
  role: RegistrationRole;
  id: string;
  phone: string;
  sos: boolean;
  onLogout: () => void;
}) {
  const t = useTranslations("legal");
  const { res } = docs;
  const [ticks, setTicks] = useState<RegistrationTick[]>([]);
  const [saving, setSaving] = useState(false);
  const [fault, setFault] = useState<"" | "changed" | "failed">("");
  const sending = useRef(false);
  const allTicked = res.status === "ready" && res.docs.every((d) => isTicked(ticks, role, d));

  // One round at a time, however often the button is pressed. What the server
  // took leaves the list; the rest stays ticked for another try.
  async function accept() {
    if (sending.current || !allTicked) return;
    sending.current = true;
    setSaving(true);
    setFault("");
    const r = await acceptDocuments(id, phone, res.docs);
    sending.current = false;
    setSaving(false);
    setFault(r.fault);
    docs.saved(r.saved);
    if (r.fault === "changed") {
      setTicks([]);
      docs.refresh();
    }
  }

  const boxRef = useRef<HTMLDivElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const layer = useId();
  // Above whatever dialog was open; Escape does not close it or pass below.
  const z = useLayer(true, { id: layer, kind: "overlay", el: boxRef, backdrop: scrimRef, onEscape: () => {} });

  // Scroll lock, focus and keyboard containment while the gate is open.
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const root = document.documentElement;
    root.classList.add("cgate-open");
    const prevFocus = document.activeElement;
    const inCallUi = (el: unknown) => el instanceof Element && el.closest(CALL_UI) !== null;
    const focusables = () =>
      Array.from(
        box.querySelectorAll<HTMLElement>(
          'input:not([disabled]), button:not([disabled]), a[href], summary, [tabindex]:not([tabindex="-1"])',
        ),
      );
    // Never pull focus out of a call overlay (the gate normally unmounts while
    // one exists; this covers the frames before the observer reports it).
    if (!hasCallUi()) box.focus();

    const onKey = (e: KeyboardEvent) => {
      // A document open in the reader has the keyboard to itself.
      if (!isTopLayer(layer) || inCallUi(e.target) || hasCallUi()) return;
      // Esc must not reach modals underneath (they would close behind the gate).
      if (e.key === "Escape") {
        e.stopPropagation();
        return;
      }
      if (e.key !== "Tab") return;
      const items = focusables();
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (!first || !last) {
        e.preventDefault();
        box.focus();
      } else if (!box.contains(active)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && (active === first || active === box)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      root.classList.remove("cgate-open");
      // Give focus back, unless it has moved into a call overlay meanwhile.
      if (prevFocus instanceof HTMLElement && prevFocus.isConnected && !inCallUi(document.activeElement)) {
        prevFocus.focus();
      }
    };
  }, [layer]);

  // No Esc, scrim click or close button: accept or log out (clients: or SOS).
  return (
    <div className="cgate" ref={scrimRef} style={{ zIndex: Math.max(z, GATE_Z) }} role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <div className="cgate__c" ref={boxRef} tabIndex={-1}>
        <span className="rf__ico rf__ico--brand">
          <IconShieldCheck />
        </span>
        <h2 id={titleId}>{docs.updated ? t("gate.titleUpdated") : t("gate.title")}</h2>
        <p>{t("gate.text")}</p>
        <RegistrationConsents
          res={res}
          ticked={(d) => isTicked(ticks, role, d)}
          onTick={(d, on) => setTicks((k) => withTick(k, role, d, on))}
          changed={fault === "changed"}
          disabled={saving}
        />
        {fault === "failed" ? (
          <div role="alert" className="cgate__err">
            <StatusNote tone="err" title={t("gate.saveErrorTitle")}>{t("gate.saveErrorText")}</StatusNote>
          </div>
        ) : null}
        <div className="cgate__actions">
          <button className="btn btn--grad btn--full" type="button" disabled={!allTicked || saving} aria-busy={saving} onClick={() => void accept()}>
            {saving ? t("gate.saving") : t("gate.accept")}
          </button>
          <button className="btn btn--ghost btn--full" type="button" onClick={onLogout}>
            {t("gate.logout")}
          </button>
          {sos ? (
            <Link href="/portal/client/sos" className="btn btn--full cgate__sos">
              <IconAlert />
              {t("gate.sos")}
            </Link>
          ) : null}
        </div>
      </div>
    </div>
  );
}
