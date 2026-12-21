"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { http } from "@/lib/http";
import { useSameTickGuard } from "@/lib/useSameTickGuard";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { IconPhone, IconRefresh, IconSparkle } from "@/components/icons";
import { errKey, intakeEligible, intakePhone, root, write, type ErrKey, type Intake } from "./model";
import "./intake.css";

// The order interview (contract 2026-12-21 "Client interview and telephone
// callback"). The professional invites; the client consents, answers, asks
// for a human, refuses, or asks for one phone call. While a call is queued
// or running the state is re-read every 6 s; any error stops the polling
// until the user refreshes. Nothing is retried on its own.
export function IntakePanel({ order, status, pro = false }: { order: string; status: string; pro?: boolean }) {
  if (!intakeEligible(order, status)) return null;
  return <Interview key={order} order={order} pro={pro} />;
}

function Interview({ order, pro }: { order: string; pro: boolean }) {
  const t = useTranslations("thAgent.intake");
  const te = useTranslations("thAgent.err");
  const id = encodeURIComponent(order);
  const path = `${root}/intake/${id}`;
  const [item, setItem] = useState<Intake>();
  const [busy, setBusy] = useState(false);
  const [warning, setWarning] = useState<ErrKey | "">("");
  const [hidden, setHidden] = useState(false);
  const [text, setText] = useState("");
  const once = useSameTickGuard();
  const phone = intakePhone(pro, item);

  useEffect(() => {
    if (hidden || busy || warning || (item && !phone.busy)) return;
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const data = await http<Intake>(path, { signal: ctrl.signal });
        if (!ctrl.signal.aborted) setItem(data);
      } catch (err) {
        if (ctrl.signal.aborted) return;
        const k = errKey(err);
        // The client sees nothing where there is no interview for them.
        if (!pro && (k === "missing" || k === "denied")) setHidden(true);
        else setWarning(k);
      }
    }, item ? 6000 : 0);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [hidden, busy, warning, item, phone.busy, path, pro]);

  function refresh() {
    setWarning("");
    setText("");
    setItem(undefined);
  }

  async function act(action: "call" | "invite" | "reply" | "consent" | "human" | "decline") {
    if (!item || busy || !once()) return;
    if (action === "call") {
      if (!phone.allowed || text.trim()) return;
      const ok = await confirmDialog({ title: t("callTitle"), text: t("callText"), confirmLabel: t("callOk"), cancelLabel: t("cancel"), tone: "primary" });
      if (!ok) return;
    }
    if (action === "decline") {
      const ok = await confirmDialog({ title: t("declineTitle"), text: t("declineText"), confirmLabel: t("declineOk"), cancelLabel: t("cancel"), tone: "danger" });
      if (!ok) return;
    }
    setBusy(true);
    try {
      const next =
        action === "call"
          ? await write<Intake>(`${path}/call`, { revision: item.revision, consent: true })
          : action === "invite"
            ? await write<Intake>(`${root}/cases/${id}/intake`, {})
            : await write<Intake>(path, { action, revision: item.revision, ...(action === "reply" ? { text: text.trim() } : {}) });
      setItem(next);
      setText("");
    } catch (err) {
      setWarning(errKey(err));
    } finally {
      setBusy(false);
    }
  }

  if (hidden) return null;
  if (warning) {
    return (
      <section className="thai-intake" aria-label={t("title")}>
        <b className="thai-intake__t"><IconSparkle aria-hidden="true" />{t("title")}</b>
        <p role="alert">{te(warning)}</p>
        <div className="thai-intake__acts">
          <button type="button" className="btn btn--line btn--sm" onClick={refresh}><IconRefresh aria-hidden="true" />{t("refresh")}</button>
        </div>
      </section>
    );
  }
  if (!item || item.order_id !== order || (!pro && item.state === "unavailable")) return null;
  const state = item.state;
  const pending = state === "pending";
  const active = state === "active";
  return (
    <section className="thai-intake" aria-busy={busy} aria-label={t("title")}>
      <b className="thai-intake__t"><IconSparkle aria-hidden="true" />{t("title")}</b>
      <p role="status">{pending && !pro ? item.disclosure || t("state.pendingClient") : t.has(`state.${state}${pro ? "Pro" : ""}`) ? t(`state.${state}${pro ? "Pro" : ""}`) : ""}</p>
      {item.call_state && t.has(`call.${item.call_state}`) ? <p className="thai-intake__call" role="status"><IconPhone aria-hidden="true" />{t(`call.${item.call_state}`)}</p> : null}
      {item.answers?.length ? (
        <details className="thai-intake__ans">
          <summary>{t("answers", { n: item.answers.length })}</summary>
          {item.answers.map(({ question, text: a }, i) => (
            <div key={i}>
              <b>{question}</b>
              <p>{a}</p>
            </div>
          ))}
        </details>
      ) : null}
      {active && item.question ? (
        <label className="thai-intake__q">
          <span>{item.question}</span>
          {!pro && !phone.busy ? <textarea value={text} rows={3} maxLength={3000} disabled={busy} onChange={(e) => setText(e.target.value)} placeholder={t("answerPh")} /> : null}
        </label>
      ) : null}
      <div className="thai-intake__acts">
        {pro && state === "unavailable" ? <button type="button" className="btn btn--pri btn--sm" disabled={busy} onClick={() => void act("invite")}>{t("invite")}</button> : null}
        {pro && (active || pending) ? <button type="button" className="btn btn--line btn--sm" disabled={busy} onClick={refresh}><IconRefresh aria-hidden="true" />{t("refresh")}</button> : null}
        {!pro && pending ? <button type="button" className="btn btn--pri btn--sm" disabled={busy} onClick={() => void act("consent")}>{t("consent")}</button> : null}
        {!pro && active && !phone.busy ? <button type="button" className="btn btn--pri btn--sm" disabled={busy || !text.trim()} onClick={() => void act("reply")}>{t("send")}</button> : null}
        {phone.allowed ? <button type="button" className="btn btn--line btn--sm" disabled={busy || !!text.trim()} onClick={() => void act("call")}><IconPhone aria-hidden="true" />{t("byPhone")}</button> : null}
        {!pro && (active || pending) ? (
          <>
            <button type="button" className="btn btn--line btn--sm" disabled={busy} onClick={() => void act("human")}>{t("human")}</button>
            <button type="button" className="btn btn--line btn--sm thai-intake__no" disabled={busy} onClick={() => void act("decline")}>{t("decline")}</button>
          </>
        ) : null}
      </div>
    </section>
  );
}
