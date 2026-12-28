"use client";

import "./family.css";
import "./famTree.css";
import "@/components/services/services.css";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { Baby, Check, Hourglass, HeartHandshake, Mail, UserRound, Users, X } from "lucide-react";
import { useTranslations } from "next-intl";
import DatePicker from "@/components/DatePicker";
import Modal from "@/components/admin/Modal";
import { ErrorState, Skeleton } from "@/components/portal/DataState";
import StatusNote from "@/components/ui/StatusNote";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { IconPlus } from "@/components/icons";
import { Link } from "@/i18n/navigation";
import { useAiModal } from "@/lib/ai/registry";
import { Face, Tile, type Tone } from "@/components/ui/fresh";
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

// Each state as a colour and a small sign on the portrait.
const LOOK: Record<string, { tone: Tone; sign: ReactNode }> = {
  approved: { tone: "green", sign: <Check /> },
  review: { tone: "blue", sign: <Hourglass /> },
  invited: { tone: "amber", sign: <Mail /> },
  rejected: { tone: "rose", sign: <X /> },
  declined: { tone: "rose", sign: <X /> },
  removed: { tone: "slate", sign: <X /> },
};
const REL: Record<Relation, { tone: Tone; icon: ReactNode }> = {
  spouse: { tone: "rose", icon: <HeartHandshake /> },
  father: { tone: "blue", icon: <UserRound /> },
  mother: { tone: "violet", icon: <UserRound /> },
  child: { tone: "amber", icon: <Baby /> },
};

const isOpen = (s: string) => OPEN_STATUSES.includes(s);

export default function FamilyPanel({ plansLink = false }: { plansLink?: boolean }) {
  const t = useTranslations("svc.family");
  const [tick, setTick] = useState(0);
  const res = useResourceOne<Family>(() => getFamily(), [tick]);
  const [adding, setAdding] = useState<Relation | null>(null);
  const [showOld, setShowOld] = useState(false);
  const [busy, setBusy] = useState("");
  const fam = res.data;
  useAiModal("profile.family.add-modal", () => fam?.allowed.length && setAdding(fam.allowed[0]));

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
  if (!fam)
    return (
      <div className="fam ft">
        <div className="fam__card">{res.status === "error" ? <ErrorState onRetry={() => setTick((n) => n + 1)} compact /> : <Skeleton rows={3} />}</div>
      </div>
    );

  const live = fam.members.filter((m) => isOpen(m.status));
  const old = fam.members.filter((m) => !isOpen(m.status));
  // The places still free; a second child is always welcome.
  const canAdd = fam.allowed.length > 0;
  const taken = new Set(live.map((m) => m.relation));
  const places = fam.allowed.filter((r) => r === "child" || !taken.has(r));
  const free = places.length ? places : fam.allowed.slice(0, 1);
  const member = (m: FamilyMember) => {
    const name = memberName(m) || t("someone");
    const look = LOOK[m.status] ?? LOOK.review;
    const paused = m.status === "approved" && !m.covered;
    const tone = paused ? "amber" : look.tone;
    return (
      <li key={m.id} data-status={m.status}>
        <article className={`ft-p t-${tone}`}>
          <Face name={name} px={76} badge={look.sign} badgeTone={tone} />
          <b>{name}</b>
          <span>{relation(m.relation)}</span>
          <em className="ft-st" style={{ fontStyle: "normal" }}>{m.status ? t(paused ? "next.paused" : `status.${m.status}`) : null}</em>
          {m.status === "invited" ? m.phone ? <p>{prettyLine(m.phone)}</p> : null : m.status === "rejected" && m.reason ? <p>{m.reason}</p> : null}
          {isOpen(m.status) ? (
            <button type="button" className="ft-p__x" disabled={!!busy} onClick={() => void remove(m.id, name, m.status === "approved", true)}>
              {m.status === "approved" ? t("remove.go") : m.status === "review" ? t("remove.withdraw") : t("remove.cancel")}
            </button>
          ) : null}
        </article>
      </li>
    );
  };
  const invitation = (i: FamilyInvitation) => {
    const look = LOOK[i.status] ?? LOOK.review;
    return (
      <section key={i.id} className="ft-inv" data-status={i.status} aria-label={t("invite.title")}>
        <Face name={i.owner} px={64} badge={look.sign} badgeTone={look.tone} />
        <div className="ft-inv__m">
          <b>{t("invite.from", { name: i.owner })}</b>
          <span>{i.status === "invited" ? relation(i.relation) : t(i.status === "review" ? "invite.review" : i.covered ? "invite.covered" : "invite.paused")}</span>
        </div>
        <div className="ft-inv__a">
          {i.status === "invited" ? (
            <>
              <button type="button" className="btn ft-yes" disabled={!!busy} onClick={() => void act(i.id, "accept")}>{t("invite.accept")}</button>
              <button type="button" className="btn ft-no" disabled={!!busy} onClick={() => void act(i.id, "decline")}>{t("invite.decline")}</button>
            </>
          ) : (
            <button type="button" className="btn ft-no" disabled={!!busy} onClick={() => void remove(i.id, i.owner, i.status === "approved", false)}>{t("leave.go")}</button>
          )}
        </div>
      </section>
    );
  };

  return (
    <div className="fam ft" data-ai-target="profile:family" data-ai-id="profile.family" data-ai-type="section" data-ai-private>
      {fam.invitations.map(invitation)}
      {live.length || canAdd ? (
        <ul className="ft-tree fx-in" aria-label={t("title")}>
          {live.map(member)}
          {canAdd
            ? free.map((r, n) => (
                <li key={r}>
                  <button type="button" className="ft-add" onClick={() => setAdding(r)} aria-label={`${t("add")}: ${relation(r)}`} data-ai-id={n ? undefined : "profile.family.add"}>
                    <span aria-hidden><IconPlus /></span>
                    {relation(r)}
                  </button>
                </li>
              ))
            : null}
        </ul>
      ) : (
        <section className="ft-off">
          <Tile tone="violet" px={72}><Users /></Tile>
          <b>{t("leadOff")}</b>
          {plansLink ? <Link href="/portal/client/subscription" className="btn btn--pri btn--sm">{t("plans")}</Link> : null}
        </section>
      )}
      {old.length ? (
        <>
          <button type="button" className="ft-old" aria-expanded={showOld} onClick={() => setShowOld((v) => !v)}>{t(showOld ? "oldHide" : "oldShow", { n: old.length })}</button>
          {showOld ? <ul className="ft-tree">{old.map(member)}</ul> : null}
        </>
      ) : null}
      {adding ? <AddRelative allowed={fam.allowed} first={adding} onClose={() => setAdding(null)} onDone={() => (setAdding(null), changed())} say={say} /> : null}
    </div>
  );
}

function AddRelative({ allowed, first, onClose, onDone, say }: { allowed: Relation[]; first: Relation; onClose: () => void; onDone: () => void; say: (e: unknown) => string }) {
  const t = useTranslations("svc.family");
  const uid = useId();
  const [relation, setRelation] = useState<Relation>(first);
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
      <form id={`${uid}-f`} className="fam__form ft-form" onSubmit={submit} noValidate data-ai-id="profile.family.add-modal" data-ai-type="modal" data-ai-label={t("form.title")} data-ai-private>
        <div className="ft-rel" role="radiogroup" aria-label={t("form.relation")}>
          {allowed.map((r) => (
            <label key={r} className={`t-${REL[r].tone}`}>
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
              <Tile tone={REL[r].tone} solid={relation === r} px={48}>{REL[r].icon}</Tile>
              {t(`relation.${r}`)}
            </label>
          ))}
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
          <ServiceFileField key={PROOF_OF[relation]} purpose="family" value={proof} onChange={setProof} onBusy={setUploading} label={t(`proof.${PROOF_OF[relation]}`)} hint={t("form.proofHint")} invalid={tried && bad.proof} />
          {tried && bad.proof && !uploading ? <p className="field-err" role="alert">{t("form.proofNeeded")}</p> : null}
        </div>
        {err ? <StatusNote tone="err" title={err} /> : null}
      </form>
    </Modal>
  );
}
