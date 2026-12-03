"use client";

import "./privilege.css";
import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import CheckBox from "@/components/CheckBox";
import FieldError from "@/components/ui/FieldError";
import { IconAward, IconInfo, IconShieldCheck } from "@/components/icons";
import { errDetail } from "@/lib/http";
import { notify } from "@/lib/toast";
import {
  REVOKE_CATEGORIES,
  REVOKE_REASON_MIN,
  revokePrivilege,
  type AuthorProgress,
  type PrivilegeCandidate,
  type PrivilegeChoice,
  type PrivilegeResult,
  type Proposal,
  type RevokeCategory,
} from "@/lib/services/serviceProposals";

type T = ReturnType<typeof useTranslations>;
const pct = (n: number) => (Number.isFinite(n) ? String(Math.round(n * 100) / 100) : "");

/** Whether the reviewer decides a privilege on this approval (§6): improvements, unless it is automatic. */
export function reviewerDecidesPrivilege(p: Proposal): boolean {
  if (p.kind !== "improvement") return false;
  const pv = p.privilegePreview;
  return !(pv && (pv.automatic || pv.firstImprovement) && !p.proposerIsServiceAuthor);
}

/** The choice the form starts with: off, the recommended (else first) user who is above the floor. */
export function initialChoice(p: Proposal): PrivilegeChoice {
  const users = (p.privilegePreview?.users ?? []).filter((u) => !u.atFloor);
  return { grant: false, userId: (users.find((u) => u.recommended) ?? users[0])?.userId };
}

/** What an approval did about the privilege, as a toast body. */
export function privilegeText(r: PrivilegeResult | null, t: T): string {
  if (!r || !r.reason) return r?.granted && Number.isFinite(r.commissionPercent) ? t("reason.reviewer_granted", { percent: pct(r.commissionPercent) }) : "";
  if (!t.has(`reason.${r.reason}`)) return "";
  return t(`reason.${r.reason}`, { percent: pct(r.commissionPercent), floor: pct(r.floorPercent) });
}

// The approve form's privilege block (§6): the author note when the
// proposer created the service, the automatic first-improvement note, or
// the "Imtiyoz berish" toggle with a user picker from privilege_preview and
// the resulting commission.
export function PrivilegePicker({ p, value, onChange, error }: { p: Proposal; value: PrivilegeChoice; onChange: (v: PrivilegeChoice) => void; error?: string }) {
  const t = useTranslations("proposalPrivilege");
  const ts = useTranslations("serviceProposals");
  const uid = useId();
  if (p.kind !== "improvement") return null;
  const pv = p.privilegePreview;
  const floor = pv?.floorPercent ?? 15;
  const users = pv?.users ?? [];
  const picked = users.find((u) => u.userId === value.userId) ?? null;
  const role = (u: PrivilegeCandidate) => (u.role && ts.has(`executor.${u.role}`) ? ts(`executor.${u.role}`) : u.role);
  const decides = reviewerDecidesPrivilege(p);
  return (
    <div className="sxp" data-ai-id="admin.serviceProposals.privilege">
      {p.proposerIsServiceAuthor ? (
        <p className="sxp__note" data-tone="author">
          <IconShieldCheck aria-hidden />
          <span>
            <b>{p.proposerIsServiceAuthorLabel || t("authorSelf")}</b>
            <small>{t("authorSelfHint")}</small>
          </span>
        </p>
      ) : null}
      {!decides ? (
        <p className="sxp__note" data-tone="auto">
          <IconAward aria-hidden />
          <span>{t("auto")}</span>
        </p>
      ) : (
        <>
          <CheckBox checked={value.grant} onChange={(on) => onChange({ ...value, grant: on })} hint={t("grantHint", { floor: pct(floor) })} disabled={!users.length}>
            {t("grant")}
          </CheckBox>
          {!users.length ? <p className="sxp__muted">{t("noUsers")}</p> : null}
          {value.grant && users.length ? (
            <>
              <span className="sxp__l" id={`${uid}-u`}>
                {t("pick")}
              </span>
              <div className="sxp__users" role="radiogroup" aria-labelledby={`${uid}-u`}>
                {users.map((u) => {
                  const on = u.userId === value.userId;
                  return (
                    <button key={u.userId} type="button" role="radio" aria-checked={on} className={`sxp__user${on ? " is-on" : ""}`} disabled={u.atFloor} onClick={() => onChange({ grant: true, userId: u.userId })}>
                      <span className="sxp__dot" aria-hidden />
                      <span className="sxp__who">
                        <b>{u.name || u.userId}</b>
                        <small>{[role(u), u.recommended ? t("recommended") : ""].filter(Boolean).join(" · ")}</small>
                      </span>
                      <span className="sxp__pct sx-num">{u.atFloor ? t("atFloor", { floor: pct(floor) }) : Number.isFinite(u.currentPercent) ? t("next", { from: pct(u.currentPercent), to: pct(u.nextPercent) }) : ""}</span>
                    </button>
                  );
                })}
              </div>
              {picked && Number.isFinite(picked.nextPercent) ? (
                <p className="sxp__result" role="status">
                  {t("result", { name: picked.name || picked.userId, percent: pct(picked.nextPercent) })}
                </p>
              ) : null}
              <FieldError id={`${uid}-e`} msg={error ?? ""} />
            </>
          ) : null}
        </>
      )}
    </div>
  );
}

// A granted privilege on an approved proposal, and its revoke form —
// violations only, with a category and a reason of 10+ characters; the
// seller is told (§6).
export function PrivilegeRevoke({ privilege, onDone }: { privilege: PrivilegeResult; onDone: () => void }) {
  const t = useTranslations("proposalPrivilege");
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<RevokeCategory | "">("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  if (!privilege.granted || !privilege.id) return null;
  if (privilege.revoked) {
    return (
      <p className="sxp__note" data-tone="revoked">
        <IconInfo aria-hidden />
        <span>{t("revokedState")}</span>
      </p>
    );
  }
  async function send() {
    if (busy) return;
    if (!category) return setErr(t("categoryPick"));
    if (reason.trim().length < REVOKE_REASON_MIN) return setErr(t("reasonMin", { n: REVOKE_REASON_MIN }));
    setBusy(true);
    setErr("");
    try {
      await revokePrivilege(privilege.id, reason, category);
      notify.success(t("revoked"), { id: `revoke-${privilege.id}` });
      onDone();
    } catch (e) {
      setErr(errDetail(e) || t("revokeFailed"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="sxp sxp--rev">
      <p className="sxp__note" data-tone="granted">
        <IconAward aria-hidden />
        <span>{privilege.userName && Number.isFinite(privilege.commissionPercent) ? t("granted", { name: privilege.userName, percent: pct(privilege.commissionPercent) }) : t("grantedShort")}</span>
      </p>
      {!open ? (
        <div className="spx-decide__btns">
          <button type="button" className="btn btn--line btn--sm spx-danger" onClick={() => setOpen(true)}>
            {t("revoke")}
          </button>
        </div>
      ) : (
        <div className="spx-decide__form">
          <p className="sxp__muted">{t("revokeLead")}</p>
          <span className="sxp__l" id={`${uid}-c`}>
            {t("category")}
          </span>
          <div className="sxp__cats" role="radiogroup" aria-labelledby={`${uid}-c`}>
            {REVOKE_CATEGORIES.map((c) => (
              <button key={c} type="button" role="radio" aria-checked={category === c} className={`sxp__cat${category === c ? " is-on" : ""}`} onClick={() => (setCategory(c), setErr(""))} disabled={busy}>
                {t(`categories.${c}`)}
              </button>
            ))}
          </div>
          <label htmlFor={`${uid}-r`}>{t("reasonLabel", { n: REVOKE_REASON_MIN })}</label>
          <textarea id={`${uid}-r`} rows={3} maxLength={2000} value={reason} placeholder={t("reasonPh")} onChange={(e) => (setReason(e.target.value), setErr(""))} aria-invalid={err ? true : undefined} disabled={busy} />
          <FieldError id={`${uid}-e`} msg={err} />
          <div className="spx-decide__btns">
            <button type="button" className="btn btn--line btn--sm" onClick={() => (setOpen(false), setErr(""))} disabled={busy}>
              {t("back")}
            </button>
            <button type="button" className="btn btn--line btn--sm spx-danger" onClick={() => void send()} disabled={busy}>
              {busy ? t("revoking") : t("revokeConfirm")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// The author share's progress on each of the seller's own services (§6):
// 2% of every later order once 10 other sellers enabled the service and 10
// real clients completed paid orders.
export function AuthorShare({ items }: { items: AuthorProgress[] }) {
  const t = useTranslations("proposalPrivilege.author");
  if (!items.length) return null;
  return (
    <section className="ppanel sxa" data-ai-id="seller.proposals.author-share" data-ai-type="section">
      <div className="ppanel__h">
        <b className="ppanel__t">
          <span className="pico">
            <IconAward />
          </span>
          {t("title")}
        </b>
      </div>
      <p className="ppanel__note">{t("lead", { percent: pct(items[0].percent) })}</p>
      <ul className="sxa__list">
        {items.map((a, i) => (
          <li key={a.serviceId || i} className="sxa__row" data-activated={a.activated ? "" : undefined}>
            <div className="sxa__h">
              <b>{a.serviceTitle || t("untitled")}</b>
              <span className="sxa__badge" data-state={a.activated ? "on" : a.thresholdsMet ? "met" : "wait"}>
                {a.activated ? t("active", { percent: pct(a.percent) }) : a.thresholdsMet ? t("met") : t("waiting")}
              </span>
            </div>
            {a.activated ? null : (
              <div className="sxa__bars">
                <Bar label={t("sellers")} n={a.enabledSellers} total={a.enabledSellersRequired} t={t} />
                <Bar label={t("sales")} n={a.sales} total={a.salesRequired} t={t} />
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Bar({ label, n, total, t }: { label: string; n: number; total: number; t: T }) {
  const pctDone = total > 0 ? Math.min(100, Math.round((n / total) * 100)) : 0;
  return (
    <div className="sxa__bar">
      <span className="sxa__bl">
        <span>{label}</span>
        <b className="sx-num">{t("of", { n: Math.min(n, total || n), total })}</b>
      </span>
      <span className="sxa__track" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={Math.min(n, total)}>
        <i style={{ width: `${pctDone}%` }} />
      </span>
    </div>
  );
}
