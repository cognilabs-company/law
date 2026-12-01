"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { getLawyerClientDetail, updateLawyerClient, isSituationInvalid, CLIENT_SITUATION_MAX, type LawyerClientDetail } from "@/lib/services/backend";
import { notify } from "@/lib/toast";
import { ApiError } from "@/lib/http";
import { shortDateTime, fmtInt } from "@/lib/date";
import { useRouter } from "@/i18n/navigation";
import Modal from "@/components/admin/Modal";
import { Skeleton, EmptyState, ErrorState } from "@/components/portal/DataState";
import ScrollCue from "@/components/ui/ScrollCue";
import { IconBriefcase, IconFileText, IconChat, IconCard, IconClock, IconUsers, IconLock } from "@/components/icons";
import { statusLabel, regionLabel } from "@/lib/labels";
import "./clientPhone.css";
import "./clientTexts.css";

const fmtNum = (n: number, locale: string) => fmtInt(n, locale);

// GET /lawyers/me/clients/{id}: one client's shared work with this seller —
// cases, orders, private chats, payments, documents and a timeline. A manual
// (own-base) client shows its card, the situation and the internal note —
// two separate fields (2026-11-27 §2), editable here through PATCH.
export default function ClientDetailModal({ id, onClose }: { id: string | null; onClose: () => void }) {
  const t = useTranslations("portal.clientDetail");
  const tc = useTranslations("portal.common");
  const tt = useTranslations("portal.clientsTools");
  const te = useTranslations("enums");
  const locale = useLocale();
  const router = useRouter();
  const [d, setD] = useState<LawyerClientDetail | null>(null);
  const [fail, setFail] = useState<{ error: unknown; missing: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [tab, setTab] = useState<"timeline" | "cases" | "orders" | "payments" | "documents">("timeline");
  useEffect(() => {
    if (!id) return;
    let alive = true;
    const h = setTimeout(() => { setD(null); setFail(null); setTab("timeline"); }, 0);
    getLawyerClientDetail(id)
      .then((x) => { if (alive) setD(x); })
      .catch((e) => { if (alive) setFail({ error: e, missing: e instanceof ApiError && e.status === 404 }); });
    return () => { alive = false; clearTimeout(h); };
  }, [id, attempt]);
  const fmt = (v?: string) => (v ? shortDateTime(v, locale) : "");
  const tabs = d ? ([
    ["timeline", d.timeline.length],
    ["cases", d.cases.length],
    ["orders", d.orders.length],
    ["payments", d.payments.length],
    ["documents", d.documents.length],
  ] as const) : [];

  return (
    <Modal open={!!id} onClose={onClose} title={d?.client.name || t("title")}>
      {fail ? (
        fail.missing ? (
          <EmptyState icon={<IconUsers />} title={t("notFound")} size="sm" />
        ) : (
          <ErrorState error={fail.error} title={t("error")} onRetry={() => setAttempt((n) => n + 1)} compact />
        )
      ) : !d ? <Skeleton rows={3} /> : (
        <div className="cdet" data-ai-id="advocate.clients.detail-modal" data-ai-type="modal" data-ai-label={t("title")} data-ai-private>
          <div className="cdet__head">
            <span className="pclient__av">{(d.client.name || "?").split(/\s+/).map((s) => s[0]).join("").slice(0, 2).toUpperCase()}</span>
            <div className="cdet__m">
              <b>{d.client.name || "—"}</b>
              {d.client.phoneVisible === false || (d.type !== "manual" && !d.client.phone.trim()) ? (
                <span>
                  <em className="pclient__lock" data-ai-id="advocate.clients.detail-modal.phone-locked">
                    <IconLock aria-hidden="true" />
                    {d.client.phoneHiddenReason === "service_closed" ? tt("phoneClosed") : tt("phoneLocked")}
                  </em>
                  {[regionLabel(te, d.client.region), d.client.company].filter(Boolean).map((x) => ` · ${x}`).join("")}
                </span>
              ) : (
                <span>{[d.client.phone, regionLabel(te, d.client.region), d.client.company, d.type === "manual" ? t("manual") : null].filter(Boolean).join(" · ")}</span>
              )}
              {d.client.createdAt ? <small>{t("since", { date: fmt(d.client.createdAt) })}</small> : null}
            </div>
          </div>
          <ClientTexts d={d} onSaved={(situation, notes) => setD((x) => (x ? { ...x, client: { ...x.client, situation, notes } } : x))} />
          <div className="cdet__stats">
            <span><IconBriefcase />{t("cases", { n: d.cases.length })}</span>
            <span><IconFileText />{t("orders", { n: d.orders.length })}</span>
            <span><IconChat />{t("chats", { n: d.chats.length })}</span>
            <span><IconCard />{t("payments", { n: d.payments.length })}</span>
          </div>
          {d.chats.length ? (
            <div className="cdet__chats">
              {d.chats.slice(0, 3).map((c) => (
                <button key={c.id} type="button" className="btn btn--soft btn--sm" onClick={() => { onClose(); router.push(`/portal/chat/${c.id}`); }}>
                  <IconChat />{t("openChat")}{c.status && c.status !== "active" ? ` · ${statusLabel(tc, c.status)}` : ""}
                </button>
              ))}
            </div>
          ) : null}
          <ScrollCue arrows className="segs segs--sm" role="tablist" data-ai-target="client-detail:tabs">
            {tabs.map(([k, n]) => (
              <button key={k} type="button" role="tab" className="seg" aria-selected={tab === k} onClick={() => setTab(k)}>{t(`tabs.${k}`)}{n ? ` (${n})` : ""}</button>
            ))}
          </ScrollCue>
          {tab === "timeline" ? (
            d.timeline.length ? (
              <ul className="dkv__list">
                {d.timeline.map((x) => (
                  <li key={`${x.type}-${x.id}`}>
                    <b>{t.has(`types.${x.type}`) ? t(`types.${x.type}`) : x.type}: {x.title || "—"}</b>
                    <span>{[x.status, fmt(x.updatedAt || x.createdAt)].filter(Boolean).join(" · ")}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="advmuted">{t("empty")}</p>
          ) : tab === "cases" ? (
            d.cases.length ? (
              <ul className="dkv__list">
                {d.cases.map((c) => (
                  <li key={c.id}>
                    <b>{c.title || c.caseNumber || "—"}</b>
                    <span>{[c.caseNumber, statusLabel(tc, c.stage), statusLabel(tc, c.status), c.deadlineAt ? `${t("deadline")}: ${fmt(c.deadlineAt)}` : ""].filter(Boolean).join(" · ")}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="advmuted">{t("empty")}</p>
          ) : tab === "orders" ? (
            d.orders.length ? (
              <ul className="dkv__list">
                {d.orders.map((o) => (
                  <li key={o.id}>
                    <b>{o.title || o.serviceName || "—"}</b>
                    <span>{[statusLabel(tc, o.status), statusLabel(tc, o.paymentStatus), o.budget, fmt(o.createdAt)].filter(Boolean).join(" · ")}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="advmuted">{t("empty")}</p>
          ) : tab === "payments" ? (
            d.payments.length ? (
              <ul className="dkv__list">
                {d.payments.map((p) => (
                  <li key={p.id}>
                    <b>{fmtNum(p.amount, locale)} {t("som")}</b>
                    <span>{[statusLabel(tc, p.status), p.method, p.description, fmt(p.createdAt)].filter(Boolean).join(" · ")}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="advmuted">{t("empty")}</p>
          ) : (
            d.documents.length ? (
              <ul className="dkv__list">
                {d.documents.map((x) => (
                  <li key={x.id}>
                    <b>{x.title || x.documentType || "—"}</b>
                    <span><IconClock />{[statusLabel(tc, x.status), fmt(x.createdAt)].filter(Boolean).join(" · ")}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="advmuted">{t("empty")}</p>
          )}
        </div>
      )}
    </Modal>
  );
}

// The client's situation and the professional's internal note, side by side
// but never merged. A manual client can edit both; `situation: ""` clears it.
function ClientTexts({ d, onSaved }: { d: LawyerClientDetail; onSaved: (situation: string, notes: string) => void }) {
  const t = useTranslations("portal.clientDetail");
  const tt = useTranslations("portal.clientsTools");
  const manual = d.type === "manual";
  const [edit, setEdit] = useState(false);
  const [sit, setSit] = useState(d.client.situation);
  const [notes, setNotes] = useState(d.client.notes);
  const [busy, setBusy] = useState(false);
  const [sitErr, setSitErr] = useState(false);
  if (!manual && !d.client.situation && !d.client.notes) return null;
  const open = () => {
    setSit(d.client.situation);
    setNotes(d.client.notes);
    setSitErr(false);
    setEdit(true);
  };
  async function save() {
    if (busy) return;
    if (sit.trim().length > CLIENT_SITUATION_MAX) {
      setSitErr(true);
      return;
    }
    setBusy(true);
    try {
      await updateLawyerClient(d.client.id, { situation: sit.trim(), notes: notes.trim() });
      onSaved(sit.trim(), notes.trim());
      notify.success(t("saved"), { id: "client-texts" });
      setEdit(false);
    } catch (e) {
      if (isSituationInvalid(e)) setSitErr(true);
      else notify.error(t("saveError"), { id: "client-texts", error: e });
    } finally {
      setBusy(false);
    }
  }
  if (edit) {
    return (
      <div className="cform cdet__edit" style={{ maxWidth: "none" }} data-ai-id="advocate.clients.detail-modal.edit">
        <div>
          <label htmlFor="cdet-situation">{t("situation")}</label>
          <textarea id="cdet-situation" rows={5} value={sit} maxLength={CLIENT_SITUATION_MAX} onChange={(e) => { setSit(e.target.value); setSitErr(false); }} placeholder={tt("situationPh")} aria-invalid={sitErr || undefined} aria-describedby="cdet-situation-h" />
          <p className={sitErr ? "rf__err" : "rf__hint"} id="cdet-situation-h" role={sitErr ? "alert" : undefined}>
            {sitErr ? tt("situationTooLong", { max: CLIENT_SITUATION_MAX }) : tt("situationHint")} · {tt("situationCount", { n: sit.length, max: CLIENT_SITUATION_MAX })}
          </p>
        </div>
        <div>
          <label htmlFor="cdet-notes">{t("notes")}</label>
          <textarea id="cdet-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={tt("notesPh")} aria-describedby="cdet-notes-h" />
          <p className="rf__hint" id="cdet-notes-h">{tt("notesHint")}</p>
        </div>
        <div className="cdet__acts">
          <button type="button" className="btn btn--line btn--sm" onClick={() => setEdit(false)} disabled={busy}>{t("cancelEdit")}</button>
          <button type="button" className="btn btn--pri btn--sm" onClick={() => void save()} disabled={busy}>{busy ? t("saving") : t("save")}</button>
        </div>
      </div>
    );
  }
  return (
    <div className="cdet__texts">
      {manual || d.client.situation ? (
        <div className="cdet__text" data-ai-id="advocate.clients.detail-modal.situation">
          <b>{t("situation")}</b>
          {d.client.situation ? <p className="cdet__notes">{d.client.situation}</p> : <p className="advmuted">{t("noSituation")}</p>}
        </div>
      ) : null}
      {manual || d.client.notes ? (
        <div className="cdet__text" data-ai-id="advocate.clients.detail-modal.notes">
          <b>{t("notes")}</b>
          {d.client.notes ? <p className="cdet__notes">{d.client.notes}</p> : <p className="advmuted">{t("noNotes")}</p>}
        </div>
      ) : null}
      {manual ? (
        <button type="button" className="btn btn--line btn--sm cdet__editbtn" onClick={open} data-ai-id="advocate.clients.detail-modal.edit-texts">{t("edit")}</button>
      ) : null}
    </div>
  );
}
