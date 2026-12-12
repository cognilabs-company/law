"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale } from "next-intl";
import { ApiError } from "@/lib/http";
import { shortDateTime } from "@/lib/date";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import CheckBox from "@/components/CheckBox";
import Select from "@/components/Select";
import { IconPackage, IconDownload, IconClose, IconCheck, IconEye, IconClock } from "@/components/icons";
import {
  createDocumentPackage,
  decideAgentApproval,
  discardDocumentPackage,
  downloadDocumentPackage,
  getAgentApproval,
  getDocumentPackage,
  listDocumentPackages,
  listPackageFiles,
  packageDocOf,
  type AgentApproval,
  type DocumentPackage,
  type PackageFile,
} from "@/lib/services/agentControls";
import { PACKAGE_MAX_BYTES, PACKAGE_MAX_FILES, approvalMatchesPackage, formatBytes, packageSelectionProblem } from "@/lib/agentControls/rules";
import { useAgentText, useRequestKeys, useSellerOrders } from "./shared";

const FILE_PAGE = 50;
const PKG_PAGE = 20;

// A user-triggered save of an authenticated binary: a short-lived object
// URL for one click, revoked right after. No token ever sits in a link.
function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Document packages: the lawyer picks ready, clean files of one owned order,
// the backend freezes them into a manifest, the lawyer reviews that exact
// selection with its hashes and confirms it in the app, and only then the
// ZIP can be downloaded. Confirmed ≠ submitted to a court.
export default function PackagesPanel() {
  const { t, failure, statusPill } = useAgentText();
  const locale = useLocale();
  const orders = useSellerOrders();
  const keys = useRequestKeys();
  const [order, setOrder] = useState("");
  const [files, setFiles] = useState<PackageFile[]>();
  const [filesTotal, setFilesTotal] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [packages, setPackages] = useState<DocumentPackage[]>();
  const [pkgTotal, setPkgTotal] = useState(0);
  const [open, setOpen] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [off, setOff] = useState(false);

  const loadFor = useCallback(async (orderId: string, fileOffset = 0, pkgOffset = 0) => {
    setProblem("");
    try {
      const [f, p] = await Promise.all([
        fileOffset >= 0 ? listPackageFiles(orderId, { limit: FILE_PAGE, offset: Math.max(0, fileOffset) }) : null,
        pkgOffset >= 0 ? listDocumentPackages(orderId, { limit: PKG_PAGE, offset: Math.max(0, pkgOffset) }) : null,
      ]);
      if (f) {
        setFiles((prev) => (fileOffset > 0 ? [...(prev ?? []), ...f.items] : f.items));
        setFilesTotal(f.total);
      }
      if (p) {
        setPackages((prev) => (pkgOffset > 0 ? [...(prev ?? []), ...p.items] : p.items));
        setPkgTotal(p.total);
      }
    } catch (e) {
      if (e instanceof ApiError && (e.status === 404 || e.status === 403) && /disabled|lawyer_required|sellers_only/.test(String(e.code ?? e.detail ?? ""))) {
        setOff(true);
        return;
      }
      setProblem(failure(e));
    }
  }, [failure]);

  function chooseOrder(id: string) {
    if (id === order) return;
    setOrder(id);
    setFiles(undefined);
    setPackages(undefined);
    setPicked([]);
    setOpen("");
    if (id) void loadFor(id);
  }

  const chosen = (files ?? []).filter((f) => picked.includes(f.fileId));
  const selProblem = packageSelectionProblem(chosen);
  const bytes = chosen.reduce((s, f) => s + f.size, 0);

  function upsert(p: DocumentPackage) {
    setPackages((prev) => [p, ...(prev ?? []).filter((x) => x.id !== p.id)]);
  }
  // A row's own refresh keeps its place in the list.
  const patch = useCallback((p: DocumentPackage) => {
    setPackages((prev) => (prev ?? []).map((x) => (x.id === p.id ? p : x)));
  }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (busy || selProblem || !title.trim()) return;
    const body = { orderId: order, fileIds: [...picked].sort(), title: title.trim() };
    const sig = JSON.stringify(body);
    setBusy(true);
    setProblem("");
    try {
      const made = await createDocumentPackage({ ...body, key: keys.keyFor(sig) });
      keys.done(sig);
      upsert(made);
      setPkgTotal((n) => n + 1);
      setPicked([]);
      setTitle("");
      setOpen(made.id);
    } catch (err) {
      if (err instanceof ApiError && err.status >= 400 && err.status < 500) keys.done(sig);
      setProblem(failure(err));
    } finally {
      setBusy(false);
    }
  }

  const orderOpts = orders.orders.map((o) => ({ value: o.id, label: [o.workId || o.id, o.serviceTitle].filter(Boolean).join(" · ") }));

  return (
    <section className="lx-card agc-card" id="agc-packages" aria-labelledby="agc-pk-h">
      <header className="lxs-h">
        <span className="lxs-h__ic" aria-hidden="true"><IconPackage /></span>
        <div className="lxs-h__t">
          <h2 id="agc-pk-h">{t("pk.title")}</h2>
          <small>{t("pk.lead")}</small>
        </div>
      </header>
      {off ? (
        <p className="agc-hint">{t("off")}</p>
      ) : (
        <>
          <div className="agc-field">
            <span className="agc-lbl" id="agc-pk-order">{t("pk.order")}</span>
            <Select value={order} onChange={chooseOrder} options={orderOpts} placeholder={t("pk.orderPh")} ariaLabel={t("pk.order")} search={orderOpts.length > 8} />
            {orders.more && orders.orders.length ? (
              <button type="button" className="btn btn--line btn--sm agc-more" disabled={orders.loading} onClick={() => void orders.load()}>{orders.loading ? t("loading") : t("moreOrders")}</button>
            ) : null}
            {orders.failed ? <p className="agc-hint">{t("ordersFailed")}</p> : null}
          </div>
          {problem ? <p className="agc-alert" role="alert">{problem}</p> : null}

          {order ? (
            <>
              <form className="agc-form" onSubmit={create}>
                <div className="agc-field">
                  <span className="agc-lbl">{t("pk.files")}</span>
                  <p className="agc-hint">{t("pk.filesHint")}</p>
                  {files === undefined ? (
                    <p className="agc-hint" role="status">{t("loading")}</p>
                  ) : files.length ? (
                    <div className="agc-files">
                      {files.map((f) => {
                        const on = picked.includes(f.fileId);
                        return (
                          <div className="agc-file" key={f.fileId}>
                            <CheckBox checked={on} disabled={!on && picked.length >= PACKAGE_MAX_FILES} onChange={(v) => setPicked((p) => (v ? [...p, f.fileId] : p.filter((x) => x !== f.fileId)))}>
                              {f.name || f.fileId}
                            </CheckBox>
                            <small>{formatBytes(f.size, locale)}</small>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="agc-hint">{t("pk.noFiles")}</p>
                  )}
                  {files && files.length < filesTotal ? (
                    <button type="button" className="btn btn--line btn--sm agc-more" onClick={() => void loadFor(order, files.length, -1)}>{t("more")}</button>
                  ) : null}
                  <p className="agc-hint" aria-live="polite">
                    {t("pk.picked", { n: picked.length, max: PACKAGE_MAX_FILES, size: formatBytes(bytes, locale), maxSize: formatBytes(PACKAGE_MAX_BYTES, locale) })}
                  </p>
                  {selProblem && selProblem !== "empty" ? <p className="agc-alert" role="alert">{t(`pk.problem.${selProblem}`)}</p> : null}
                </div>
                <div className="agc-field">
                  <label className="agc-lbl" htmlFor="agc-pk-title">{t("pk.name")}</label>
                  <input id="agc-pk-title" className="agc-in" maxLength={200} value={title} placeholder={t("pk.namePh")} onChange={(e) => setTitle(e.target.value)} />
                </div>
                <div className="agc-acts">
                  <button className="btn btn--pri" type="submit" disabled={busy || !!selProblem || !title.trim()}>{t("pk.create")}</button>
                  <p className="agc-hint">{t("pk.createHint")}</p>
                </div>
              </form>

              <div className="agc-field">
                <span className="agc-lbl">{t("pk.list")}</span>
                {packages === undefined ? (
                  <p className="agc-hint" role="status">{t("loading")}</p>
                ) : packages.length ? (
                  <ul className="agc-list">
                    {packages.map((p) => (
                      <PackageRow
                        key={p.id}
                        pkg={p}
                        open={open === p.id}
                        onToggle={() => setOpen((o) => (o === p.id ? "" : p.id))}
                        onChange={patch}
                        statusPill={statusPill}
                      />
                    ))}
                  </ul>
                ) : (
                  <p className="agc-hint">{t("pk.empty")}</p>
                )}
                {packages && packages.length < pkgTotal ? (
                  <button type="button" className="btn btn--line btn--sm agc-more" onClick={() => void loadFor(order, -1, packages.length)}>{t("more")}</button>
                ) : null}
              </div>
            </>
          ) : null}
        </>
      )}
    </section>
  );
}

function PackageRow({
  pkg,
  open,
  onToggle,
  onChange,
  statusPill,
}: {
  pkg: DocumentPackage;
  open: boolean;
  onToggle: () => void;
  onChange: (p: DocumentPackage) => void;
  statusPill: (s: string) => React.ReactNode;
}) {
  const { t, failure } = useAgentText();
  const locale = useLocale();
  const [detail, setDetail] = useState<DocumentPackage | null>(null);
  const [approval, setApproval] = useState<AgentApproval | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const cur = detail ?? pkg;
  const state = cur.state;

  const refresh = useCallback(async () => {
    try {
      const d = await getDocumentPackage(pkg.id);
      if (!alive.current) return;
      setDetail(d);
      onChange(d);
      if (d.state === "draft" && d.approvalId) {
        const a = await getAgentApproval(d.approvalId);
        if (alive.current) setApproval(a);
      } else setApproval(null);
    } catch (e) {
      if (alive.current) setErr(failure(e));
    }
  }, [pkg.id, onChange, failure]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read the package when its review opens
    if (open) void refresh();
  }, [open, refresh]);

  // `building` is transient: look again until it settles.
  useEffect(() => {
    if (state !== "building") return;
    const timer = setTimeout(() => void refresh(), 3000);
    return () => clearTimeout(timer);
  }, [state, refresh]);

  // The documents shown for approval come from the approval itself — the
  // same object whose payload_hash is sent back.
  const shownDocs = approval ? (Array.isArray(approval.payload.documents) ? approval.payload.documents.map(packageDocOf) : []) : cur.documents;
  const matches = approval ? approvalMatchesPackage(approval, cur) : false;
  const pendingApproval = approval?.status === "pending" && matches;

  async function confirm() {
    if (!approval || !pendingApproval || busy) return;
    setBusy(true);
    setErr("");
    try {
      const after = await decideAgentApproval(approval.id, "approve", approval.payloadHash);
      setApproval(after);
      if (after.status !== "executed" && after.resultError) setErr(t.has(`codes.${after.resultError}`) ? t(`codes.${after.resultError}`) : t("codes.package_other"));
      await refresh();
    } catch (e) {
      setErr(failure(e));
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function discard() {
    const ok = await confirmDialog({ tone: "danger", title: t("pk.discardTitle"), text: t("pk.discardText"), confirmLabel: t("pk.discard"), cancelLabel: t("back") });
    if (!ok) return;
    setBusy(true);
    setErr("");
    try {
      const d = await discardDocumentPackage(pkg.id);
      const next = { ...cur, ...d, id: pkg.id, state: d.state || "discarded", documents: d.documents.length ? d.documents : cur.documents };
      setDetail(next);
      setApproval(null);
      onChange(next);
    } catch (e) {
      setErr(failure(e));
    } finally {
      setBusy(false);
    }
  }

  async function download() {
    setBusy(true);
    setErr("");
    try {
      const { blob, name } = await downloadDocumentPackage(pkg.id);
      saveBlob(blob, name || `${(cur.title || "package").replace(/[^\p{L}\p{N}_-]+/gu, "_").slice(0, 60)}.zip`);
    } catch (e) {
      setErr(failure(e));
      void refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="agc-wf">
      <div className="agc-wf__h">
        <b>{cur.title || t("pk.untitled")}</b>
        {statusPill(state)}
      </div>
      <div className="agc-meta">
        <span>{t("pk.count", { n: cur.count || cur.documents.length })}</span>
        {cur.totalSize ? <span>{formatBytes(cur.totalSize, locale)}</span> : null}
        {cur.createdAt ? <span><IconClock aria-hidden="true" />{shortDateTime(cur.createdAt, locale)}</span> : null}
      </div>
      {err ? <p className="agc-alert" role="alert">{err}</p> : null}
      {open ? (
        <div className="agc-manifest" aria-label={t("pk.manifest")}>
          <span className="agc-lbl">{t("pk.manifest")}</span>
          {shownDocs.map((d) => (
            <div className="agc-doc" key={d.fileId || d.archiveName}>
              <b>{d.name || d.archiveName}</b>
              <small>{[d.archiveName && d.archiveName !== d.name ? t("pk.archiveName", { name: d.archiveName }) : "", d.size ? formatBytes(d.size, locale) : ""].filter(Boolean).join(" · ")}</small>
              {d.sha256 ? <small className="agc-hash">SHA-256: {d.sha256}</small> : null}
            </div>
          ))}
          {cur.manifestHash ? <small className="agc-hash">{t("pk.manifestHash")}: {cur.manifestHash}</small> : null}
          {approval && !matches ? <p className="agc-alert" role="alert">{t("codes.package_manifest_changed")}</p> : null}
          {pendingApproval && approval?.expiresAt ? <p className="agc-hint">{t("pk.approvalUntil", { date: shortDateTime(approval.expiresAt, locale) })}</p> : null}
          {state === "draft" && approval && approval.status !== "pending" ? <p className="agc-hint">{t("pk.approvalState", { state: t.has(`status.${approval.status}`) ? t(`status.${approval.status}`) : approval.status })}</p> : null}
          <p className="agc-note">{t("pk.legal")}</p>
        </div>
      ) : null}
      <div className="agc-acts">
        <button type="button" className="btn btn--line btn--sm" aria-expanded={open} onClick={onToggle}><IconEye />{open ? t("pk.hide") : t("pk.review")}</button>
        {open && state === "draft" ? (
          <button type="button" className="btn btn--pri btn--sm" disabled={busy || !pendingApproval} onClick={() => void confirm()}><IconCheck />{t("pk.confirm")}</button>
        ) : null}
        {state === "confirmed" ? (
          <button type="button" className="btn btn--pri btn--sm" disabled={busy} onClick={() => void download()}><IconDownload />{t("pk.download")}</button>
        ) : null}
        {state === "draft" || state === "building" ? (
          <button type="button" className="btn btn--line btn--sm" disabled={busy} onClick={() => void discard()}><IconClose />{t("pk.discard")}</button>
        ) : null}
      </div>
    </li>
  );
}
