"use client";

import "./serviceWorkflow.css";
import { useCallback, useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Building2Icon, FilePlus2Icon, FileUpIcon, PenLineIcon, SignatureIcon, UploadIcon } from "lucide-react";
import { agreementDraftKey, dropAgreementDraft, readAgreementDraft, saveAgreementDraft } from "@/lib/agreementDraft";
import { useAuth } from "@/lib/auth";
import { shortDateTime } from "@/lib/date";
import { saveBlob } from "@/lib/download";
import { isAborted, logApiError } from "@/lib/http";
import { marketPhaseOf, type MarketOrder } from "@/lib/services/marketplace";
import {
  AGREEMENT_DOCX_MAX,
  AGREEMENT_MIN,
  AGREEMENT_RELOAD,
  DOCX_TYPE,
  acceptanceAccepted,
  acceptanceDisputed,
  acceptanceOver,
  acceptancePending,
  agreementDraftErrors,
  agreementErrorCode,
  agreementRefusal,
  createAgreement,
  deviceLabel,
  fetchAgreementFile,
  isIsoDate,
  localDayIso,
  isVisibleSignature,
  listAgreements,
  loadAgreementEvidence,
  loadAgreementTemplates,
  loadSigningContext,
  signAgreement,
  signedFileUrl,
  templateDownloadUrl,
  uploadAgreementDocument,
  userErrorText,
  withinLimits,
  type Agreement,
  type AgreementDraft,
  type AgreementEvidence,
  type AgreementTemplates,
  type SigningContext,
  type Stroke,
} from "@/lib/services/serviceWorkflow";
import CheckBox from "@/components/CheckBox";
import DatePicker from "@/components/DatePicker";
import Select from "@/components/Select";
import { SxButton, SxLinkButton } from "@/components/admin/studio/sx/Button";
import { SxNote } from "@/components/admin/studio/sx/layout/Note";
import { SxPanel } from "@/components/admin/studio/sx/layout/Panel";
import { useLeftLabel } from "../OrderExtras";
import SignaturePad from "./SignaturePad";
import { useFlowCaps } from "./useFlowCaps";
import { CheckIcon, CircleAlertIcon, DownloadIcon, FileTextIcon, HourglassIcon, RefreshCwIcon, ShieldCheckIcon, artStyle, glyph, type OrderArt } from "./icons";
import { SECTION_ID, type OrderView } from "./types";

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

type Tone = "ok" | "warn" | "info" | "muted";

// The dashboard's status pill: a tinted chip with a small icon.
function Pill({ tone, icon, children }: { tone: Tone; icon?: ReactNode; children: ReactNode }): ReactElement {
  return (
    <span className="swf-pill" data-tone={tone}>
      {icon}
      <span>{children}</span>
    </span>
  );
}

// The panel's mark: the dashboard's line drawing on the client's page, a
// quiet icon tile on the seller's.
function Mark({ view, art, icon }: { view: OrderView; art: OrderArt; icon: typeof FileTextIcon }): ReactElement {
  return view === "client" ? <span className="odx-feat odx-art" style={artStyle(art)} aria-hidden="true" /> : <span className="swf-ico" aria-hidden="true">{glyph(icon, { size: 22 })}</span>;
}

// ── Result acceptance (§1) ──────────────────────────────────────────────

// Where the delivered result stands: the client's decision window with a
// server-based countdown, never "approved" locally at zero (the order is
// re-read until the backend's deadline job runs), and never a transfer.
export function AcceptanceStatus({ o, view, onRefresh }: { o: MarketOrder; view: OrderView; onRefresh: () => void }): ReactElement | null {
  const t = useTranslations("swf.acceptance");
  const locale = useLocale();
  const left = useLeftLabel();
  const a = o.acceptance ?? null;
  const pending = acceptancePending(a);
  const now = useNow(pending);
  const ms = a && now ? a.expiresAt - now : NaN;
  const over = acceptanceOver(a, now);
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
  const client = view === "client";
  const accepted = acceptanceAccepted(a);
  const disputed = !accepted && (acceptanceDisputed(a) || (!!o.complaint.status && !o.complaint.resolution));
  const state = over ? "over" : accepted ? "accepted" : disputed ? "disputed" : pending ? "pending" : "";
  if (!state) return null;
  const ex = o.ratingExclusion;
  const deadline = a.deadlineAt ? shortDateTime(a.deadlineAt, locale) : "";
  const title = state === "pending" ? (client ? t("pendingTitle") : t("pendingTitleSeller")) : t(`${state}Title`);
  const lead =
    state === "pending"
      ? deadline
        ? client
          ? t("pendingClient", { deadline })
          : t("pendingSeller", { deadline })
        : client
          ? t("pendingClientNoDate")
          : t("pendingSellerNoDate")
      : state === "accepted"
        ? client
          ? t("accepted")
          : t("acceptedSeller")
        : t(state === "over" ? "processing" : "disputed");
  const pill =
    state === "pending" ? (
      <Pill tone="warn" icon={glyph(HourglassIcon, { size: 14 })}>
        <span className="sr-only">{t("timeLeft")} </span>
        {left(ms, true)}
      </Pill>
    ) : state === "accepted" ? (
      <Pill tone="ok" icon={glyph(CheckIcon, { size: 14 })}>
        {t("pill.accepted")}
      </Pill>
    ) : (
      <Pill tone={state === "over" ? "info" : "warn"} icon={glyph(HourglassIcon, { size: 14 })}>
        {t(`pill.${state}`)}
      </Pill>
    );
  return (
    <SxPanel className="swf-acc" title={title} lead={lead} actions={pill} aiId={`marketplace.orders.acceptance.${o.id}`}>
      <Mark view={view} art="Xavfsiz_tolov" icon={ShieldCheckIcon} />
      {accepted && !ex?.excluded ? null : (
        <div className="swf-acc__body">
          {accepted ? null : (
            <p className="swf-line">
              {glyph(ShieldCheckIcon, { size: 18 })}
              <span>{client ? t("heldClient") : t("heldSeller")}</span>
            </p>
          )}
          {ex?.excluded ? (
            <SxNote tone="info" title={t("excludedTitle")} role="note">
              {t("excluded")}
              {ex.note ? <q className="swf-q">{ex.note}</q> : null}
              {ex.at ? <small className="swf-when">{shortDateTime(ex.at, locale)}</small> : null}
            </SxNote>
          ) : null}
        </div>
      )}
    </SxPanel>
  );
}

// ── Private agreement (§3) ──────────────────────────────────────────────

type Load = "loading" | "ready" | "error";

// The panel with the agreement versions; `onReady` tells the page whether
// both signatures are there (null while unknown), for the Start button;
// `onChanged` re-reads the order after a signature or a new version.
export function AgreementPanel({ o, view, aiBase, onReady, onChanged }: { o: MarketOrder; view: OrderView; aiBase: string; onReady?: (ready: boolean | null) => void; onChanged?: () => void }): ReactElement | null {
  const t = useTranslations("swf.agreement");
  const locale = useLocale();
  const caps = useFlowCaps();
  const me = useAuth().session?.id ?? "";
  const shown = !!o.agreement || caps.agreements;
  const [rows, setRows] = useState<Agreement[]>([]);
  const [load, setLoad] = useState<Load>("loading");
  const [seq, setSeq] = useState(0);
  // Counts the finished reads: the signing block then checks that its text
  // is still the current one.
  const [reads, setReads] = useState(0);
  const [replacing, setReplacing] = useState("");
  // A re-read keeps the card as it is; only a failed first one shows the blocks.
  const reload = useCallback(() => {
    setLoad((l) => (l === "error" ? "loading" : l));
    setSeq((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!shown) return;
    const ctrl = new AbortController();
    listAgreements(o.id, ctrl.signal).then(
      (r) => {
        setRows(r);
        setLoad("ready");
        setReads((n) => n + 1);
      },
      (e: unknown) => {
        if (isAborted(e)) return;
        logApiError("agreements.list", e);
        // A background re-read that fails never takes away a drawing or a
        // draft under way: what is shown stays.
        setLoad((l) => (l === "ready" ? l : "error"));
      },
    );
    return () => ctrl.abort();
    // `o` is a new object after every read of the order (an agreement.*
    // event, the refresh button, a reconnect): the versions are re-read with
    // it. The order's own status does not change on a first signature or a
    // replaced document, so it alone would miss both.
  }, [shown, o, seq]);

  const cur = rows.find((r) => r.current) ?? rows[0] ?? null;
  const bothSigned = !!cur && cur.signedUserIds.length >= 2;
  const ready = load === "ready" ? bothSigned : null;
  const said = useRef(onReady);
  useEffect(() => {
    said.current = onReady;
  }, [onReady]);
  useEffect(() => {
    said.current?.(shown ? ready : null);
  }, [shown, ready]);

  if (!shown) return null;
  const seller = view === "seller";
  const required = o.agreement?.required ?? true;
  // Two parties: this account and the other one (the order may come without
  // the seller's id, so it is never needed here).
  const iSigned = !!cur && cur.signedUserIds.includes(me);
  const otherSigned = !!cur && cur.signedUserIds.some((x) => x !== me);
  const lawyerSigned = seller ? iSigned : otherSigned;
  const clientSigned = seller ? otherSigned : iSigned;
  // The seller may replace the current version until the work starts (§3):
  // a signed text is never edited, a new version is signed again by both.
  const canReplace = seller && !!cur && marketPhaseOf(o) === "paid";
  const replaceOpen = canReplace && replacing === cur.id;

  // What had the focus is gone with the old block: the panel takes it, so a
  // keyboard or a screen reader goes on from here, not from the page's top.
  const refocus = () =>
    requestAnimationFrame(() => {
      const el = document.getElementById(SECTION_ID.agreement);
      el?.scrollIntoView?.({ block: "nearest" });
      el?.focus({ preventScroll: true });
    });
  // The backend took it: shown at once, so a second press has nothing to
  // press; the re-read then brings the backend's own state.
  const signedNow = () => {
    const id = cur?.id;
    setRows((all) => all.map((r) => (r.id === id && !r.signedUserIds.includes(me) ? { ...r, signedUserIds: [...r.signedUserIds, me] } : r)));
    reload();
    onChanged?.();
    refocus();
  };
  const createdNow = (a: Agreement | null) => {
    setReplacing("");
    if (a) setRows((all) => [a, ...all.filter((r) => r.id !== a.id).map((r) => ({ ...r, current: false }))]);
    // No version in the answer: the list has to say what was made.
    else setLoad("loading");
    reload();
    onChanged?.();
    refocus();
  };

  const pill =
    load !== "ready" ? null : bothSigned ? (
      <Pill tone="ok" icon={glyph(CheckIcon, { size: 14 })}>
        {t("state.signed")}
      </Pill>
    ) : cur ? (
      <Pill tone="warn" icon={glyph(PenLineIcon, { size: 14 })}>
        {t("state.waiting", { n: cur.signedUserIds.length })}
      </Pill>
    ) : (
      <Pill tone="muted" icon={glyph(HourglassIcon, { size: 14 })}>
        {seller ? t("state.noneSeller") : t("state.none")}
      </Pill>
    );

  return (
    <SxPanel id={SECTION_ID.agreement} className="swf-agr" title={t("title")} lead={seller ? t("leadSeller") : t("leadClient")} actions={pill} aiId={`${aiBase}.agreement`}>
      <Mark view={view} art="Huquqiy_hujjatlar" icon={FileTextIcon} />
      <div className="swf-agr__body">
        {required && load === "ready" && !bothSigned ? (
          <SxNote tone="info" icon={ShieldCheckIcon}>
            {seller ? t("beforeStart") : t("beforeStartClient")}
          </SxNote>
        ) : null}
        {load === "loading" ? (
          <div className="swf-sk" role="status" aria-label={t("loading")}>
            <span className="sx-sk swf-sk__doc" aria-hidden="true" />
            <span className="sx-sk swf-sk__line" aria-hidden="true" />
            <span className="sx-sk swf-sk__line swf-sk__line--short" aria-hidden="true" />
          </div>
        ) : null}
        {load === "error" ? (
          <SxNote
            tone="error"
            title={t("loadFailed")}
            action={
              <SxButton size="sm" icon={RefreshCwIcon} onClick={reload} aiId={`${aiBase}.agreement.retry`}>
                {t("retry")}
              </SxButton>
            }
          >
            {t("loadFailedText")}
          </SxNote>
        ) : null}
        {load === "ready" && cur ? (
          <>
            <div className="swf-doc">
              <div className="swf-doc__top">
                <span className="swf-doc__ico" aria-hidden="true">
                  {glyph(FileTextIcon, { size: 20 })}
                </span>
                <div className="swf-doc__t">
                  <small>{[t("version", { n: cur.version }), cur.createdAt ? shortDateTime(cur.createdAt, locale) : ""].filter(Boolean).join(" · ")}</small>
                  <b>{cur.subject || t("untitled")}</b>
                </div>
              </div>
              <ul className="swf-doc__sigs" aria-label={t("signers")}>
                <Signer on={lawyerSigned} name={seller ? "" : o.lawyerName} role={t("party.lawyer")} you={seller} />
                <Signer on={clientSigned} name={seller ? o.clientName : ""} role={t("party.client")} you={!seller} />
              </ul>
            </div>
            {replaceOpen ? null : seller && !cur.signedUserIds.length ? <DocUpload key={`up-${cur.id}`} id={cur.id} aiBase={aiBase} onDone={reload} /> : null}
            {replaceOpen ? (
              <section className="swf-re" aria-label={t("replace.title")}>
                <SxNote tone="warn" title={t("replace.title")}>
                  {t("replace.text")}
                </SxNote>
                <CreateAgreement o={o} aiBase={aiBase} replaces={cur} onCancel={() => (setReplacing(""), refocus())} onCreated={createdNow} />
              </section>
            ) : bothSigned ? (
              <AgreementFiles id={cur.id} aiBase={aiBase} />
            ) : iSigned ? (
              <SxNote tone="info" icon={HourglassIcon} title={t("waitOtherTitle")} role="status">
                {seller ? t("waitClient") : t("waitLawyerSign")}
              </SxNote>
            ) : (
              <SignBox key={cur.id} id={cur.id} reads={reads} aiBase={aiBase} onSigned={signedNow} onStale={reload} />
            )}
            {canReplace && !replaceOpen ? (
              <div className="swf-re__row">
                <p className="swf-muted">{t("replace.hint")}</p>
                <SxButton size="sm" icon={FilePlus2Icon} onClick={() => (setReplacing(cur.id), refocus())} aiId={`${aiBase}.agreement.replace`}>
                  {t("replace.open")}
                </SxButton>
              </div>
            ) : null}
            <p className="swf-fine">
              {glyph(ShieldCheckIcon, { size: 16 })}
              <span>{t("notTransfer")}</span>
            </p>
          </>
        ) : null}
        {load === "ready" && seller && !cur ? <CreateAgreement o={o} aiBase={aiBase} onCreated={createdNow} /> : null}
        {load === "ready" && !cur && !seller ? (
          <div className="swf-empty" role="status">
            <span className="swf-empty__ico" aria-hidden="true">
              {glyph(HourglassIcon, { size: 22 })}
            </span>
            <div>
              <b>{t("waitLawyerTitle")}</b>
              <p>{t("waitLawyer")}</p>
            </div>
          </div>
        ) : null}
      </div>
    </SxPanel>
  );
}

function Signer({ on, name, role, you }: { on: boolean; name: string; role: string; you: boolean }): ReactElement {
  const t = useTranslations("swf.agreement");
  return (
    <li className="swf-sig" data-on={on || undefined}>
      <span className="swf-sig__dot" aria-hidden="true">
        {glyph(on ? CheckIcon : PenLineIcon, { size: 14 })}
      </span>
      <span className="swf-sig__who">
        <b>{you ? t("party.you") : name || role}</b>
        <small>{role}</small>
      </span>
      <span className="swf-sig__st">{on ? t("sig.done") : t("sig.wait")}</span>
    </li>
  );
}

async function openProtected(url: string, fallbackName: string): Promise<void> {
  const { blob, name } = await fetchAgreementFile(url);
  saveBlob(blob, name || fallbackName);
}

function AgreementFiles({ id, aiBase }: { id: string; aiBase: string }): ReactElement {
  const t = useTranslations("swf.agreement");
  const locale = useLocale();
  const evId = useId();
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [ev, setEv] = useState<AgreementEvidence | null>(null);
  const [evOpen, setEvOpen] = useState(false);
  const run = async (what: string, fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(what);
    setErr("");
    try {
      await fn();
    } catch (e) {
      logApiError(`agreements.${what}`, e);
      setErr(userErrorText(e, t("fileFailed")));
    } finally {
      setBusy("");
    }
  };
  const toggleEvidence = () => {
    if (evOpen) return setEvOpen(false);
    if (ev) return setEvOpen(true);
    void run("evidence", async () => {
      setEv(await loadAgreementEvidence(id));
      setEvOpen(true);
    });
  };
  const platform = (p: string) => (["web", "ios", "android"].includes(p.toLowerCase()) ? t(`platform.${p.toLowerCase()}`) : p);
  return (
    <div className="swf-files">
      <SxNote tone="success" title={t("signedTitle")}>
        {t("signedText")}
      </SxNote>
      <div className="swf__acts">
        <SxButton size="sm" variant="primary" icon={DownloadIcon} busy={busy === "signed"} onClick={() => void run("signed", () => openProtected(signedFileUrl(id), "agreement-signed.docx"))} aiId={`${aiBase}.agreement.signed`}>
          {t("downloadSigned")}
        </SxButton>
        <SxButton size="sm" icon={ShieldCheckIcon} busy={busy === "evidence"} aria-expanded={evOpen} aria-controls={evOpen ? evId : undefined} onClick={toggleEvidence} aiId={`${aiBase}.agreement.evidence`}>
          {evOpen ? t("evidenceHide") : t("evidence")}
        </SxButton>
      </div>
      {err ? <SxNote tone="error">{err}</SxNote> : null}
      {evOpen && ev ? (
        <div id={evId} className="swf-ev">
          <ul aria-label={t("evidence")}>
            {ev.signatures.map((s, i) => (
              <li key={i}>
                <div className="swf-ev__who">
                  <b>{s.signer || t("party.unknown")}</b>
                  {s.role ? <span className="swf-pill" data-tone="muted">{s.role === "lawyer" || s.role === "seller" ? t("party.lawyer") : s.role === "client" ? t("party.client") : s.role}</span> : null}
                </div>
                <dl>
                  {s.signedAt ? (
                    <div>
                      <dt>{t("ev.time")}</dt>
                      <dd>{shortDateTime(s.signedAt, locale)}</dd>
                    </div>
                  ) : null}
                  {s.device || s.platform ? (
                    <div>
                      <dt>{t("ev.device")}</dt>
                      <dd>{[s.device, s.platform ? platform(s.platform) : ""].filter(Boolean).join(" · ")}</dd>
                    </div>
                  ) : null}
                  {s.ip ? (
                    <div>
                      <dt>{t("ev.ip")}</dt>
                      <dd className="swf-mono">{s.ip}</dd>
                    </div>
                  ) : null}
                </dl>
              </li>
            ))}
          </ul>
          <p className="swf-fine">{t("deviceNote")}</p>
        </div>
      ) : null}
    </div>
  );
}

function SignBox({ id, reads, aiBase, onSigned, onStale }: { id: string; reads: number; aiBase: string; onSigned: () => void; onStale: () => void }): ReactElement {
  const t = useTranslations("swf.agreement");
  const ts = useTranslations("swf.sign");
  const labelId = useId();
  const [ctx, setCtx] = useState<SigningContext | null>(null);
  const [ctxErr, setCtxErr] = useState(false);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [consent, setConsent] = useState(false);
  const [viewed, setViewed] = useState(false);
  const [opening, setOpening] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [seq, setSeq] = useState(0);
  // The text this block shows, and whether anything was done with it yet.
  const hash = useRef("");
  const begun = useRef(false);
  useEffect(() => {
    begun.current = viewed || consent || strokes.length > 0;
  }, [viewed, consent, strokes]);

  useEffect(() => {
    const ctrl = new AbortController();
    loadSigningContext(id, ctrl.signal).then(
      (c) => {
        // The text was replaced while this page was open (§3): what was
        // read, ticked and drawn belonged to the old one.
        if (hash.current && hash.current !== c.contentHash) {
          setStrokes([]);
          setConsent(false);
          setViewed(false);
          if (begun.current) setErr(t("err.changed"));
        }
        hash.current = c.contentHash;
        setCtx(c);
        setCtxErr(false);
      },
      (e: unknown) => {
        if (isAborted(e)) return;
        logApiError("agreements.context", e);
        // A quiet re-check that fails leaves the block as it is.
        if (!hash.current) setCtxErr(true);
      },
    );
    return () => ctrl.abort();
  }, [id, seq, reads, t]);

  // The document changed: a fresh preview, a fresh consent, a new drawing.
  const restart = () => {
    setStrokes([]);
    setConsent(false);
    setViewed(false);
    hash.current = "";
    setCtx(null);
    setCtxErr(false);
    setSeq((n) => n + 1);
  };

  const preview = async () => {
    if (!ctx?.sourceUrl || opening) return;
    setOpening(true);
    setErr("");
    try {
      await openProtected(ctx.sourceUrl, "agreement.docx");
      setViewed(true);
    } catch (e) {
      logApiError("agreements.source", e);
      setErr(userErrorText(e, t("fileFailed")));
    } finally {
      setOpening(false);
    }
  };

  // The text is read before consent (contract §3: a changed document asks
  // for a fresh preview); with no file to open, the drawing and consent.
  const mustRead = !!ctx?.sourceUrl;
  const drawn = isVisibleSignature(strokes);
  const fits = withinLimits(strokes);
  const ok = !!ctx && /^[0-9a-f]{64}$/.test(ctx.contentHash) && (viewed || !mustRead) && consent && drawn && fits;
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
        setErr(userErrorText(e, t("err.failed")));
      }
    } finally {
      setBusy(false);
    }
  };

  if (ctxErr)
    return (
      <SxNote
        tone="error"
        title={t("ctxFailed")}
        action={
          <SxButton size="sm" icon={RefreshCwIcon} onClick={() => (setCtxErr(false), setSeq((n) => n + 1))}>
            {t("retry")}
          </SxButton>
        }
      >
        {t("loadFailedText")}
      </SxNote>
    );
  if (!ctx)
    return (
      <div className="swf-sk" role="status" aria-label={t("loading")}>
        <span className="sx-sk swf-sk__pad" aria-hidden="true" />
      </div>
    );
  const step = (n: number) => (mustRead ? n : n - 1);
  return (
    <div className="swf-sign">
      {err ? <SxNote tone="error">{err}</SxNote> : null}
      <ol className="swf-steps">
        {mustRead ? (
          <li className="swf-step" data-done={viewed || undefined}>
            <span className="swf-step__n" aria-hidden="true">
              {viewed ? glyph(CheckIcon, { size: 14 }) : 1}
            </span>
            <div className="swf-step__b">
              <b className="swf-step__t">{ts("step.read")}</b>
              <p className="swf-step__p">{viewed ? ts("step.readDone") : ts("step.readText")}</p>
              <div className="swf__acts">
                <SxButton size="sm" variant={viewed ? "secondary" : "primary"} icon={DownloadIcon} busy={opening} onClick={() => void preview()} aiId={`${aiBase}.agreement.preview`}>
                  {viewed ? ts("openAgain") : ts("open")}
                </SxButton>
              </div>
            </div>
          </li>
        ) : null}
        <li className="swf-step" data-done={(drawn && fits) || undefined}>
          <span className="swf-step__n" aria-hidden="true">
            {drawn && fits ? glyph(CheckIcon, { size: 14 }) : step(2)}
          </span>
          <div className="swf-step__b">
            <b id={labelId} className="swf-step__t">
              {ts("step.draw")}
            </b>
            <SignaturePad value={strokes} onChange={setStrokes} disabled={busy} labelId={labelId} />
          </div>
        </li>
        <li className="swf-step" data-done={consent || undefined}>
          <span className="swf-step__n" aria-hidden="true">
            {consent ? glyph(CheckIcon, { size: 14 }) : step(3)}
          </span>
          <div className="swf-step__b">
            <b className="swf-step__t">{ts("step.agree")}</b>
            <CheckBox checked={consent} onChange={setConsent} disabled={busy}>
              {ctx.consentText || ts("consent")}
            </CheckBox>
          </div>
        </li>
      </ol>
      <div className="swf-sign__go">
        <SxButton variant="primary" icon={SignatureIcon} busy={busy} disabled={!ok} onClick={() => void submit()} aiId={`${aiBase}.agreement.sign`}>
          {busy ? ts("signing") : ts("submit")}
        </SxButton>
        <p className="swf-muted">{ok ? ts("notEimzo") : mustRead ? ts("todo") : ts("todoNoRead")}</p>
      </div>
    </div>
  );
}

function DocUpload({ id, aiBase, onDone }: { id: string; aiBase: string; onDone: () => void }): ReactElement {
  const t = useTranslations("swf.agreement");
  const box = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const pick = async (f: File | undefined) => {
    if (!f || busy) return;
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
      const why = agreementRefusal(e);
      setMsg({ ok: false, text: why ? t(`refused.${why}`) : userErrorText(e, t("uploadFailed")) });
      // Signed or replaced meanwhile: the panel shows where it stands now.
      if ((AGREEMENT_RELOAD as readonly string[]).includes(agreementErrorCode(e))) onDone();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="swf-up">
      <span className="swf-up__ico" aria-hidden="true">
        {glyph(FileUpIcon, { size: 20 })}
      </span>
      <div className="swf-up__t">
        <b>{t("uploadTitle")}</b>
        <p>{t("uploadText")}</p>
        <small>{t("uploadHint")}</small>
      </div>
      <SxButton size="sm" icon={UploadIcon} busy={busy} onClick={() => box.current?.click()} aiId={`${aiBase}.agreement.upload`}>
        {t("upload")}
      </SxButton>
      <input
        ref={box}
        type="file"
        hidden
        accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        onChange={(e) => {
          const f = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          void pick(f);
        }}
      />
      {msg ? (
        <SxNote tone={msg.ok ? "success" : "error"} className="swf-up__msg">
          {msg.text}
        </SxNote>
      ) : null}
    </div>
  );
}

// A signature anchor the Word file must keep, shown as it is typed there:
// the braces quiet, the name plain.
// A marker the Word file must carry exactly as written: a machine token in
// no human language (lang="zxx"), never translated.
function Anchor({ text }: { text: string }): ReactElement {
  const m = /^\{\{(.+)\}\}$/.exec(text);
  return (
    <code className="swf-code" lang="zxx" translate="no">
      {m ? (
        <>
          <span className="swf-code__b">{"{{"}</span>
          {m[1]}
          <span className="swf-code__b">{"}}"}</span>
        </>
      ) : (
        text
      )}
    </code>
  );
}

const newRequestId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `req-${Date.now()}-${Math.random().toString(36).slice(2)}`);

type Way = "app" | "docx";
type FieldKey = "subject" | "scope" | "terms" | "workDeadline" | "travelTerms";

// `replaces`: a new version of an existing agreement (`replaces_agreement_id`).
function CreateAgreement({ o, aiBase, onCreated, replaces, onCancel }: { o: MarketOrder; aiBase: string; onCreated: (a: Agreement | null) => void; replaces?: Agreement; onCancel?: () => void }): ReactElement {
  const t = useTranslations("swf.agreement");
  const uid = useId();
  // Only an advocate's cabinet has an organization section to set one up in.
  const session = useAuth().session;
  const advocate = session?.role === "advocate";
  // What was typed before a reload of this tab comes back.
  const draftKey = agreementDraftKey(session?.id ?? "", o.id, replaces?.id);
  const [saved] = useState(() => readAgreementDraft(draftKey));
  const travel = !!o.travel;
  const form = useRef<HTMLDivElement>(null);
  const [tpl, setTpl] = useState<AgreementTemplates | null>(null);
  const [tplErr, setTplErr] = useState(false);
  const [tplSeq, setTplSeq] = useState(0);
  const [way, setWay] = useState<Way | "">(saved?.way ?? "");
  // One request id per draft: a resend returns the same agreement.
  const [d, setD] = useState<AgreementDraft>(() => saved?.draft ?? ({ templateId: "", organizationId: "", subject: replaces?.subject ?? "", scope: "", terms: "", workDeadline: "", travelTerms: "", requestId: newRequestId(), replacesId: replaces?.id }));
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    const ctrl = new AbortController();
    loadAgreementTemplates(o.id, ctrl.signal).then(
      (r) => {
        setTpl(r);
        setTplErr(false);
        const due = String(r.prefill.work_deadline ?? "");
        setD((x) => ({
          ...x,
          // A restored choice may be gone from the lists by now.
          templateId: (r.items.find((i) => i.id === x.templateId) ?? r.items[0])?.id ?? "",
          organizationId: (r.organizations.find((i) => i.id === x.organizationId) ?? r.organizations[0])?.id ?? "",
          subject: x.subject || String(r.prefill.subject ?? ""),
          scope: x.scope || String(r.prefill.scope ?? ""),
          workDeadline: x.workDeadline || (isIsoDate(due) ? due : ""),
        }));
      },
      (e: unknown) => {
        if (isAborted(e)) return;
        logApiError("agreements.templates", e);
        setTplErr(true);
      },
    );
    return () => ctrl.abort();
  }, [o.id, tplSeq]);

  useEffect(() => {
    if (way) saveAgreementDraft(draftKey, { draft: d, way });
  }, [draftKey, d, way]);

  const errs = agreementDraftErrors(d, travel);
  const set = (k: keyof AgreementDraft) => (v: string) => setD((x) => ({ ...x, [k]: v }));
  const submit = async () => {
    if (busy) return;
    setTried(true);
    if (errs.length) {
      // The first field to fix gets the focus.
      requestAnimationFrame(() => form.current?.querySelector<HTMLElement>("[aria-invalid='true'], .swf-f--bad .mpick__btn")?.focus());
      return;
    }
    setBusy(true);
    setErr("");
    try {
      const made = await createAgreement(o.id, d);
      dropAgreementDraft(draftKey);
      onCreated(made);
    } catch (e) {
      logApiError("agreements.create", e);
      const why = agreementRefusal(e);
      setErr(why ? t(`refused.${why}`) : userErrorText(e, t("createFailed")));
    } finally {
      setBusy(false);
    }
  };
  const download = async () => {
    if (!d.templateId || downloading) return;
    setDownloading(true);
    setErr("");
    try {
      const url = tpl?.items.find((x) => x.id === d.templateId)?.downloadUrl || templateDownloadUrl(d.templateId);
      await openProtected(url, `${d.templateId}.docx`);
    } catch (e) {
      logApiError("agreements.template", e);
      setErr(userErrorText(e, t("fileFailed")));
    } finally {
      setDownloading(false);
    }
  };

  if (tplErr)
    return (
      <SxNote
        tone="error"
        title={t("templatesFailed")}
        action={
          <SxButton size="sm" icon={RefreshCwIcon} onClick={() => (setTplErr(false), setTplSeq((n) => n + 1))}>
            {t("retry")}
          </SxButton>
        }
      >
        {t("loadFailedText")}
      </SxNote>
    );
  if (!tpl)
    return (
      <div className="swf-sk" role="status" aria-label={t("loading")}>
        <span className="sx-sk swf-sk__line" aria-hidden="true" />
        <span className="sx-sk swf-sk__doc" aria-hidden="true" />
      </div>
    );
  if (!tpl.items.length)
    return (
      <SxNote
        tone="warn"
        title={t("noTemplates")}
        action={
          <SxButton size="sm" icon={RefreshCwIcon} onClick={() => (setTpl(null), setTplSeq((n) => n + 1))}>
            {t("retry")}
          </SxButton>
        }
      >
        {t("noTemplatesText")}
      </SxNote>
    );
  const noOrg = !tpl.organizations.length;
  const org = tpl.organizations.find((x) => x.id === d.organizationId) ?? null;
  const field = (k: FieldKey, rows = 0) => {
    const bad = tried && errs.includes(k);
    const id = `${uid}-${k}`;
    const helpId = `${id}-h`;
    const errId = `${id}-e`;
    const min = k === "workDeadline" ? 0 : AGREEMENT_MIN[k];
    return (
      <div className={`sx-field swf-f swf-f--${k}${bad ? " swf-f--bad" : ""}`}>
        {k === "workDeadline" ? (
          <span className="sx-field__label" id={`${id}-l`}>
            {t(`f.${k}`)}
            <i className="swf-req" aria-hidden="true">
              *
            </i>
          </span>
        ) : (
          <label className="sx-field__label" htmlFor={id} id={`${id}-l`}>
            {t(`f.${k}`)}
            <i className="swf-req" aria-hidden="true">
              *
            </i>
          </label>
        )}
        {k === "workDeadline" ? (
          <div className="swf-date">
            <DatePicker value={d.workDeadline} onChange={set("workDeadline")} placeholder={t("datePh")} ariaLabel={t("f.workDeadline")} min={localDayIso()} disabled={busy} />
          </div>
        ) : rows ? (
          <textarea id={id} className="sx-textarea" rows={rows} value={d[k]} onChange={(e) => set(k)(e.target.value)} aria-invalid={bad || undefined} aria-describedby={bad ? `${helpId} ${errId}` : helpId} disabled={busy} maxLength={k === "terms" ? 20000 : 4000} />
        ) : (
          <input id={id} className="sx-input" value={d[k]} onChange={(e) => set(k)(e.target.value)} aria-invalid={bad || undefined} aria-describedby={bad ? `${helpId} ${errId}` : helpId} disabled={busy} maxLength={500} />
        )}
        <p id={helpId} className="sx-field__help">
          {t(`fHelp.${k}`, { n: min })}
        </p>
        {bad ? (
          <p id={errId} className="sx-field__err" role="alert">
            {glyph(CircleAlertIcon, { size: 14 })}
            <span>{t(`fErr.${k}`, { n: min })}</span>
          </p>
        ) : null}
      </div>
    );
  };
  return (
    <div className="swf-new">
      {noOrg ? (
        <SxNote
          tone="warn"
          title={t("noOrgTitle")}
          action={
            advocate ? (
              <SxLinkButton href="/portal/advocate/organization" size="sm" icon={Building2Icon} aiId={`${aiBase}.agreement.organization`}>
                {t("toOrg")}
              </SxLinkButton>
            ) : undefined
          }
        >
          {t("noOrg")}
        </SxNote>
      ) : null}
      <div className="sx-field swf-f">
        <span className="sx-field__label" id={`${uid}-tpl`}>
          {t("f.template")}
        </span>
        <div className="swf-sel">
          <Select value={d.templateId} popClass="swf-opts" labelId={`${uid}-tpl`} onChange={set("templateId")} disabled={busy} options={tpl.items.map((x) => ({ value: x.id, label: x.title }))} />
        </div>
        <p className="sx-field__help">{t("templateNote")}</p>
      </div>
      <fieldset className="swf-way" disabled={busy}>
        <legend className="sx-field__label">{t("way.legend")}</legend>
        <div className="swf-way__opts">
          <button type="button" className="swf-way__o" aria-pressed={way === "app"} onClick={() => setWay("app")} data-ai-id={`${aiBase}.agreement.fill`}>
            <span className="swf-way__ico" aria-hidden="true">
              {glyph(PenLineIcon, { size: 18 })}
            </span>
            <b>{t("fillInApp")}</b>
            <small>{t("fillInAppText")}</small>
          </button>
          <button type="button" className="swf-way__o" aria-pressed={way === "docx"} onClick={() => setWay("docx")} data-ai-id={`${aiBase}.agreement.docx`}>
            <span className="swf-way__ico" aria-hidden="true">
              {glyph(FileTextIcon, { size: 18 })}
            </span>
            <b>{t("viaDocx")}</b>
            <small>{t("viaDocxText")}</small>
          </button>
        </div>
      </fieldset>
      {way === "docx" ? (
        <div className="swf-docx">
          <SxButton size="sm" icon={DownloadIcon} busy={downloading} onClick={() => void download()} aiId={`${aiBase}.agreement.download-template`}>
            {t("downloadDocx")}
          </SxButton>
          <p className="swf-anchors">
            {t.rich("anchors", {
              code: (c) => <Anchor text={Array.isArray(c) ? c.join("") : String(c)} />,
            })}
          </p>
        </div>
      ) : null}
      {way ? (
        <div className="swf-new__form" ref={form}>
          {tpl.organizations.length > 1 ? (
            <div className="sx-field swf-f">
              <span className="sx-field__label" id={`${uid}-org`}>
                {t("f.organization")}
              </span>
              <div className="swf-sel">
                <Select value={d.organizationId} popClass="swf-opts" labelId={`${uid}-org`} onChange={set("organizationId")} disabled={busy} options={tpl.organizations.map((x) => ({ value: x.id, label: x.name || x.id }))} />
              </div>
            </div>
          ) : org ? (
            <p className="swf-org">
              <small>{t("f.organization")}</small>
              <b>{org.name || org.id}</b>
            </p>
          ) : null}
          {field("subject", 2)}
          {field("scope", 3)}
          {field("terms", 6)}
          {field("workDeadline")}
          {travel ? field("travelTerms", 3) : null}
          {way === "docx" ? <p className="swf-muted">{t("docxAfter")}</p> : null}
          {err ? <SxNote tone="error">{err}</SxNote> : null}
          {tried && errs.length ? (
            <p className="swf-err" role="status">
              {t("fixFields")}
            </p>
          ) : null}
          <div className="swf__acts">
            <SxButton variant="primary" icon={CheckIcon} busy={busy} disabled={noOrg} onClick={() => void submit()} aiId={`${aiBase}.agreement.create`}>
              {replaces ? t("replace.create") : t("create")}
            </SxButton>
          </div>
        </div>
      ) : err ? (
        <SxNote tone="error">{err}</SxNote>
      ) : null}
      {onCancel ? (
        <div className="swf__acts">
          <SxButton size="sm" variant="ghost" disabled={busy} onClick={() => (dropAgreementDraft(draftKey), onCancel())} aiId={`${aiBase}.agreement.replace-cancel`}>
            {t("replace.cancel")}
          </SxButton>
        </div>
      ) : null}
    </div>
  );
}
