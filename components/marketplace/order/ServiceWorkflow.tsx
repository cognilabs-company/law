"use client";

import "./serviceWorkflow.css";
import { useCallback, useEffect, useId, useRef, useState, type ReactElement } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useAuth } from "@/lib/auth";
import { shortDateTime } from "@/lib/date";
import { saveBlob } from "@/lib/download";
import { errDetail, isAborted, logApiError } from "@/lib/http";
import type { MarketOrder } from "@/lib/services/marketplace";
import {
  AGREEMENT_DOCX_MAX,
  AGREEMENT_RELOAD,
  CAPS_OFF,
  DOCX_TYPE,
  acceptanceAccepted,
  acceptanceDisputed,
  acceptancePending,
  agreementDraftErrors,
  agreementErrorCode,
  createAgreement,
  deviceLabel,
  fetchAgreementFile,
  isVisibleSignature,
  listAgreements,
  loadAgreementEvidence,
  loadAgreementTemplates,
  loadFlowCaps,
  loadSigningContext,
  signAgreement,
  signedFileUrl,
  templateDownloadUrl,
  uploadAgreementDocument,
  withinLimits,
  type Agreement,
  type AgreementDraft,
  type AgreementEvidence,
  type AgreementTemplates,
  type FlowCaps,
  type SigningContext,
  type Stroke,
} from "@/lib/services/serviceWorkflow";
import CheckBox from "@/components/CheckBox";
import Select from "@/components/Select";
import { SxButton } from "@/components/admin/studio/sx/Button";
import { SxNote } from "@/components/admin/studio/sx/layout/Note";
import SignaturePad from "./SignaturePad";
import type { OrderView } from "./types";

export function useFlowCaps(): FlowCaps {
  const [caps, setCaps] = useState<FlowCaps>(CAPS_OFF);
  useEffect(() => {
    let alive = true;
    void loadFlowCaps().then((c) => alive && setCaps(c));
    return () => {
      alive = false;
    };
  }, []);
  return caps;
}

function useNow(active: boolean): number {
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!active) return;
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [active]);
  return now;
}

// ── Result acceptance (§1) ──────────────────────────────────────────────

// Where the delivered result stands: the client's 120-minute decision with
// a server-based countdown, never "approved" locally at zero (the order is
// re-read until the backend's deadline job runs), and never a transfer.
export function AcceptanceStatus({ o, view, onRefresh }: { o: MarketOrder; view: OrderView; onRefresh: () => void }): ReactElement | null {
  const t = useTranslations("swf.acceptance");
  const locale = useLocale();
  const a = o.acceptance ?? null;
  const pending = acceptancePending(a);
  const now = useNow(pending);
  const left = a && now ? a.expiresAt - now : NaN;
  const over = pending && Number.isFinite(left) && left <= 0;
  const refresh = useRef(onRefresh);
  useEffect(() => {
    refresh.current = onRefresh;
  }, [onRefresh]);
  useEffect(() => {
    if (!over) return;
    refresh.current();
    const id = setInterval(() => refresh.current(), 15_000);
    return () => clearInterval(id);
  }, [over]);
  if (!a) return null;
  const ex = o.ratingExclusion;
  const deadline = a.deadlineAt ? shortDateTime(a.deadlineAt, locale) : "";
  const mm = Number.isFinite(left) && left > 0 ? Math.floor(left / 60_000) : 0;
  const time = `${Math.floor(mm / 60)}:${String(mm % 60).padStart(2, "0")}`;
  let tone: "info" | "warn" | "success" = "info";
  let title = t("pendingTitle");
  let text = view === "client" ? t("pendingClient", { deadline }) : t("pendingSeller", { deadline });
  if (over) {
    title = t("processingTitle");
    text = t("processing");
  } else if (acceptanceAccepted(a)) {
    tone = "success";
    title = t("acceptedTitle");
    text = t("accepted");
  } else if (acceptanceDisputed(a) || (o.complaint.status && !o.complaint.resolution)) {
    tone = "warn";
    title = t("disputedTitle");
    text = t("disputed");
  } else if (!pending) return null;
  return (
    <section className="mod-sec swf" data-ai-id={`marketplace.orders.acceptance.${o.id}`} data-ai-type="section" aria-label={title}>
      <SxNote tone={tone} title={title} role="status">
        <span>{text}</span>
        {pending && !over && Number.isFinite(left) ? (
          <b className="swf__left" aria-live="off">
            {t("left", { time })}
          </b>
        ) : null}
        {!acceptanceAccepted(a) ? <span className="swf__held">{t("notTransferred")}</span> : null}
      </SxNote>
      {ex?.excluded ? (
        <p className="swf__excl" role="note">
          <b>{t("excludedTitle")}</b> {t("excluded")}
          {ex.at ? ` · ${shortDateTime(ex.at, locale)}` : ""}
        </p>
      ) : null}
    </section>
  );
}

// ── Private agreement (§3) ──────────────────────────────────────────────

type Load = "loading" | "ready" | "error";

export function AgreementPanel({ o, view, aiBase }: { o: MarketOrder; view: OrderView; aiBase: string }): ReactElement | null {
  const t = useTranslations("swf.agreement");
  const caps = useFlowCaps();
  const me = useAuth().session?.id ?? "";
  const shown = !!o.agreement || caps.agreements;
  const [rows, setRows] = useState<Agreement[]>([]);
  const [load, setLoad] = useState<Load>("loading");
  const [seq, setSeq] = useState(0);
  const reload = useCallback(() => setSeq((n) => n + 1), []);
  const stamp = `${o.status}|${o.agreement?.status ?? ""}|${o.agreement?.currentId ?? ""}`;

  useEffect(() => {
    if (!shown) return;
    const ctrl = new AbortController();
    listAgreements(o.id, ctrl.signal).then(
      (r) => {
        setRows(r);
        setLoad("ready");
      },
      (e: unknown) => {
        if (isAborted(e)) return;
        logApiError("agreements.list", e);
        setLoad("error");
      },
    );
    return () => ctrl.abort();
    // An order refresh (agreement.* events, polling) re-reads the versions.
  }, [shown, o.id, seq, stamp]);

  if (!shown) return null;
  const cur = rows.find((r) => r.current) ?? rows[0] ?? null;
  const bothSigned = !!cur && cur.signedUserIds.length >= 2;
  const iSigned = !!cur && cur.signedUserIds.includes(me);
  const seller = view === "seller";
  const required = o.agreement?.required ?? true;
  const lawyerId = seller ? me : o.lawyerUserId;
  const lawyerSigned = !!cur && cur.signedUserIds.includes(lawyerId);
  const clientSigned = !!cur && cur.signedUserIds.some((x) => x !== lawyerId);

  return (
    <section className="mod-sec swf swf-agr" data-ai-id={`${aiBase}.agreement`} data-ai-type="section" aria-labelledby="swf-agr-t">
      <header className="swf__head">
        <h2 id="swf-agr-t" className="swf__title">
          {t("title")}
        </h2>
        <span className="swf__chip" data-tone={bothSigned ? "ok" : cur ? "warn" : "info"}>
          {bothSigned ? t("state.signed") : cur ? t("state.waiting", { n: cur.signedUserIds.length }) : t("state.none")}
        </span>
      </header>
      <p className="swf__lead">{seller ? t("leadSeller") : t("leadClient")}</p>
      {required && !bothSigned ? <SxNote tone="info">{seller ? t("beforeStart") : t("beforeStartClient")}</SxNote> : null}
      {load === "loading" ? <p className="swf__muted">{t("loading")}</p> : null}
      {load === "error" ? (
        <SxNote tone="error" action={<SxButton size="sm" onClick={reload}>{t("retry")}</SxButton>}>
          {t("loadFailed")}
        </SxNote>
      ) : null}
      {load === "ready" && cur ? (
        <div className="swf-agr__cur">
          <p className="swf-agr__subj">
            <b>{t("version", { n: cur.version })}</b>
            {cur.subject ? <span>{cur.subject}</span> : null}
          </p>
          <ul className="swf-agr__sigs">
            <li data-on={lawyerSigned ? "" : undefined}>{t("party.lawyer")}</li>
            <li data-on={clientSigned ? "" : undefined}>{t("party.client")}</li>
          </ul>
          {bothSigned ? <AgreementFiles id={cur.id} aiBase={aiBase} /> : iSigned ? <p className="swf__muted">{t("waitOther")}</p> : <SignBox key={cur.id} id={cur.id} aiBase={aiBase} onSigned={reload} onStale={reload} />}
          {seller && !cur.signedUserIds.length ? <DocUpload id={cur.id} aiBase={aiBase} onDone={reload} /> : null}
          <p className="swf__fine">{t("notTransfer")}</p>
        </div>
      ) : null}
      {load === "ready" && seller && !cur ? <CreateAgreement o={o} aiBase={aiBase} onCreated={reload} /> : null}
      {load === "ready" && !cur && !seller ? <p className="swf__muted">{t("waitLawyer")}</p> : null}
    </section>
  );
}

async function openProtected(url: string, fallbackName: string): Promise<void> {
  const { blob, name } = await fetchAgreementFile(url);
  saveBlob(blob, name || fallbackName);
}

function AgreementFiles({ id, aiBase }: { id: string; aiBase: string }): ReactElement {
  const t = useTranslations("swf.agreement");
  const locale = useLocale();
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [ev, setEv] = useState<AgreementEvidence | null>(null);
  const run = async (what: string, fn: () => Promise<void>) => {
    setBusy(what);
    setErr("");
    try {
      await fn();
    } catch (e) {
      logApiError(`agreements.${what}`, e);
      setErr(errDetail(e) || t("fileFailed"));
    } finally {
      setBusy("");
    }
  };
  return (
    <div className="swf-agr__files">
      <div className="swf__acts">
        <SxButton size="sm" variant="primary" busy={busy === "signed"} onClick={() => void run("signed", () => openProtected(signedFileUrl(id), "agreement-signed.docx"))} aiId={`${aiBase}.agreement.signed`}>
          {t("downloadSigned")}
        </SxButton>
        <SxButton size="sm" busy={busy === "evidence"} onClick={() => void run("evidence", async () => setEv(await loadAgreementEvidence(id)))} aiId={`${aiBase}.agreement.evidence`}>
          {t("evidence")}
        </SxButton>
      </div>
      {err ? <SxNote tone="error">{err}</SxNote> : null}
      {ev ? (
        <ul className="swf-ev" aria-label={t("evidence")}>
          {ev.signatures.map((s, i) => (
            <li key={i}>
              <b>{s.signer || t("party.unknown")}</b>
              <span>{[s.signedAt ? shortDateTime(s.signedAt, locale) : "", s.platform, s.device ? t("deviceSaid", { device: s.device }) : "", s.ip].filter(Boolean).join(" · ")}</span>
            </li>
          ))}
          <li className="swf__fine">{t("deviceNote")}</li>
        </ul>
      ) : null}
    </div>
  );
}

function SignBox({ id, aiBase, onSigned, onStale }: { id: string; aiBase: string; onSigned: () => void; onStale: () => void }): ReactElement {
  const t = useTranslations("swf.agreement");
  const ts = useTranslations("swf.sign");
  const labelId = useId();
  const [ctx, setCtx] = useState<SigningContext | null>(null);
  const [ctxErr, setCtxErr] = useState(false);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [consent, setConsent] = useState(false);
  const [viewed, setViewed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [seq, setSeq] = useState(0);

  useEffect(() => {
    const ctrl = new AbortController();
    loadSigningContext(id, ctrl.signal).then(
      (c) => {
        setCtx(c);
        setCtxErr(false);
      },
      (e: unknown) => {
        if (isAborted(e)) return;
        logApiError("agreements.context", e);
        setCtxErr(true);
      },
    );
    return () => ctrl.abort();
  }, [id, seq]);

  // The document changed: a fresh preview, a fresh consent, a new drawing.
  const restart = () => {
    setStrokes([]);
    setConsent(false);
    setViewed(false);
    setCtx(null);
    setSeq((n) => n + 1);
  };

  const preview = async () => {
    if (!ctx?.sourceUrl) return;
    setErr("");
    try {
      await openProtected(ctx.sourceUrl, "agreement.docx");
      setViewed(true);
    } catch (e) {
      logApiError("agreements.source", e);
      setErr(t("fileFailed"));
    }
  };

  const ok = !!ctx && /^[0-9a-f]{64}$/.test(ctx.contentHash) && consent && isVisibleSignature(strokes) && withinLimits(strokes);
  const submit = async () => {
    if (!ctx || !ok || busy) return;
    setBusy(true);
    setErr("");
    try {
      await signAgreement(id, { contentHash: ctx.contentHash, strokes, deviceLabel: deviceLabel(navigator.userAgent) });
      onSigned();
    } catch (e) {
      const code = agreementErrorCode(e);
      if (code === "agreement_content_changed") {
        setErr(t("err.changed"));
        restart();
      } else if ((AGREEMENT_RELOAD as readonly string[]).includes(code)) {
        setErr(t(`err.${code === "agreement_already_signed" ? "already" : "notCurrent"}`));
        onStale();
      } else {
        logApiError("agreements.sign", e);
        setErr(errDetail(e) || t("err.failed"));
      }
    } finally {
      setBusy(false);
    }
  };

  if (ctxErr) return <SxNote tone="error" action={<SxButton size="sm" onClick={() => setSeq((n) => n + 1)}>{t("retry")}</SxButton>}>{t("loadFailed")}</SxNote>;
  if (!ctx) return <p className="swf__muted">{t("loading")}</p>;
  return (
    <div className="swf-sign">
      <div className="swf__acts">
        <SxButton size="sm" onClick={() => void preview()} disabled={!ctx.sourceUrl} aiId={`${aiBase}.agreement.preview`}>
          {t("preview")}
        </SxButton>
        {viewed ? <span className="swf__muted">{t("viewed")}</span> : null}
      </div>
      <p id={labelId} className="swf-sign__l">
        {ts("label")}
      </p>
      <SignaturePad value={strokes} onChange={setStrokes} disabled={busy} labelId={labelId} />
      <CheckBox checked={consent} onChange={setConsent} disabled={busy}>
        {ctx.consentText || ts("consent")}
      </CheckBox>
      <p className="swf__fine">{ts("notEimzo")}</p>
      {err ? <SxNote tone="error">{err}</SxNote> : null}
      <SxButton variant="primary" busy={busy} disabled={!ok} onClick={() => void submit()} aiId={`${aiBase}.agreement.sign`}>
        {busy ? ts("signing") : ts("submit")}
      </SxButton>
    </div>
  );
}

function DocUpload({ id, aiBase, onDone }: { id: string; aiBase: string; onDone: () => void }): ReactElement {
  const t = useTranslations("swf.agreement");
  const box = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const pick = async (f: File | undefined) => {
    if (!f) return;
    if (!/\.docx$/i.test(f.name) || (f.type && f.type !== DOCX_TYPE) || f.size > AGREEMENT_DOCX_MAX) {
      setMsg({ ok: false, text: t("docxOnly") });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      await uploadAgreementDocument(id, f);
      setMsg({ ok: true, text: t("uploaded") });
      onDone();
    } catch (e) {
      logApiError("agreements.upload", e);
      setMsg({ ok: false, text: errDetail(e) || t("uploadFailed") });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="swf-up">
      <SxButton size="sm" busy={busy} onClick={() => box.current?.click()} aiId={`${aiBase}.agreement.upload`}>
        {t("upload")}
      </SxButton>
      <span className="swf__fine">{t("uploadHint")}</span>
      <input
        ref={box}
        type="file"
        hidden
        accept=".docx"
        onChange={(e) => {
          const f = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          void pick(f);
        }}
      />
      {msg ? <SxNote tone={msg.ok ? "success" : "error"}>{msg.text}</SxNote> : null}
    </div>
  );
}

const newRequestId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `req-${Date.now()}-${Math.random().toString(36).slice(2)}`);

function CreateAgreement({ o, aiBase, onCreated }: { o: MarketOrder; aiBase: string; onCreated: () => void }): ReactElement {
  const t = useTranslations("swf.agreement");
  const travel = !!o.travel;
  const [tpl, setTpl] = useState<AgreementTemplates | null>(null);
  const [tplErr, setTplErr] = useState(false);
  const [open, setOpen] = useState(false);
  // One request id per draft: a resend returns the same agreement.
  const [d, setD] = useState<AgreementDraft>(() => ({ templateId: "", organizationId: "", subject: "", scope: "", terms: "", workDeadline: "", travelTerms: "", requestId: newRequestId() }));
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    const ctrl = new AbortController();
    loadAgreementTemplates(o.id, ctrl.signal).then(
      (r) => {
        setTpl(r);
        setD((x) => ({
          ...x,
          templateId: x.templateId || r.items[0]?.id || "",
          organizationId: x.organizationId || r.organizations[0]?.id || "",
          subject: x.subject || String(r.prefill.subject ?? ""),
          scope: x.scope || String(r.prefill.scope ?? ""),
          workDeadline: x.workDeadline || String(r.prefill.work_deadline ?? ""),
        }));
      },
      (e: unknown) => {
        if (isAborted(e)) return;
        logApiError("agreements.templates", e);
        setTplErr(true);
      },
    );
    return () => ctrl.abort();
  }, [o.id]);

  const errs = agreementDraftErrors(d, travel);
  const set = (k: keyof AgreementDraft) => (v: string) => setD((x) => ({ ...x, [k]: v }));
  const submit = async () => {
    setTried(true);
    if (errs.length || busy) return;
    setBusy(true);
    setErr("");
    try {
      await createAgreement(o.id, d);
      onCreated();
    } catch (e) {
      logApiError("agreements.create", e);
      setErr(errDetail(e) || t("createFailed"));
    } finally {
      setBusy(false);
    }
  };
  const download = async () => {
    if (!d.templateId) return;
    try {
      const url = tpl?.items.find((x) => x.id === d.templateId)?.downloadUrl || templateDownloadUrl(d.templateId);
      await openProtected(url, `${d.templateId}.docx`);
    } catch (e) {
      logApiError("agreements.template", e);
      setErr(t("fileFailed"));
    }
  };

  if (tplErr) return <SxNote tone="error">{t("templatesFailed")}</SxNote>;
  if (!tpl) return <p className="swf__muted">{t("loading")}</p>;
  const field = (k: "subject" | "scope" | "terms" | "workDeadline" | "travelTerms", rows = 0) => {
    const bad = tried && errs.includes(k);
    const id = `swf-f-${k}`;
    return (
      <div className="sx-field swf-f">
        <label className="sx-field__label" htmlFor={id}>
          {t(`f.${k}`)}
        </label>
        {rows ? (
          <textarea id={id} className="sx-input" rows={rows} value={d[k]} onChange={(e) => set(k)(e.target.value)} aria-invalid={bad || undefined} disabled={busy} />
        ) : (
          <input id={id} className="sx-input" value={d[k]} onChange={(e) => set(k)(e.target.value)} aria-invalid={bad || undefined} disabled={busy} />
        )}
        {bad ? <p className="sx-field__err">{t(`fErr.${k}`)}</p> : null}
      </div>
    );
  };
  return (
    <div className="swf-new">
      {!tpl.organizations.length ? <SxNote tone="warn">{t("noOrg")}</SxNote> : null}
      <div className="sx-field swf-f">
        <span className="sx-field__label" id="swf-tpl">
          {t("f.template")}
        </span>
        <Select value={d.templateId} labelId="swf-tpl" onChange={set("templateId")} disabled={busy} options={tpl.items.map((x) => ({ value: x.id, label: x.title }))} />
        <p className="sx-field__help">{t("templateNote")}</p>
      </div>
      <div className="swf__acts">
        <SxButton size="sm" variant={open ? "secondary" : "primary"} onClick={() => setOpen(true)} aiId={`${aiBase}.agreement.fill`}>
          {t("fillInApp")}
        </SxButton>
        <SxButton size="sm" onClick={() => void download()} aiId={`${aiBase}.agreement.download-template`}>
          {t("downloadDocx")}
        </SxButton>
      </div>
      <p className="swf__fine">{t("anchors")}</p>
      {open ? (
        <div className="swf-new__form">
          {tpl.organizations.length > 1 ? (
            <div className="sx-field swf-f">
              <span className="sx-field__label" id="swf-org">
                {t("f.organization")}
              </span>
              <Select value={d.organizationId} labelId="swf-org" onChange={set("organizationId")} disabled={busy} options={tpl.organizations.map((x) => ({ value: x.id, label: x.name || x.id }))} />
            </div>
          ) : null}
          {field("subject")}
          {field("scope", 3)}
          {field("terms", 5)}
          {field("workDeadline")}
          {travel ? field("travelTerms", 3) : null}
          {err ? <SxNote tone="error">{err}</SxNote> : null}
          <SxButton variant="primary" busy={busy} disabled={!tpl.organizations.length} onClick={() => void submit()} aiId={`${aiBase}.agreement.create`}>
            {t("create")}
          </SxButton>
        </div>
      ) : err ? (
        <SxNote tone="error">{err}</SxNote>
      ) : null}
    </div>
  );
}
