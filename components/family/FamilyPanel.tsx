"use client";

import "./family.css";
import "@/components/services/services.css";
import { useId, useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import DatePicker from "@/components/DatePicker";
import Modal from "@/components/admin/Modal";
import { ErrorState, Skeleton } from "@/components/portal/DataState";
import StatusNote from "@/components/ui/StatusNote";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { IconPlus } from "@/components/icons";
import { Link } from "@/i18n/navigation";
import { useAiModal } from "@/lib/ai/registry";
import { dateOnly } from "@/lib/date";
import { logApiError } from "@/lib/http";
import { getEntitlements } from "@/lib/services/backend";
import { OPEN_STATUSES, PROOF_OF, addRelative, ageOn, decideFamily, getFamily, memberName, phoneOptional, type Family, type FamilyInvitation, type FamilyMember, type Relation } from "@/lib/services/family";
import { marketErrorCode } from "@/lib/services/marketplace";
import { prettyLine } from "@/lib/supportLine";
import { notify } from "@/lib/toast";
import { useResourceOne } from "@/lib/useResource";
import ServiceFileField, { type PickedFile } from "./ServiceFileField";

// The family plan in the account and beside the plans (guide 2026-12-26):
// the relatives this client asked to add apart from the invitations they
// received, each with its state and what happens next.

const isOpen = (s: string) => OPEN_STATUSES.includes(s);

export default function FamilyPanel({ plansLink = false }: { plansLink?: boolean }) {
  const t = useTranslations("svc.family");
  const locale = useLocale();
  const [tick, setTick] = useState(0);
  const res = useResourceOne<Family>(() => getFamily(), [tick]);
  const [adding, setAdding] = useState(false);
  const [showOld, setShowOld] = useState(false);
  const [busy, setBusy] = useState("");
  const fam = res.data;
  useAiModal("profile.family.add-modal", () => fam?.allowed.length && setAdding(true));

  // What the plan now covers is the backend's to say: asked again after
  // every change of the family.
  const changed = () => {
    setTick((n) => n + 1);
    void getEntitlements().catch((e) => logApiError("family.entitlements", e));
  };
  const say = (e: unknown) => {
    const code = marketErrorCode(e);
    return code && t.has(`errors.${code}`) ? t(`errors.${code}`) : t("errors.failed");
  };
  async function act(id: string, action: "accept" | "decline" | "remove") {
    if (busy) return;
    setBusy(id);
    try {
      await decideFamily(id, action);
      notify.success(t(`done.${action}`), { id: "family" });
    } catch (e) {
      notify.error(say(e), { id: "family" });
    } finally {
      setBusy("");
      changed();
    }
  }
  async function remove(id: string, name: string, approved: boolean, mine: boolean) {
    const ok = await confirmDialog({
      title: mine ? t("remove.title") : t("leave.title"),
      text: [mine ? t("remove.text", { name }) : t("leave.text", { name }), approved && fam?.cooldownDays ? t("remove.cooldown", { n: fam.cooldownDays }) : ""].filter(Boolean).join(" "),
      confirmLabel: mine ? t("remove.go") : t("leave.go"),
      tone: "danger",
    });
    if (ok) await act(id, "remove");
  }

  const relation = (r: string) => (r ? t(`relation.${r}`) : "");
  const status = (s: string) => (s ? <span className="fam__st" data-s={s}>{t(`status.${s}`)}</span> : null);

  if (!fam)
    return (
      <div className="fam">
        <div className="fam__card">{res.status === "error" ? <ErrorState onRetry={() => setTick((n) => n + 1)} compact /> : <Skeleton rows={3} />}</div>
      </div>
    );

  const live = fam.members.filter((m) => isOpen(m.status));
  const old = fam.members.filter((m) => !isOpen(m.status));
  const canAdd = fam.allowed.length > 0;
  const member = (m: FamilyMember) => {
    const name = memberName(m) || t("someone");
    const next = m.status === "approved" ? t(m.covered ? "next.covered" : "next.paused") : m.status === "review" ? t("next.review") : m.status === "invited" ? t("next.invited") : m.status === "rejected" && m.reason ? t("next.reason", { reason: m.reason }) : "";
    return (
      <li key={m.id} className="fam__i" data-status={m.status}>
        <div className="fam__m">
          <b>{name}</b>
          <span>{[relation(m.relation), m.birthDate ? dateOnly(m.birthDate, locale) : "", m.phone ? prettyLine(m.phone) : ""].filter(Boolean).join(" · ")}</span>
        </div>
        {status(m.status)}
        {next ? <p className="fam__next">{next}</p> : null}
        {isOpen(m.status) ? (
          <div className="fam__acts">
            <button type="button" className="btn btn--line btn--sm" disabled={!!busy} onClick={() => void remove(m.id, name, m.status === "approved", true)}>
              {m.status === "approved" ? t("remove.go") : m.status === "review" ? t("remove.withdraw") : t("remove.cancel")}
            </button>
          </div>
        ) : null}
      </li>
    );
  };
  const invitation = (i: FamilyInvitation) => (
    <li key={i.id} className="fam__i" data-status={i.status}>
      <div className="fam__m">
        <b>{t("invite.from", { name: i.owner })}</b>
        <span>{i.relation ? t("invite.as", { relation: relation(i.relation) }) : ""}</span>
      </div>
      {status(i.status)}
      <p className="fam__next">{t(i.status === "invited" ? "invite.next" : i.status === "review" ? "invite.review" : i.covered ? "invite.covered" : "invite.paused")}</p>
      <div className="fam__acts">
        {i.status === "invited" ? (
          <>
            <button type="button" className="btn btn--pri btn--sm" disabled={!!busy} onClick={() => void act(i.id, "accept")}>{t("invite.accept")}</button>
            <button type="button" className="btn btn--line btn--sm" disabled={!!busy} onClick={() => void act(i.id, "decline")}>{t("invite.decline")}</button>
          </>
        ) : (
          <button type="button" className="btn btn--line btn--sm" disabled={!!busy} onClick={() => void remove(i.id, i.owner, i.status === "approved", false)}>{t("leave.go")}</button>
        )}
      </div>
    </li>
  );

  return (
    <div className="fam" data-ai-target="profile:family" data-ai-id="profile.family" data-ai-type="section" data-ai-private>
      {fam.invitations.length ? (
        <section className="fam__card" aria-label={t("invite.title")}>
          <div className="fam__h">
            <div>
              <h3 className="fam__t">{t("invite.title")}</h3>
              <p className="fam__l">{t("invite.lead")}</p>
            </div>
          </div>
          <ul className="fam__list">{fam.invitations.map(invitation)}</ul>
        </section>
      ) : null}
      <section className="fam__card" aria-label={t("title")}>
        <div className="fam__h">
          <div>
            <h3 className="fam__t">{t("title")}</h3>
            <p className="fam__l">{canAdd ? t("lead", { who: fam.allowed.map((r) => t(`relation.${r}`).toLowerCase()).join(", ") }) : t("leadOff")}</p>
          </div>
          {canAdd ? (
            <button type="button" className="btn btn--pri btn--sm" onClick={() => setAdding(true)} data-ai-id="profile.family.add">
              <IconPlus aria-hidden="true" />
              {t("add")}
            </button>
          ) : plansLink ? (
            <Link href="/portal/client/subscription" className="btn btn--soft btn--sm">{t("plans")}</Link>
          ) : null}
        </div>
        {live.length ? <ul className="fam__list">{live.map(member)}</ul> : canAdd ? <StatusNote tone="neutral" title={t("empty")}>{t("emptyText")}</StatusNote> : null}
        {old.length ? (
          <>
            <button type="button" className="fam__old" aria-expanded={showOld} onClick={() => setShowOld((v) => !v)}>{t(showOld ? "oldHide" : "oldShow", { n: old.length })}</button>
            {showOld ? <ul className="fam__list">{old.map(member)}</ul> : null}
          </>
        ) : null}
      </section>
      {adding ? <AddRelative allowed={fam.allowed} onClose={() => setAdding(false)} onDone={() => (setAdding(false), changed())} say={say} /> : null}
    </div>
  );
}

function AddRelative({ allowed, onClose, onDone, say }: { allowed: Relation[]; onClose: () => void; onDone: () => void; say: (e: unknown) => string }) {
  const t = useTranslations("svc.family");
  const uid = useId();
  const [relation, setRelation] = useState<Relation>(allowed[0]);
  const [names, setNames] = useState({ last: "", first: "", middle: "" });
  const [born, setBorn] = useState("");
  const [phone, setPhone] = useState("+998");
  const [proof, setProof] = useState<PickedFile | null>(null);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const [err, setErr] = useState("");
  const digits = phone.replace(/\D/g, "");
  const noPhone = digits === "" || digits === "998";
  const phoneOk = noPhone ? phoneOptional(relation, born) : digits.length === 12 && digits.startsWith("998");
  const age = ageOn(born);
  const bad = {
    last: !names.last.trim(),
    first: !names.first.trim(),
    middle: !names.middle.trim(),
    born: age === null || age < 0,
    // A child without a number: the date of birth decides, so it is asked first.
    phone: !phoneOk && !(relation === "child" && noPhone && (age === null || age < 0)),
    proof: !proof,
  };
  const field = (k: "last" | "first" | "middle") => (
    <div className="fam__f">
      <label htmlFor={`${uid}-${k}`}>{t(`form.${k}`)}</label>
      <input id={`${uid}-${k}`} className="fam__in" value={names[k]} maxLength={80} autoComplete="off" aria-invalid={(tried && bad[k]) || undefined} aria-describedby={tried && bad[k] ? `${uid}-${k}-e` : undefined} onChange={(e) => setNames((n) => ({ ...n, [k]: e.target.value }))} />
      {tried && bad[k] ? <p className="field-err" role="alert" id={`${uid}-${k}-e`}>{t("form.required")}</p> : null}
    </div>
  );

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (busy || uploading || Object.values(bad).some(Boolean) || !proof) return;
    setBusy(true);
    setErr("");
    try {
      await addRelative({ firstName: names.first, lastName: names.last, middleName: names.middle, birthDate: born, relation, phone: noPhone ? "" : `+${digits}`, proofId: proof.fileId });
      notify.success(t(noPhone ? "done.addedChild" : "done.added"), { id: "family" });
      onDone();
    } catch (x) {
      if (marketErrorCode(x) === "attachment_unavailable") setProof(null);
      setErr(say(x));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={t("form.title")}
      footer={
        <>
          <button type="button" className="btn btn--line" onClick={onClose} disabled={busy}>{t("form.cancel")}</button>
          <button type="submit" form={`${uid}-f`} className="btn btn--pri" disabled={busy || uploading}>{busy ? t("form.sending") : t("form.send")}</button>
        </>
      }
    >
      <form id={`${uid}-f`} className="fam__form" onSubmit={submit} noValidate data-ai-id="profile.family.add-modal" data-ai-type="modal" data-ai-label={t("form.title")} data-ai-private>
        <div className="fam__f">
          <span className="fam__lb" id={`${uid}-rel`}>{t("form.relation")}</span>
          <div className="fam__rel" role="radiogroup" aria-labelledby={`${uid}-rel`}>
            {allowed.map((r) => (
              <label key={r} className={`svck__o${relation === r ? " is-on" : ""}`}>
                <input
                  type="radio"
                  name={`${uid}-r`}
                  checked={relation === r}
                  onChange={() => {
                    setRelation(r);
                    // Another relation asks for another document.
                    if (PROOF_OF[r] !== PROOF_OF[relation]) setProof(null);
                  }}
                />
                <span className="svck__on">{t(`relation.${r}`)}</span>
              </label>
            ))}
          </div>
        </div>
        <div className="fam__two">
          {field("last")}
          {field("first")}
          {field("middle")}
          <div className="fam__f">
            <span className="fam__lb">{t("form.born")}</span>
            <DatePicker value={born} onChange={setBorn} placeholder={t("form.bornPh")} ariaLabel={t("form.born")} max={new Date().toISOString().slice(0, 10)} years invalid={tried && bad.born} />
            {tried && bad.born ? <p className="field-err" role="alert">{t("form.bornBad")}</p> : null}
          </div>
        </div>
        <div className="fam__f">
          <label htmlFor={`${uid}-ph`}>{t("form.phone")}</label>
          <input id={`${uid}-ph`} className="fam__in" type="tel" inputMode="tel" autoComplete="off" value={phone} maxLength={20} aria-invalid={(tried && bad.phone) || undefined} aria-describedby={`${uid}-ph-h`} onChange={(e) => setPhone(e.target.value.replace(/[^\d+ ()-]/g, ""))} />
          <small id={`${uid}-ph-h`}>{t(relation === "child" ? "form.phoneChild" : "form.phoneHint")}</small>
          {tried && bad.phone ? <p className="field-err" role="alert">{t(noPhone ? "form.phoneNeeded" : "form.phoneBad")}</p> : null}
        </div>
        <div className="fam__f">
          <span className="fam__lb">{t("form.proof")}</span>
          <small>{t(`proof.${PROOF_OF[relation]}`)}</small>
          <ServiceFileField key={PROOF_OF[relation]} purpose="family" value={proof} onChange={setProof} onBusy={setUploading} label={t("form.proofPick")} hint={t("form.proofHint")} invalid={tried && bad.proof} />
          {tried && bad.proof && !uploading ? <p className="field-err" role="alert">{t("form.proofNeeded")}</p> : null}
        </div>
        {err ? <StatusNote tone="err" title={err} /> : null}
      </form>
    </Modal>
  );
}
