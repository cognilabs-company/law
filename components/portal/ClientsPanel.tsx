"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { getLawyerClients, createLawyerClient, checkConflict, type ConflictResult, type LawyerClient } from "@/lib/services/backend";
import { useResource } from "@/lib/useResource";
import { Skeleton, EmptyState, ErrorState } from "@/components/portal/DataState";
import { notify } from "@/lib/toast";
import InlineAlert from "@/components/ui/InlineAlert";
import Modal from "@/components/admin/Modal";
import ClientDetailModal from "@/components/portal/ClientDetailModal";
import { initials } from "@/lib/lawyers";
import { IconUsers, IconAlert, IconPlus, IconShieldCheck, IconLock, IconSearch, IconClose } from "@/components/icons";
import { aiId, aiSeg } from "@/lib/ai/ids";
import { useAiModal } from "@/lib/ai/registry";
import { useAiReveal } from "@/lib/guide/targets";
import { matchesSearch } from "@/lib/searchText";
import { dropAgentQuery, useAgentQuery } from "@/lib/agent/useAgentQuery";
import { useAgentFilters, useAgentSelection } from "@/lib/agent/selection";
import "./clientPhone.css";

// Query parameters an agent link may carry (?client=&q=&focus=).
const AGENT_KEYS = ["client", "q", "focus"] as const;
const SEARCH_MAX = 100;

const phoneLocked = (c: Pick<LawyerClient, "phone" | "phoneVisible">, marketplace: boolean): boolean => c.phoneVisible === false || (marketplace && !c.phone.trim());

// Client roster + manual client base (T1B-05 §3) + conflict check (§1–2),
// shared by the advocate and lawyer portals.
export default function ClientsPanel({ ns }: { ns: string }) {
  const t = useTranslations(ns);
  const tc = useTranslations("portal.clientsTools");
  const [key, setKey] = useState(0);
  const res = useResource(getLawyerClients, [key]);
  const [open, setOpen] = useState(false);
  const [checkOpen, setCheckOpen] = useState(false);
  const [detail, setDetail] = useState<string | null>(null);
  useAiModal("advocate.clients.add-modal", () => setOpen(true));
  useAiModal("advocate.clients.conflict-check-modal", () => setCheckOpen(true));
  const ta = useTranslations("agent");
  // The agent's search (?q=), local only: the list has no search box of its
  // own, so it shows as a chip the lawyer can remove.
  const [q, setQ] = useState("");
  const clients = q ? res.data.filter((c) => matchesSearch([c.name, c.phone].join(" "), q)) : res.data;
  // An agent link (?client= opens that client, ?q= narrows the list), applied once.
  useAgentQuery(AGENT_KEYS, (sp) => {
    const client = (sp.get("client") ?? "").trim();
    if (client) setDetail(client);
    if (sp.has("q")) setQ((sp.get("q") ?? "").trim().slice(0, SEARCH_MAX));
  });
  const clearQ = () => {
    setQ("");
    dropAgentQuery(["q"]);
  };
  const closeDetail = () => {
    setDetail(null);
    dropAgentQuery(["client"]);
  };
  // The agent wants a client the search hides: drop the search.
  useAiReveal(/^advocate\.clients\.item\./, (id) => {
    const s = id.split(".")[3] ?? "";
    if (q && !clients.some((c) => aiSeg(c.id) === s) && res.data.some((c) => aiSeg(c.id) === s)) clearQ();
  });
  useAgentSelection("client", detail);
  useAgentFilters({ q });

  return (
    <>
      <div
        className="ppanel"
        data-ai-target={res.data.length ? undefined : "seller:client-list"}
        data-ai-id={res.data.length ? undefined : "advocate.clients"}
        data-ai-type={res.data.length ? undefined : "list"}
        data-ai-label={res.data.length ? undefined : t("title")}
      >
        <div className="ppanel__h">
          <b>{t("title")}</b>
          <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button className="btn btn--soft btn--sm" type="button" onClick={() => setCheckOpen(true)} data-ai-target="button:conflict-check" data-ai-id="advocate.clients.conflict-check"><IconShieldCheck />{tc("checkCta")}</button>
            <button className="btn btn--pri btn--sm" type="button" onClick={() => setOpen(true)} data-ai-target="button:add-client" data-ai-id="advocate.clients.add"><IconPlus />{tc("addCta")}</button>
          </span>
        </div>
        <p className="ppanel__note">{tc("lead")}</p>
        {q ? (
          <div className="agt-chips" role="group" aria-label={ta("filter.label")} data-ai-id="advocate.clients.agent-filters">
            <span className="agt-chip">
              <IconSearch aria-hidden="true" />
              <span>{`«${q}»`}</span>
              <button type="button" onClick={clearQ} aria-label={`${ta("filter.clear")}: ${q}`} title={ta("filter.clear")}>
                <IconClose aria-hidden="true" />
              </button>
            </span>
          </div>
        ) : null}

        {res.status === "loading" ? (
          <Skeleton rows={3} />
        ) : res.status === "error" ? (
          <ErrorState error={res.error} onRetry={() => res.refresh()} />
        ) : !res.data.length ? (
          <EmptyState icon={<IconUsers />} title={t("empty")} text={t("emptyText")} />
        ) : !clients.length ? (
          <EmptyState icon={<IconSearch />} title={ta("filter.none")} text={ta("filter.noneText")} action={{ label: ta("filter.clear"), onClick: clearQ }} />
        ) : (
          <div className="pclients" data-ai-target="seller:client-list" data-ai-label={t("title")} data-ai-id="advocate.clients" data-ai-type="list">
            {clients.map((c) => (
              <div
                className="pclient pclient--btn"
                key={c.id}
                role="button"
                tabIndex={0}
                onClick={() => setDetail(c.id)}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setDetail(c.id); } }}
                data-ai-id={c.id ? aiId("advocate.clients.item", c.id) : undefined}
                data-ai-type="list_item"
                data-ai-entity-type="client"
                data-ai-entity-id={c.id || undefined}
                data-ai-label={[t("casesCount", { n: c.casesCount }), c.hasConflict ? t("conflict") : ""].filter(Boolean).join(" · ")}
                data-ai-private
              >
                <span className="pclient__av">{initials(c.name || "?")}</span>
                <div className="pclient__m">
                  <b>{c.name || "—"}</b>
                  <span>
                    {phoneLocked(c, c.ordersCount > 0) ? (
                      <>
                        <em className="pclient__lock" data-ai-id={c.id ? `${aiId("advocate.clients.item", c.id)}.phone-locked` : undefined}>
                          <IconLock aria-hidden="true" />
                          {c.phoneHiddenReason === "service_closed" ? tc("phoneClosed") : tc("phoneLocked")}
                        </em>
                        {" · "}
                      </>
                    ) : null}
                    {[phoneLocked(c, c.ordersCount > 0) ? "" : c.phone, t("casesCount", { n: c.casesCount }), c.ordersCount ? t("ordersCount", { n: c.ordersCount }) : tc("manual")]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                  {c.hasConflict ? (
                    <em className="pclient__conflict">
                      <IconAlert />
                      {t("conflictAlert")}
                    </em>
                  ) : null}
                </div>
                {c.activeCaseIds.length ? (
                  <span className="pclient__badge pclient__badge--ok">{t("activeCases", { n: c.activeCaseIds.length })}</span>
                ) : null}
                {c.hasConflict ? <span className="pclient__badge pclient__badge--warn">{t("conflict")}</span> : null}
              </div>
            ))}
          </div>
        )}
      </div>

      <NewClientModal open={open} onClose={() => setOpen(false)} onSaved={() => setKey((k) => k + 1)} />
      <ConflictModal open={checkOpen} onClose={() => setCheckOpen(false)} />
      <ClientDetailModal id={detail} onClose={closeDetail} />
    </>
  );
}

const split = (s: string) => s.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);
const EMPTY_CLIENT = { name: "", phone: "", pinfl: "", company: "", opponents: "", representatives: "", notes: "" };

function NewClientModal({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void }) {
  const tc = useTranslations("portal.clientsTools");
  const [f, setF] = useState(EMPTY_CLIENT);
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState<ConflictResult | null>(null);
  const set = (k: keyof typeof f, v: string) => {
    setF((x) => ({ ...x, [k]: v }));
    setConflict(null);
  };
  const close = () => {
    setConflict(null);
    onClose();
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || f.name.trim().length < 2) return;
    setBusy(true);
    const name = f.name.trim();
    try {
      // The check runs first so a match is shown before the record is saved (§1).
      const c = await checkConflict({ phone: f.phone, pinfl: f.pinfl, opponent: f.opponents ? split(f.opponents)[0] : undefined, representatives: split(f.representatives) }).catch(() => null);
      setConflict(c);
      await createLawyerClient({ name, phone: f.phone.trim(), pinfl: f.pinfl.trim(), company: f.company.trim(), opponents: split(f.opponents), representatives: split(f.representatives), notes: f.notes.trim() });
      notify.success(tc("saved"), { id: "client-new", body: name });
      setF(EMPTY_CLIENT);
      onSaved();
      if (c?.status !== "potential_conflict") close();
    } catch (err) {
      notify.error(tc("saveError"), { id: "client-new", error: err });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={close} title={tc("addTitle")}>
      <form className="cform" style={{ maxWidth: "none" }} onSubmit={submit} data-ai-id="advocate.clients.add-modal" data-ai-type="modal" data-ai-label={tc("addTitle")} data-ai-private>
        <p className="advmuted">{tc("addLead")}</p>
        <div className="cform__row2">
          <div><label>{tc("name")}</label><input value={f.name} onChange={(e) => set("name", e.target.value)} required minLength={2} /></div>
          <div><label>{tc("phone")}</label><input value={f.phone} onChange={(e) => set("phone", e.target.value)} placeholder="+998 __ ___ __ __" inputMode="tel" /></div>
        </div>
        <div className="cform__row2">
          <div><label>{tc("pinfl")}</label><input value={f.pinfl} onChange={(e) => set("pinfl", e.target.value.replace(/\D/g, "").slice(0, 14))} inputMode="numeric" placeholder={tc("pinflPh")} /></div>
          <div><label>{tc("company")}</label><input value={f.company} onChange={(e) => set("company", e.target.value)} /></div>
        </div>
        <div><label>{tc("opponents")}</label><input value={f.opponents} onChange={(e) => set("opponents", e.target.value)} placeholder={tc("listPh")} /></div>
        <div><label>{tc("representatives")}</label><input value={f.representatives} onChange={(e) => set("representatives", e.target.value)} placeholder={tc("listPh")} /></div>
        <div><label>{tc("notes")}</label><textarea rows={2} value={f.notes} onChange={(e) => set("notes", e.target.value)} /></div>
        {conflict ? <ConflictView r={conflict} /> : null}
        <button className="btn btn--pri btn--full" type="submit" disabled={busy || f.name.trim().length < 2}>{busy ? tc("saving") : tc("save")}</button>
      </form>
    </Modal>
  );
}

function ConflictModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const tc = useTranslations("portal.clientsTools");
  const [f, setF] = useState({ phone: "", pinfl: "", opponent: "", representatives: "" });
  const [busy, setBusy] = useState(false);
  const [r, setR] = useState<ConflictResult | null>(null);
  const [miss, setMiss] = useState(false);
  // The answer belongs to what was typed when it was asked for.
  const set = (k: keyof typeof f, v: string) => {
    setF((x) => ({ ...x, [k]: v }));
    setR(null);
    setMiss(false);
  };
  async function run(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (![f.phone, f.pinfl, f.opponent, f.representatives].some((v) => v.trim())) {
      setMiss(true);
      return;
    }
    setBusy(true);
    try {
      setR(await checkConflict({ phone: f.phone, pinfl: f.pinfl, opponent: f.opponent, representatives: split(f.representatives) }));
      notify.dismiss("client-conflict-check");
    } catch (e) {
      setR(null);
      notify.error(tc("checkError"), { id: "client-conflict-check", error: e });
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open={open} onClose={onClose} title={tc("checkTitle")}>
      <form className="cform" style={{ maxWidth: "none" }} onSubmit={run} data-ai-id="advocate.clients.conflict-check-modal" data-ai-type="modal" data-ai-label={tc("checkTitle")} data-ai-private>
        <p className="advmuted">{tc("checkLead")}</p>
        <div className="cform__row2">
          <div><label>{tc("phone")}</label><input value={f.phone} onChange={(e) => set("phone", e.target.value)} inputMode="tel" /></div>
          <div><label>{tc("pinfl")}</label><input value={f.pinfl} onChange={(e) => set("pinfl", e.target.value.replace(/\D/g, "").slice(0, 14))} inputMode="numeric" /></div>
        </div>
        <div><label>{tc("opponent")}</label><input value={f.opponent} onChange={(e) => set("opponent", e.target.value)} /></div>
        <div><label>{tc("representatives")}</label><input value={f.representatives} onChange={(e) => set("representatives", e.target.value)} placeholder={tc("listPh")} /></div>
        {r ? <ConflictView r={r} /> : null}
        {miss ? <InlineAlert tone="warn" compact role="alert">{tc("checkMiss")}</InlineAlert> : null}
        <button className="btn btn--pri btn--full" type="submit" disabled={busy}>{busy ? tc("checking") : tc("checkCta")}</button>
      </form>
    </Modal>
  );
}

export function ConflictView({ r }: { r: ConflictResult }) {
  const tc = useTranslations("portal.clientsTools");
  if (r.status === "clear") return <InlineAlert tone="success" title={tc("clear")} compact />;
  return (
    <InlineAlert tone="warn" title={tc("potential")}>
      <ul className="cconf__list">
        {r.matches.slice(0, 8).map((m, i) => (
          <li key={i}>{m.title || m.caseNumber || "—"} — {tc.has(`reasons.${m.reason}`) ? tc(`reasons.${m.reason}`) : m.reason}</li>
        ))}
      </ul>
    </InlineAlert>
  );
}
