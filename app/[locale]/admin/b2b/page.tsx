"use client";

import { useRef, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import {
  listB2bClients,
  createB2bClient,
  updateB2bClient,
  createB2bInvoice,
  createB2bContract,
  getB2bMonthlyReport,
  type B2bClient,
  type B2bDocument,
} from "@/lib/services/backend";
import { httpBlob, isForbidden } from "@/lib/http";
import { notify } from "@/lib/toast";
import { saveBlob } from "@/lib/download";
import { useResource } from "@/lib/useResource";
import { fmtUzs } from "@/lib/money";
import { useReload, AdminForm } from "@/components/admin/AdminBits";
import Modal from "@/components/admin/Modal";
import Select from "@/components/Select";
import MonthPicker from "@/components/MonthPicker";
import { Skeleton, EmptyState, ErrorState } from "@/components/portal/DataState";
import { IconBuilding, IconPlus, IconDownload, IconFileText, IconCard } from "@/components/icons";

import { humanText } from "@/lib/humanText";
const som = (n: number) => fmtUzs(n);
const STAGES = ["discovered", "contacted", "meeting", "diagnostics", "proposal", "negotiation", "contract", "active", "renewal", "lost"];
const VAT = 12;

// T1B-07 B2B minimal: company (name, STIR, director, contact), stage, and the
// three PDFs the backend renders — invoice (VAT shown separately), contract,
// monthly report. Files are fetched with the token and saved.
export default function AdminB2b() {
  const t = useTranslations("admin.b2b");
  const [key, reload] = useReload();
  const res = useResource(() => listB2bClients(), [key]);
  const [open, setOpen] = useState(false);
  const [doc, setDoc] = useState<{ kind: "invoice" | "contract" | "report"; client: B2bClient } | null>(null);
  const stageOpts = STAGES.map((s) => ({ value: s, label: t.has(`stage.${s}`) ? t(`stage.${s}`) : humanText(s, "status") }));
  // Every /b2b/* write needs the page's own b2b.manage. If the backend still
  // answers 403 (revoked mid-session), the message stays and the add, stage
  // and document actions leave the screen; the list stays readable.
  const [denied, setDenied] = useState(false);

  async function setStage(c: B2bClient, stage: string) {
    try { await updateB2bClient(c.id, { stage }); reload(); } catch (e) {
      if (!isForbidden(e)) return;
      setDenied(true);
      notify.error(t("forbidden"), { id: `b2b-stage-${c.id}`, error: e });
    }
  }

  return (
    <div className="ppanel">
      <div className="ppanel__h">
        <b>{t("title")}</b>
        <span className="ahdr">
          <span className="advmuted">{res.data.length}</span>
          {denied ? null : <button className="btn btn--pri btn--sm" type="button" onClick={() => setOpen(true)} data-ai-target="button:new-b2b-client"><IconPlus />{t("add")}</button>}
        </span>
      </div>
      <p className="ppanel__note">{t("lead")}</p>
      <Modal open={open && !denied} onClose={() => setOpen(false)} title={t("add")}>
        <ClientForm onCreated={() => void res.refresh()} onDenied={() => { setDenied(true); setOpen(false); }} onDone={() => { reload(); setOpen(false); }} onCancel={() => setOpen(false)} />
      </Modal>
      {res.status === "loading" ? (
        <Skeleton rows={4} />
      ) : res.status === "error" ? (
        <ErrorState error={res.error} onRetry={res.refresh} />
      ) : !res.data.length ? (
        <EmptyState icon={<IconBuilding />} title={t("empty")} text={t("emptyText")} />
      ) : (
        <div className="alist" data-ai-target="b2b:list" data-ai-label={t("title")}>
          {res.data.map((c) => (
            <div className="aitem" key={c.id}>
              <span className="aitem__n"><IconBuilding /></span>
              <div className="aitem__m">
                <b>{c.name || "—"}</b>
                <span className="aitem__meta">{[c.industry, c.contact].filter(Boolean).join(" · ")}</span>
                {denied ? null : (
                  <div className="aitem__tags" style={{ marginTop: 6 }} data-ai-target="b2b:documents">
                    <button type="button" className="btn btn--line btn--sm" onClick={() => setDoc({ kind: "invoice", client: c })}><IconCard />{t("invoice")}</button>
                    <button type="button" className="btn btn--line btn--sm" onClick={() => setDoc({ kind: "contract", client: c })}><IconFileText />{t("contract")}</button>
                    <button type="button" className="btn btn--line btn--sm" onClick={() => setDoc({ kind: "report", client: c })}><IconDownload />{t("report")}</button>
                  </div>
                )}
              </div>
              <div className="aitem__r" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }} data-ai-target="b2b:stage">
                {c.value ? <b className="b2b__val">{som(c.value)}</b> : null}
                {denied ? (
                  <span className="creq__badge" aria-label={t("stageLabel")}>{stageOpts.find((o) => o.value === (STAGES.includes(c.stage) ? c.stage : "discovered"))?.label}</span>
                ) : (
                  <Select value={STAGES.includes(c.stage) ? c.stage : "discovered"} onChange={(v) => setStage(c, v)} options={stageOpts} ariaLabel={t("stageLabel")} />
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      <DocModal target={denied ? null : doc} onClose={() => setDoc(null)} onDenied={() => { setDenied(true); setDoc(null); }} />
    </div>
  );
}

function ClientForm({ onCreated, onDenied, onDone, onCancel }: { onCreated: () => void; onDenied: () => void; onDone: () => void; onCancel: () => void }) {
  const t = useTranslations("admin.b2b");
  const tf = useTranslations("admin.form");
  const created = useRef("");
  return (
    <AdminForm
      onCancel={onCancel}
      cancelLabel={tf("cancel")}
      fields={[
        { name: "name", label: t("cName"), required: true },
        { name: "inn", label: t("cInn"), placeholder: "123456789" },
        { name: "director", label: t("cDirector") },
        { name: "industry", label: t("cIndustry") },
        { name: "contact", label: t("cContact"), placeholder: "+998 __ ___ __ __" },
        { name: "monthly_payment", label: t("cMonthly"), type: "number", placeholder: "0" },
        { name: "sla", label: t("cSla"), placeholder: t("cSlaPh") },
      ]}
      onSubmit={async (v) => {
        try {
          await save(v);
        } catch (e) {
          // AdminForm still shows its message; the add action then leaves.
          if (isForbidden(e)) onDenied();
          throw e;
        }
      }}
      submitLabel={t("save")}
      busyLabel={t("saving")}
      okMsg={t("created")}
      errMsg={tf("saveFailed")}
      onDone={onDone}
    />
  );

  async function save(v: Record<string, string | boolean>) {
    const base = { name: String(v.name), industry: String(v.industry), contact: String(v.contact), inn: String(v.inn) };
    const retry = created.current !== "";
    if (!retry) {
      created.current = (await createB2bClient(base)).id;
      onCreated();
    }
    // Director / monthly payment / SLA are stored through the update endpoint.
    const patch: Record<string, unknown> = retry ? { ...base } : {};
    if (String(v.director).trim()) patch.director = String(v.director).trim();
    if (String(v.monthly_payment).trim()) patch.monthly_payment = parseInt(String(v.monthly_payment), 10) || 0;
    if (String(v.sla).trim()) patch.sla = String(v.sla).trim();
    if (Object.keys(patch).length) await updateB2bClient(created.current, patch);
  }
}

function DocModal({ target, onClose, onDenied }: { target: { kind: "invoice" | "contract" | "report"; client: B2bClient } | null; onClose: () => void; onDenied: () => void }) {
  const t = useTranslations("admin.b2b");
  const [amount, setAmount] = useState("");
  const [desc, setDesc] = useState("");
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<B2bDocument | null>(null);
  const base = parseInt(amount.replace(/\D/g, "") || "0", 10) || 0;
  const vat = Math.round((base * VAT) / 100);

  async function run(e: FormEvent) {
    e.preventDefault();
    if (!target || busy) return;
    const id = `b2b-doc-${target.kind}-${target.client.id}`;
    setBusy(true);
    try {
      const r = target.kind === "invoice"
        ? await createB2bInvoice(target.client.id, { amountWithoutVat: base, vatPercent: VAT, description: desc.trim() || undefined })
        : target.kind === "contract"
          ? await createB2bContract(target.client.id, {})
          : await getB2bMonthlyReport(target.client.id, month);
      setOut(r);
      notify.success(t("docReady"), { id });
    } catch (err) {
      notify.error(t("docFailed"), { id, error: err, map: { 403: t("forbidden") } });
      if (isForbidden(err)) onDenied();
    } finally {
      setBusy(false);
    }
  }
  async function download() {
    if (!out?.fileUrl) return;
    const id = `b2b-dl-${out.fileUrl}`;
    try { saveBlob(await httpBlob(out.fileUrl), `${target?.kind ?? "b2b"}-${target?.client.name ?? ""}.pdf`); notify.dismiss(id); }
    catch (err) { notify.error(t("downloadError"), { id, error: err }); }
  }
  const title = target ? `${t(target.kind)} — ${target.client.name}` : "";

  return (
    <Modal open={!!target} onClose={() => { setOut(null); onClose(); }} title={title}>
      <form className="cform" style={{ maxWidth: "none" }} onSubmit={run}>
        {target?.kind === "invoice" ? (
          <>
            <div><label>{t("amountNoVat")}</label><input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ""))} placeholder="1000000" required /></div>
            <div><label>{t("description")}</label><input value={desc} onChange={(e) => setDesc(e.target.value)} placeholder={t("descriptionPh")} /></div>
            <div className="opay__rows">
              <div className="opay__row"><span>{t("amountNoVat")}</span><b>{som(base)} {t("som")}</b></div>
              <div className="opay__row"><span>{t("vat", { pct: VAT })}</span><b>{som(vat)} {t("som")}</b></div>
              <div className="opay__row"><span>{t("total")}</span><b>{som(base + vat)} {t("som")}</b></div>
            </div>
          </>
        ) : target?.kind === "report" ? (
          <div><label>{t("month")}</label><MonthPicker value={month} onChange={setMonth} placeholder={t("month")} ariaLabel={t("month")} /></div>
        ) : (
          <p className="advmuted">{t("contractLead")}</p>
        )}
        {out ? (
          <div className="rf__benefit">
            <b>{t("docReady")}</b>
            {out.total ? <p>{t("total")}: {som(out.total)} {t("som")}{out.vatAmount ? ` (${t("vat", { pct: out.vatPercent || VAT })}: ${som(out.vatAmount)})` : ""}</p> : null}
            {out.taskCount != null ? <p>{t("reportTasks", { n: out.taskCount })}</p> : null}
            <button type="button" className="btn btn--pri btn--sm" onClick={download} style={{ marginTop: 6 }}><IconDownload />{t("download")}</button>
          </div>
        ) : null}
        <button className="btn btn--pri btn--full" type="submit" disabled={busy || (target?.kind === "invoice" && !base)}>{busy ? t("generating") : t("generate")}</button>
      </form>
    </Modal>
  );
}
