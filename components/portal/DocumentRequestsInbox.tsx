"use client";

import { useEffect, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import {
  listMyLawyerDocumentRequests,
  fulfillLawyerDocumentRequestFile,
  getServiceTemplateSourceFile,
  getDocumentRequestPool,
  claimDocumentRequest,
  type LawyerDocumentRequest,
  type DocumentRequestPoolItem,
  type ClaimDocumentRequestResult,
} from "@/lib/services/backend";
import { isConflict, isForbidden, logApiError } from "@/lib/http";
import { fetchAndDeliver } from "@/lib/download";
import { useResource } from "@/lib/useResource";
import { humanizeSlug } from "@/lib/lawyers";
import { subscribeUserEvents } from "@/lib/userSocket";
import { Skeleton, EmptyState, ErrorState } from "@/components/portal/DataState";
import { notify } from "@/lib/toast";
import FieldError from "@/components/ui/FieldError";
import InlineAlert from "@/components/ui/InlineAlert";
import Modal from "@/components/admin/Modal";
import DocTemplateViewer from "./DocTemplateViewer";
import PhoneLock from "@/components/marketplace/order/PhoneLock";
import CopilotLauncher from "@/components/copilot/CopilotLauncher";
import { useCopilotAvailable } from "@/components/copilot/store";
import { statusLabel } from "@/lib/labels";
import { shortDateTime } from "@/lib/date";
import { IconFileText, IconUser, IconPhone, IconCheck, IconClock, IconEye, IconDownload, IconUpload, IconAlert, IconTag, IconLock, IconLayers, IconInbox, IconBriefcase, IconClipboardCheck } from "@/components/icons";
import WorkFilterBar, { inPeriod, useStoredFilters, type Period } from "./WorkFilterBar";
import { matchesSearch } from "@/lib/searchText";
import { aiId, aiSeg } from "@/lib/ai/ids";
import { useAiSelection } from "@/lib/ai/registry";
import { revealTarget, useAiReveal } from "@/lib/guide/targets";
import { useAgentQuery } from "@/lib/agent/useAgentQuery";
import { useAgentFilters } from "@/lib/agent/selection";

const AI = "advocate.document-requests";
const itemAiId = (id: string) => (id ? aiId(`${AI}.item`, id) : undefined);

const FLOWS = ["template_lawyer_assisted", "custom_from_scratch", "review_existing_document"] as const;
const LATE_MS = 24 * 3600 * 1000;

type Filterable = { title: string; clientName: string; serviceName: string; need: string; requestedDocumentType: string; createdAt: string; flow?: string };

function useAgo() {
  const tf = useTranslations("portal.workFilters");
  return (iso: string) => {
    const t = Date.parse(iso);
    if (Number.isNaN(t)) return "";
    const m = Math.max(0, Math.round((Date.now() - t) / 60000));
    if (m < 1) return tf("ago.now");
    if (m < 60) return tf("ago.minutes", { n: m });
    const h = Math.round(m / 60);
    if (h < 24) return tf("ago.hours", { n: h });
    return tf("ago.days", { n: Math.round(h / 24) });
  };
}

function FlowBadge({ flow }: { flow?: string }) {
  const tf = useTranslations("portal.workFilters");
  if (!flow || !tf.has(`flow.${flow}`)) return null;
  return (
    <span className={`wfb__flow wfb__flow--${flow}`}>
      <IconLayers />
      {tf(`flow.${flow}`)}
    </span>
  );
}

// LEXGO_FRONTEND_WORD_EDITOR_DESIGN_GUIDE.md: 4 tabs instead of two stacked
// sections — "Yangi so'rovlar" is the live pool (unclaimed, realtime);
// "Menga biriktirilgan"/"Jarayonda"/"Yakunlangan" are the same
// /lawyers/me/document-requests list, narrowed by the status filter the
// backend itself documents (?status=claimed|open_pool|completed) rather
// than re-deriving those buckets client-side. A record that went through
// the pool flow (status open_pool/claimed/completed) opens the full-page
// editor workspace (DocumentEditorWorkspace, via basePath); an older
// pre-pool record (no such status — LEXGO_LAWYER_DOCUMENT_FILE_FLOW_FRONTEND.md's
// flow) still opens the original upload-a-file FulfillModal below.
// Not role-gated to "lawyer" on the backend (owner / documents.manage /
// call-center can all see and act), so this same component is mounted under
// both /portal/lawyer and /portal/advocate — see SellerCases.tsx for the
// same ns-prop sharing convention this follows.
const POOL_FLOW_STATUSES = new Set(["open_pool", "claimed", "completed"]);

type Tab = "pool" | "assigned" | "progress" | "done";
type Mine = Exclude<Tab, "pool">;
const MINE: Mine[] = ["assigned", "progress", "done"];
const isMine = (v: string): v is Mine => (MINE as string[]).includes(v);

export default function DocumentRequestsInbox({ ns, basePath }: { ns: string; basePath: string }) {
  const t = useTranslations(ns);
  const tcm = useTranslations("portal.common");
  const locale = useLocale();
  const router = useRouter();

  const tf = useTranslations("portal.workFilters");
  const [f, setF, resetF] = useStoredFilters("docreq", { q: "", flow: "", docType: "", period: "", sort: "new", status: "assigned" });
  const [view, setView] = useState<"pool" | "mine">("pool");
  const mine: Mine = isMine(f.status) ? f.status : "assigned";
  const tab: Tab = view === "pool" ? "pool" : mine;
  const setTab = (next: Tab) => {
    if (next === "pool") {
      setView("pool");
      return;
    }
    setView("mine");
    setF({ status: next });
  };
  const [target, setTarget] = useState<LawyerDocumentRequest | null>(null);

  const [poolReloadKey, setPoolReloadKey] = useState(0);
  const pool = useResource<DocumentRequestPoolItem>(getDocumentRequestPool, [poolReloadKey]);
  // Claimed (by us or by someone else, via 409) cards are hidden right away
  // rather than waiting on the next poolReloadKey fetch to land.
  const [gone, setGone] = useState<Set<string>>(new Set());
  const poolVisible = pool.data.filter((p) => !gone.has(p.id));

  const [reloadKey, setReloadKey] = useState(0);
  const assigned = useResource<LawyerDocumentRequest>(() => listMyLawyerDocumentRequests(), [reloadKey]);
  const progress = useResource<LawyerDocumentRequest>(() => listMyLawyerDocumentRequests("claimed"), [reloadKey]);
  const done = useResource<LawyerDocumentRequest>(() => listMyLawyerDocumentRequests("completed"), [reloadKey]);
  // "Menga biriktirilgan" is everything ever assigned to this account — the
  // unfiltered list minus still-open pool items (those belong only in the
  // dedicated pool tab, with its own working claim button; an unclaimed
  // item has no editorUrl/fulfillFileUrl for a click here to do anything
  // with).
  const assignedList = assigned.data.filter((r) => r.status !== "open_pool");

  const pass = (r: Filterable, skipFlow = false) => {
    if (!skipFlow && f.flow && r.flow !== f.flow) return false;
    if (f.docType && (r.requestedDocumentType || "").trim() !== f.docType) return false;
    if (!inPeriod(r.createdAt, f.period as Period)) return false;
    if (f.q.trim() && !matchesSearch([r.title, r.clientName, r.serviceName, r.need, r.requestedDocumentType].join(" "), f.q)) return false;
    return true;
  };
  const order = <T extends Filterable>(rows: T[]) => {
    const made = (r: T) => Date.parse(r.createdAt) || 0;
    return [...rows].sort((a, b) => (f.sort === "old" ? made(a) - made(b) : made(b) - made(a)));
  };

  // Realtime — no polling: another advocate claiming a pooled request, or a
  // new one landing, refreshes the pool tab the instant it happens.
  useEffect(() => {
    return subscribeUserEvents((e) => {
      if (e.event === "document_request.pool_created" || e.event === "document_request.claimed" || e.event === "document_request.pool_removed") {
        setPoolReloadKey((k) => k + 1);
      }
      if (e.event === "document_request.claimed" || e.event === "document_request.completed" || e.event === "document_request.payment_approved") {
        setReloadKey((k) => k + 1);
      }
    });
  }, []);

  // "Ishni olish" → "Advokat workspace ochiladi": claiming is step 3 of a
  // four-step flow that ends in the editor, so it goes straight there rather
  // than dropping the advocate back on a list to find the case again. The
  // claim response carries the record id (or it is recovered from the claim
  // URL) so this works even when the pool item's own id is not the record's.
  function onClaimed(id: string, result: ClaimDocumentRequestResult) {
    setGone((s) => new Set(s).add(id));
    setReloadKey((k) => k + 1);
    setTab("assigned");
    router.push(`${basePath}/${result.recordId || id}/editor`);
  }

  function openRecord(r: LawyerDocumentRequest) {
    if (!POOL_FLOW_STATUSES.has(r.status)) {
      setTarget(r);
      return;
    }
    // "can_open_editor=false bo'lsa editor button disabled bo'lsin" — the row
    // is inert rather than walking the advocate into a 409.
    if (!r.canOpenEditor && r.status !== "completed") return;
    router.push(`${basePath}/${r.id}/editor`);
  }

  const poolShown = order(poolVisible.filter((r) => pass(r)));
  const assignedShown = order(assignedList.filter((r) => pass(r)));
  const progressShown = order(progress.data.filter((r) => pass(r)));
  const doneShown = order(done.data.filter((r) => pass(r)));
  useAiSelection("document_requests_tab", tab);
  useAiReveal(/^advocate\.document-requests\.item\./, (id) => {
    const seg = id.split(".")[3] ?? "";
    const has = (rows: { id: string }[]) => rows.some((r) => aiSeg(r.id) === seg);
    const next: Tab | "" = has(poolVisible) ? "pool" : has(assignedList) ? "assigned" : has(progress.data) ? "progress" : has(done.data) ? "done" : "";
    if (!next) return;
    const visible = next === "pool" ? poolShown : next === "assigned" ? assignedShown : next === "progress" ? progressShown : doneShown;
    if (!has(visible)) resetF();
    setTab(next);
  });
  // ?focus= from an agent link: once every list is here, the reveal above
  // opens the tab that holds it (and clears a filter that hides it).
  const [focusId, setFocusId] = useState("");
  useAgentQuery(["focus"], (sp) => setFocusId((sp.get("focus") ?? "").trim()));
  const listsReady = [pool, assigned, progress, done].every((r) => r.status !== "loading");
  useEffect(() => {
    if (!focusId || !listsReady) return;
    const id = itemAiId(focusId);
    /* eslint-disable-next-line react-hooks/set-state-in-effect -- applied once per agent link */
    setFocusId("");
    if (id) void revealTarget(id);
  }, [focusId, listsReady]);
  useAgentFilters({ tab: tab === "pool" ? "" : tab, q: f.q.trim(), flow: f.flow, doc_type: f.docType, period: f.period });
  const activeRows = tab === "assigned" ? assignedShown : tab === "progress" ? progressShown : tab === "done" ? doneShown : [];
  const listEmpty = !(tab === "pool" ? poolShown.length : activeRows.length);
  const activeStatus = tab === "assigned" ? assigned.status : tab === "progress" ? progress.status : tab === "done" ? done.status : pool.status;
  const activeRes = tab === "assigned" ? assigned : tab === "progress" ? progress : done;
  const tabSource: Filterable[] = tab === "pool" ? poolVisible : tab === "assigned" ? assignedList : tab === "progress" ? progress.data : done.data;
  const tabTotal = tabSource.length;
  const noRecords = !tabTotal && (tab === "assigned" || !assignedList.length);
  const flowCount = (fl: string) => tabSource.filter((r) => pass(r, true) && (!fl || r.flow === fl)).length;
  const docTypes = useMemo(() => {
    const all = [...pool.data, ...assigned.data].map((r) => (r.requestedDocumentType || "").trim()).filter(Boolean);
    return Array.from(new Set(all)).sort((a, b) => a.localeCompare(b));
  }, [pool.data, assigned.data]);
  const statusGroup = {
    key: "status",
    label: t("statusLabel"),
    icon: IconClipboardCheck,
    value: mine,
    empty: "assigned",
    onChange: (v: string) => {
      if (isMine(v)) setF({ status: v });
    },
    options: [
      { value: "assigned", label: tf("stage.all"), count: assignedShown.length },
      { value: "progress", label: t("tabInProgress"), count: progressShown.length },
      { value: "done", label: t("tabCompleted"), count: doneShown.length },
    ],
  };
  const flowGroup = {
    key: "flow",
    label: tf("flowLabel"),
    icon: IconLayers,
    value: f.flow,
    onChange: (v: string) => setF({ flow: v }),
    options: ["", ...FLOWS].map((fl) => ({ value: fl, label: tf(`flow.${fl || "all"}`), count: flowCount(fl) })),
  };
  const filteredEmpty = (
    <div className="wfb__empty">
      <EmptyState icon={<IconFileText />} title={tf("emptyFiltered")} text={tf("emptyFilteredText")} />
      <button type="button" className="btn btn--line btn--sm" onClick={resetF}>{tf("reset")}</button>
    </div>
  );

  return (
    <div
      className="ppanel"
      data-ai-target={(tab === "pool" ? poolShown.length : activeRows.length) ? undefined : "list:document-requests"}
      data-ai-id={listEmpty ? `${AI}.list` : undefined}
      data-ai-type={listEmpty ? "list" : undefined}
      data-ai-label={listEmpty ? t("title") : undefined}
    >
      <div className="ppanel__h">
        <b>{t("title")}</b>
        <CopilotLauncher surface="lawyer_document_request" context={{ label: t("title"), tab }} />
      </div>

      {/* Its own class, not just .docb__tabs: that one is the document
          builder's mobile-only form/document switcher and is display:none
          from 980px up — reusing it hid this whole tab strip on every
          desktop, which is the call-center advocate's actual device. */}
      <div className="docb__tabs dreq__tabs" role="tablist" aria-label={t("title")} data-ai-target="document-requests:tabs" data-ai-id={`${AI}.tabs`}>
        <button type="button" role="tab" aria-selected={view === "pool"} className={view === "pool" ? "on" : ""} onClick={() => setView("pool")} data-ai-id={`${AI}.tab.pool`}>
          <IconInbox aria-hidden="true" />
          {t("tabNewRequests")}
          <span className="docb__tabn">{poolShown.length}</span>
        </button>
        <button type="button" role="tab" aria-selected={view === "mine"} className={view === "mine" ? "on" : ""} onClick={() => setView("mine")} data-ai-id={`${AI}.tab.assigned`}>
          <IconBriefcase aria-hidden="true" />
          {t("tabAssigned")}
          <span className="docb__tabn">{assignedShown.length}</span>
        </button>
      </div>

      <WorkFilterBar
        q={f.q}
        onQ={(v) => setF({ q: v })}
        placeholder={tf("searchDocs")}
        chips={view === "mine" ? [statusGroup, flowGroup] : [flowGroup]}
        selects={
          docTypes.length || f.docType
            ? [
                {
                  key: "docType",
                  label: tf("docType"),
                  icon: IconFileText,
                  value: f.docType,
                  onChange: (v) => setF({ docType: v }),
                  options: [{ value: "", label: tf("docTypeAll") }, ...docTypes.map((d) => ({ value: d, label: d }))],
                },
              ]
            : []
        }
        period={f.period as Period}
        onPeriod={(v) => setF({ period: v })}
        sort={f.sort}
        onSort={(v) => setF({ sort: v })}
        sortOptions={["new", "old"].map((o) => ({ value: o, label: tf(`sort.${o}`) }))}
        onReset={resetF}
        resultCount={activeStatus === "ready" ? (tab === "pool" ? poolShown.length : activeRows.length) : undefined}
        aiTarget="document-requests:filters"
        aiBase={AI}
      />

      {/* A failed fetch must never be dressed up as an empty pool — an
          advocate told "no requests" stops checking, which is the opposite
          of the truth on a 403/500. */}
      {tab === "pool" ? (
        pool.status === "loading" ? (
          <Skeleton rows={3} />
        ) : pool.status === "error" ? (
          <ErrorState title={t("loadError")} error={pool.error} onRetry={pool.refresh} />
        ) : !poolVisible.length ? (
          <EmptyState icon={<IconFileText />} title={t("empty")} text={t("emptyText")} />
        ) : !poolShown.length ? (
          filteredEmpty
        ) : (
          <div className="pcards" data-ai-target="list:document-requests" data-ai-label={t("title")} data-ai-id={`${AI}.list`} data-ai-type="list">
            {poolShown.map((p) => (
              <PoolCard key={p.id} item={p} ns={ns} tcm={tcm} onClaimed={(r) => onClaimed(p.id, r)} onTaken={() => setGone((s) => new Set(s).add(p.id))} />
            ))}
          </div>
        )
      ) : activeStatus === "loading" ? (
        <Skeleton rows={3} />
      ) : activeStatus === "error" ? (
        <ErrorState title={t("loadError")} error={activeRes.error} onRetry={activeRes.refresh} />
      ) : noRecords ? (
        <EmptyState icon={<IconFileText />} title={t("empty")} text={t("emptyText")} />
      ) : !activeRows.length ? (
        filteredEmpty
      ) : (
        <div className="pcards" data-ai-target="list:document-requests" data-ai-label={t("title")} data-ai-id={`${AI}.list`} data-ai-type="list">
          {activeRows.map((r) => {
            const locked = POOL_FLOW_STATUSES.has(r.status) && !r.canOpenEditor && r.status !== "completed";
            // can_open_editor=false: the card is shown for reading only — a
            // plain block, not a dead button (owner law: no disabled actions).
            const attrs = {
              "data-ai-id": itemAiId(r.id),
              "data-ai-type": "card",
              "data-ai-entity-type": "document_request",
              "data-ai-entity-id": r.id || undefined,
              "data-ai-label": [r.serviceName, statusLabel(tcm, r.status || r.request.status, "docStatus")].filter(Boolean).join(" · ") || t("title"),
              "data-ai-private": true,
            };
            const body = (
              <>
                <div className="pcase__h">
                  <b className="pcase__ttl">{r.title || r.clientName || t("title")}</b>
                  <span className="advmuted">{statusLabel(tcm, r.status || r.request.status, "docStatus")}</span>
                </div>
                {r.clientName ? (
                  <small>
                    <IconUser />
                    {r.clientName}
                  </small>
                ) : null}
                <FlowBadge flow={r.flow} />
                {/* What the client asked for, in their own words when they
                    wrote their own — the backend says which it was. */}
                {r.requestedDocumentType ? (
                  <span className={`dtag${r.requestedDocumentTypeIsCustom ? " dtag--own" : ""}`}>
                    <IconTag />
                    {r.requestedDocumentType}
                  </span>
                ) : null}
                {r.need ? <p>{r.need}</p> : null}
                {r.createdAt ? <small>{shortDateTime(r.createdAt, locale)}</small> : null}
                {/* §15 L600 "can_open_editor=false bo'lsa ... editor_block_reason
                    ko'rsatsin". The row was already inert, but the only
                    explanation was a `title` tooltip — invisible on touch,
                    invisible to anyone who does not hover a button that
                    looks dead anyway, and gone entirely for a disabled
                    control in some browsers. The reason is a real line in
                    the card now. A claimable row says so ("take the case
                    first"); anything else is a block this account cannot
                    lift. The backend's own editor_block_reason is not on
                    the LIST payload that backend.ts normalises, so the
                    per-record wording is shown in the workspace instead —
                    see DocumentEditorWorkspace's block panel. */}
                {locked ? (
                  <span className="pcase__lock">
                    <IconLock />
                    {r.canClaim ? t("needClaimLead") : t("editorBlockedCard")}
                  </span>
                ) : null}
              </>
            );
            return locked ? (
              <div key={r.id} className="pcase pcase--locked" {...attrs}>
                {body}
              </div>
            ) : (
              <button key={r.id} className="pcase pcase--btn" type="button" onClick={() => openRecord(r)} {...attrs}>
                {body}
              </button>
            );
          })}
        </div>
      )}

      <FulfillModal ns={ns} target={target} onClose={() => setTarget(null)} onDone={() => setReloadKey((k) => k + 1)} />
    </div>
  );
}

// One open-pool card: a claim button that turns into a taken/claimed badge,
// same accept/decline/taken shape as OrderActions.tsx elsewhere in the
// portal (.pcase__act/.pcase__done/.pcase__err) — not a bespoke look. The
// need text starts clamped to ~2 lines ("2-3 qator preview") with a
// "Batafsil" toggle to read the rest, same pattern .pcase__q already uses.
function PoolCard({
  item,
  ns,
  tcm,
  onClaimed,
  onTaken,
}: {
  item: DocumentRequestPoolItem;
  ns: string;
  tcm: ReturnType<typeof useTranslations>;
  onClaimed: (result: ClaimDocumentRequestResult) => void;
  onTaken: () => void;
}) {
  const t = useTranslations(ns);
  const tn = useTranslations("common.notify");
  const locale = useLocale();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<"" | "claimed" | "taken">("");
  const [expanded, setExpanded] = useState(false);
  // 403 on claim: this account may not take the case — the button leaves.
  const [denied, setDenied] = useState(false);
  const ago = useAgo();
  const tfw = useTranslations("portal.workFilters");
  const [now] = useState(() => Date.now());
  const late = item.status === "open_pool" && !!item.createdAt && now - Date.parse(item.createdAt) > LATE_MS;

  async function claim() {
    if (busy || done) return;
    setBusy(true);
    try {
      const result = await claimDocumentRequest(item.claimUrl);
      notify.dismiss(`docreq-claim:${item.id}`);
      setDone("claimed");
      onClaimed(result);
    } catch (e) {
      if (isConflict(e)) {
        notify.dismiss(`docreq-claim:${item.id}`);
        setDone("taken");
        onTaken();
      } else if (isForbidden(e)) {
        setDenied(true);
        notify.error(t("claimError"), { id: `docreq-claim:${item.id}`, error: e });
      } else {
        logApiError("document-request claim", e);
        notify.error(t("claimError"), { id: `docreq-claim:${item.id}`, error: e, action: { label: tn("retry"), onClick: () => void claim() } });
      }
    } finally {
      setBusy(false);
    }
  }

  // The card's documented rows, in the documented order: document name,
  // client, service, a 2-3 line preview of the request, created time, status.
  return (
    <div
      className={`pcase${late ? " pcase--late" : ""}`}
      data-ai-id={itemAiId(item.id)}
      data-ai-type="card"
      data-ai-entity-type="document_request"
      data-ai-entity-id={item.id || undefined}
      data-ai-label={[item.serviceName, item.status === "open_pool" ? t("statusNew") : statusLabel(tcm, item.status, "docStatus")].filter(Boolean).join(" · ") || t("title")}
      data-ai-private
    >
      <div className="pcase__h">
        <b className="pcase__ttl">{item.title || t("title")}</b>
        <span className="st st--new">{item.status === "open_pool" ? t("statusNew") : statusLabel(tcm, item.status, "docStatus")}</span>
      </div>
      {item.clientName ? (
        <small>
          <IconUser />
          {item.clientName}
        </small>
      ) : null}
      {item.serviceName ? (
        <small>
          <span className="advmuted">{t("serviceLabel")}:</span> {item.serviceName}
        </small>
      ) : null}
      <FlowBadge flow={item.flow} />
      {item.requestedDocumentType ? (
        <span className={`dtag${item.requestedDocumentTypeIsCustom ? " dtag--own" : ""}`}>
          <IconTag />
          {item.requestedDocumentType}
        </span>
      ) : null}
      {item.need ? <p className={`pcase__q${expanded ? " on" : ""}`}>{item.need}</p> : null}
      {item.createdAt ? (
        <small className={late ? "pcase__wait" : undefined} title={shortDateTime(item.createdAt, locale)}>
          <IconClock />
          {late ? tfw("waitingSince", { ago: ago(item.createdAt) }) : `${ago(item.createdAt)} · ${shortDateTime(item.createdAt, locale)}`}
        </small>
      ) : null}
      {done === "claimed" ? (
        <span className="pcase__done pcase__done--accept">
          <IconCheck />
          {t("claimedOk")}
        </span>
      ) : done === "taken" ? (
        <span className="pcase__done pcase__done--taken">
          <IconAlert />
          {t("claimedByOther")}
        </span>
      ) : !item.need && (!item.canClaim || denied) ? null : (
        <div className="pcase__act">
          {item.need ? (
            <button type="button" className="btn btn--line btn--sm" onClick={() => setExpanded((v) => !v)}>
              {tcm("details")}
            </button>
          ) : null}
          {/* can_claim=false (or a 403): the claim is not offered at all. */}
          {item.canClaim && !denied ? (
            <button className="btn btn--grad btn--sm" type="button" onClick={claim} disabled={busy} data-ai-id={item.id ? aiId(`${AI}.item`, item.id, "claim") : undefined} data-ai-label={t("claim")}>
              {busy ? t("claiming") : t("claim")}
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}

type FulfillResult = Awaited<ReturnType<typeof fulfillLawyerDocumentRequestFile>>;

// Exported for DocumentEditorWorkspace: §14's first start option ("Advokat
// o'zi file upload qiladi") is this exact dialogue, and the workspace opens
// the one that already exists rather than growing a second DOCX-upload form
// that would have to be kept in step with it.
export function FulfillModal({
  ns,
  target,
  onClose,
  onDone,
}: {
  ns: string;
  target: LawyerDocumentRequest | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useTranslations(ns);
  const tf = useTranslations("portal.client.documents.fields");
  const tn = useTranslations("common.notify");
  const copilotRoom = target?.secureChatRoomId ? { type: "secure_chat", id: target.secureChatRoomId, code: target.request.workId || undefined, title: target.requestedDocumentType || target.title || target.serviceName || undefined } : null;
  const copilotOn = useCopilotAvailable(copilotRoom ?? false);
  const [file, setFile] = useState<File | null>(null);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [fileErr, setFileErr] = useState("");
  const [done, setDone] = useState<FulfillResult | null>(null);
  const [dlBusy, setDlBusy] = useState(false);
  // Which file the inline-preview modal is showing, if any — the template
  // (client's blank clean-source-file) or the advocate's own just-uploaded
  // result. Never a browser tab (see DocTemplateViewer's own comment: a
  // browser can't render DOCX, so opening one in a new tab just flashed a
  // blank tab and silently forced a download instead of showing anything).
  const [preview, setPreview] = useState<"template" | "result" | "">("");

  const [prevId, setPrevId] = useState(target?.id);
  if (target?.id !== prevId) {
    setPrevId(target?.id);
    setFile(null);
    setNotes("");
    setFileErr("");
    setDone(null);
    setPreview("");
  }

  function pickFile(f: File | null) {
    if (f && !/\.docx$/i.test(f.name)) {
      setFile(null);
      setFileErr(t("invalidFileType"));
      return;
    }
    setFileErr("");
    setFile(f);
  }

  // The template is fetched through the authed proxy like every other file
  // in this app (never a plain link) — clean-source-file, already blank in
  // place of {{field}} markers per LEXGO_CLEAN_TEMPLATE_DOWNLOAD_FRONTEND.md,
  // is what template_file.download_url/inline_url already point at.
  async function downloadTemplate() {
    const tpl = target?.templateFile;
    if (!tpl?.hasFile || dlBusy) return;
    setDlBusy(true);
    const ok = await fetchAndDeliver(() => getServiceTemplateSourceFile(tpl.downloadUrl || tpl.inlineUrl), tpl.fileName || "shablon.docx", true);
    if (ok) notify.dismiss(`docreq-tpl:${target?.id ?? ""}`);
    else notify.error(t("templateError"), { id: `docreq-tpl:${target?.id ?? ""}`, action: { label: tn("retry"), onClick: () => void downloadTemplate() } });
    setDlBusy(false);
  }

  async function submit() {
    if (!target || !file || busy) return;
    setBusy(true);
    try {
      const result = await fulfillLawyerDocumentRequestFile(target.fulfillFileUrl, file, notes.trim() || undefined);
      notify.dismiss(`docreq-fulfill:${target.id}`);
      setDone(result);
      onDone();
    } catch (e) {
      notify.error(t("fulfillError"), { id: `docreq-fulfill:${target.id}`, error: e });
    } finally {
      setBusy(false);
    }
  }

  const answerEntries = target ? Object.entries(target.answers).filter(([, v]) => v != null && v !== "") : [];
  const tpl = target?.templateFile;

  return (
    <Modal open={!!target} onClose={onClose} title={target?.clientName || target?.title || t("title")} wide>
      {target && copilotOn ? (
        <div style={{ display: "flex", marginBottom: 14 }}>
          <CopilotLauncher
            surface="lawyer_document_request"
            entity={copilotRoom}
            title={[target.request.workId ? `#${target.request.workId}` : "", target.requestedDocumentType || target.title || target.serviceName].filter(Boolean).join(" · ") || undefined}
            context={{ label: target.requestedDocumentType || target.title || target.serviceName || t("title"), work_id: target.request.workId || undefined, status: target.status || undefined }}
          />
        </div>
      ) : null}
      {target ? (
        <div className="cform docassist" style={{ maxWidth: "none" }} data-ai-id={`${AI}.upload-modal`} data-ai-type="modal" data-ai-label={t("fileLabel")} data-ai-private>
          {target.clientPhone ? (
            <p className="advmuted" style={{ margin: 0, display: "flex", alignItems: "center", gap: 6 }}>
              <IconPhone style={{ width: 14, height: 14 }} />
              {target.clientPhone}
            </p>
          ) : target.clientPhoneVisible === false ? (
            <p style={{ margin: 0 }}>
              <PhoneLock reason={target.clientPhoneHiddenReason} aiId={`${AI}.upload-modal.phone-locked`} />
            </p>
          ) : null}

          <section className="docassist__sec">
            <label>{t("need")}</label>
            <p style={{ margin: 0, fontSize: ".92rem" }}>{target.need || "—"}</p>
            {answerEntries.length ? (
              <div className="oquote" style={{ marginTop: 4 }}>
                {answerEntries.map(([k, v]) => (
                  <div className="oquote__row" key={k}>
                    <span>{tf.has(k.toLowerCase()) ? tf(k.toLowerCase()) : humanizeSlug(k)}</span>
                    <b>{String(v)}</b>
                  </div>
                ))}
              </div>
            ) : null}
          </section>

          <section className="docassist__sec">
            <label>{t("templateLabel")}</label>
            {tpl?.hasFile ? (
              <div className="chiprow" style={{ margin: "4px 0 0" }}>
                <button type="button" className="btn btn--line btn--sm" onClick={() => setPreview("template")}>
                  <IconEye /> {t("viewTemplate")}
                </button>
                <button type="button" className="btn btn--line btn--sm" disabled={dlBusy} onClick={downloadTemplate}>
                  <IconDownload /> {dlBusy ? t("processingShort") : t("downloadTemplate")}
                </button>
              </div>
            ) : (
              <p className="advmuted">{t("noTemplate")}</p>
            )}
          </section>

          {done ? (
            <section className="docassist__sec">
              <InlineAlert tone="success" role="status">{t("fulfilled")}</InlineAlert>
              {done.file ? (
                <button type="button" className="btn btn--line btn--full" style={{ marginTop: 10 }} onClick={() => setPreview("result")}>
                  <IconEye /> {t("viewResult")}
                </button>
              ) : null}
            </section>
          ) : (
            <section className="docassist__sec">
              <label>{t("fileLabel")}</label>
              <FilePicker id="fulfill-file" file={file} onPick={pickFile} placeholder={t("filePlaceholder")} chooseLabel={t("chooseFile")} errId={fileErr ? "fulfill-file-err" : undefined} />
              <FieldError id="fulfill-file-err" msg={fileErr} />
              <label htmlFor="fulfill-notes" style={{ marginTop: 4 }}>{t("notesLabel")}</label>
              <textarea id="fulfill-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
              <button className="btn btn--grad btn--full btn--lg" type="button" onClick={submit} disabled={busy || !file}>
                {busy ? t("processingShort") : t("fulfillSubmit")}
              </button>
            </section>
          )}
        </div>
      ) : null}

      <DocTemplateViewer
        open={preview === "template"}
        onClose={() => setPreview("")}
        title={tpl?.fileName || t("templateLabel")}
        fetchBlob={tpl?.hasFile ? () => getServiceTemplateSourceFile(tpl.downloadUrl || tpl.inlineUrl) : null}
        fileName={tpl?.fileName || "shablon.docx"}
      />
      <DocTemplateViewer
        open={preview === "result"}
        onClose={() => setPreview("")}
        title={done?.file?.fileName || t("viewResult")}
        fetchBlob={done?.file ? () => getServiceTemplateSourceFile(done.file!.inlineUrl || done.file!.downloadUrl) : null}
        fileName={done?.file?.fileName || "hujjat.docx"}
      />
    </Modal>
  );
}

// The native <input type=file> renders per the OS/browser's own locale (a
// Russian-Windows Chrome shows "Обзор…"/"Файл не выбран" — this app has no
// control over that text at all, and no amount of CSS reaches it) — hidden
// and driven by a real button + our own filename text instead, the standard
// way to get a fully themeable file picker.
function FilePicker({
  id,
  file,
  onPick,
  placeholder,
  chooseLabel,
  errId,
}: {
  id: string;
  file: File | null;
  onPick: (f: File | null) => void;
  placeholder: string;
  chooseLabel: string;
  errId?: string;
}) {
  return (
    <label htmlFor={id} className="filepick">
      <input id={id} type="file" accept=".docx" aria-invalid={errId ? true : undefined} aria-describedby={errId} onChange={(e) => onPick(e.target.files?.[0] ?? null)} />
      <span className="filepick__btn">
        <IconUpload />
        {chooseLabel}
      </span>
      <span className={`filepick__name${file ? "" : " advmuted"}`}>{file ? file.name : placeholder}</span>
    </label>
  );
}
