"use client";

import { useEffect, useRef, useState, type ReactElement } from "react";
import { useLocale, useTranslations } from "next-intl";
import { SxPanel } from "@/components/admin/studio/sx/layout/Panel";
import { SxButton } from "@/components/admin/studio/sx/Button";
import { TextArea } from "@/components/admin/studio/sx/form/TextArea";
import Segmented from "@/components/ui/Segmented";
import InlineAlert from "@/components/ui/InlineAlert";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { notify } from "@/lib/toast";
import { localDay, shortDateTime, timeOnly } from "@/lib/date";
import { isAborted, logApiError } from "@/lib/http";
import {
  createUpdateDraft,
  discardUpdateDraft,
  editUpdateDraft,
  getUpdateDraft,
  getUpdateOptions,
  latestUpdateDraft,
  sendUpdateDraft,
  updateProblemOf,
  type UpdateDraft,
  type UpdateOptions,
  type UpdateTone,
  type VoiceLang,
} from "@/lib/services/lawyerAgent";
import { MessageSquareTextIcon, RefreshCwIcon } from "./icons";
import "./clientUpdate.css";

// FINAL agent contract §7 (handoff §10.8): a short status message for the
// client, built from the order's facts in the chosen tone. The lawyer reads
// and may edit it; nothing reaches the client until they press Send, and the
// send carries the hash of exactly the text on screen. Hidden while the
// server flag is off or the order has no chat with the client.
export default function ClientUpdatePanel({ orderId, aiBase }: { orderId: string; aiBase: string }): ReactElement | null {
  const t = useTranslations("agentHub.update");
  const locale = useLocale();
  const [opts, setOpts] = useState<UpdateOptions | null>(null);
  const [tone, setTone] = useState<UpdateTone>("neutral");
  const [lang, setLang] = useState<VoiceLang>(locale === "ru" ? "ru" : "uz");
  const [draft, setDraft] = useState<UpdateDraft | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<"" | "make" | "send" | "drop">("");
  const [problem, setProblem] = useState("");
  const [today] = useState(() => localDay(Date.now()));
  // One question at a time: a second press while it is open asks nothing.
  const asking = useRef(false);

  useEffect(() => {
    const ac = new AbortController();
    getUpdateOptions(ac.signal)
      .then(async (o) => {
        setOpts(o);
        if (!o) return;
        const d = await latestUpdateDraft(orderId, ac.signal);
        if (d) {
          setDraft(d);
          setText(d.text);
          if ((o.tones as string[]).includes(d.tone)) setTone(d.tone as UpdateTone);
        }
      })
      .catch((e) => {
        if (!isAborted(e)) logApiError("client update options", e);
      });
    return () => ac.abort();
  }, [orderId]);

  if (!opts) return null;
  const ai = `${aiBase}.client-update`;

  function fail(e: unknown) {
    const p = updateProblemOf(e);
    if (p === "stale" || p === "expired") {
      setDraft(null);
      setText("");
    }
    if (p) setProblem(p);
    else notify.error(t("error"), { id: "client-update", error: e });
  }

  const short = text.trim().length < 10;

  async function ask(q: Parameters<typeof confirmDialog>[0]): Promise<boolean> {
    if (asking.current) return false;
    asking.current = true;
    try {
      return await confirmDialog(q);
    } finally {
      asking.current = false;
    }
  }

  async function make() {
    if (busy) return;
    // A text the lawyer has changed is not thrown away without asking.
    if (draft && text.trim() !== draft.text.trim() && !(await ask({ title: t("remakeTitle"), text: t("remakeText"), confirmLabel: t("remakeOk"), cancelLabel: t("cancel") }))) return;
    setBusy("make");
    setProblem("");
    try {
      const d = await createUpdateDraft(orderId, tone, lang);
      setDraft(d);
      setText(d.text);
    } catch (e) {
      fail(e);
    } finally {
      setBusy("");
    }
  }

  async function send() {
    if (busy || !draft || short) return;
    const ok = await ask({ title: t("confirmTitle"), text: t("confirmText"), confirmLabel: t("confirmOk"), cancelLabel: t("cancel") });
    if (!ok) return;
    setBusy("send");
    setProblem("");
    try {
      let cur = draft;
      // An edit is saved first: its new hash is what gets approved.
      if (text.trim() !== draft.text.trim()) {
        cur = await editUpdateDraft(draft.id, text.trim());
        setDraft(cur);
        setText(cur.text);
      }
      await sendUpdateDraft(cur);
      setDraft(null);
      setText("");
      notify.success(t("sent"), { id: "client-update" });
    } catch (e) {
      if (updateProblemOf(e) === "changed") {
        // The server's text moved on: show it again and let the lawyer re-read.
        try {
          const fresh = await getUpdateDraft(draft.id);
          setDraft(fresh);
          setText(fresh.text);
        } catch {
          /* the problem note below still says what happened */
        }
      }
      fail(e);
    } finally {
      setBusy("");
    }
  }

  async function drop() {
    if (busy || !draft) return;
    setBusy("drop");
    try {
      await discardUpdateDraft(draft.id);
      setDraft(null);
      setText("");
      setProblem("");
    } catch (e) {
      const p = updateProblemOf(e);
      // Already gone on the server: nothing is left to discard.
      if (p === "stale" || p === "expired") {
        setDraft(null);
        setText("");
      } else notify.error(t("dropError"), { id: "client-update", error: e });
    } finally {
      setBusy("");
    }
  }

  const until = draft?.expiresAt ? (localDay(draft.expiresAt) === today ? timeOnly(draft.expiresAt, locale) : shortDateTime(draft.expiresAt, locale)) : "";
  return (
    <SxPanel title={t("title")} lead={t("lead")} aiId={ai} className="cupd">
      <div className="cupd__pick">
        <div className="cupd__row">
          <span id="cupd-tone">{t("tone")}</span>
          <Segmented<UpdateTone>
            value={tone}
            onChange={setTone}
            labelledBy="cupd-tone"
            size="sm"
            disabled={!!busy}
            options={opts.tones.map((k) => ({ value: k, label: t(`tones.${k}`), aiId: `${ai}.tone.${k}` }))}
          />
        </div>
        {opts.languages.length > 1 ? (
          <div className="cupd__row">
            <span id="cupd-lang">{t("language")}</span>
            <Segmented<VoiceLang> value={lang} onChange={setLang} labelledBy="cupd-lang" size="sm" disabled={!!busy} options={opts.languages.map((l) => ({ value: l, label: t(`lang.${l}`) }))} />
          </div>
        ) : null}
      </div>

      {problem ? (
        <InlineAlert tone="warn" compact aiId={`${ai}.problem`}>
          {t(`problem.${problem}`)}
        </InlineAlert>
      ) : null}

      {draft ? (
        <div className="cupd__draft">
          <TextArea value={text} onChange={setText} minRows={5} maxRows={14} maxLength={2000} counter disabled={!!busy} aria-label={t("textLabel")} aiId={`${ai}.text`} />
          <p className="cupd__hint">{until ? t("hintUntil", { time: until }) : t("hint")}</p>
          <div className="cupd__acts">
            <SxButton variant="ghost" size="sm" onClick={() => void drop()} busy={busy === "drop"} aiId={`${ai}.discard`}>
              {t("discard")}
            </SxButton>
            <SxButton variant="secondary" size="sm" icon={RefreshCwIcon} onClick={() => void make()} busy={busy === "make"} aiId={`${ai}.remake`}>
              {t("remake")}
            </SxButton>
            <SxButton variant="primary" size="sm" icon={MessageSquareTextIcon} onClick={() => void send()} busy={busy === "send"} disabled={short} aiId={`${ai}.send`}>
              {t("send")}
            </SxButton>
          </div>
        </div>
      ) : (
        <div className="cupd__acts cupd__acts--start">
          <SxButton variant="primary" size="sm" onClick={() => void make()} busy={busy === "make"} aiId={`${ai}.make`}>
            {t("make")}
          </SxButton>
        </div>
      )}
    </SxPanel>
  );
}
