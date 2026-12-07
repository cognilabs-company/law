"use client";

import { useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { acceptOrgInvitation, declineOrgInvitation, listMyOrgInvitations, type OrgMember } from "@/lib/services/backend";
import { isAborted, isConflict, isRouteMissing, logApiError } from "@/lib/http";
import { notify } from "@/lib/toast";
import { useAuth } from "@/lib/auth";
import { dateTimeFull } from "@/lib/date";
import { IconBuilding, IconCheck, IconClose } from "@/components/icons";
import "./orgInvitations.css";

// Invitations to join an advocates' organization (backend dc210de). Since
// that release a member someone adds is only "invited" until they accept, and
// the backend sends no push for it — so the invitee's own screens ask
// GET /organizations/invitations/mine and show what is waiting. Renders
// nothing when there is nothing to answer (or the route is not there yet).
export default function OrgInvitations({ onAccepted, compact }: { onAccepted?: () => void; compact?: boolean }) {
  const t = useTranslations("portal.org.invites");
  const locale = useLocale();
  const { session } = useAuth();
  const me = session?.id ?? "";
  const [rows, setRows] = useState<OrgMember[]>([]);
  const [busy, setBusy] = useState("");
  const [nonce, setNonce] = useState(0);
  const reload = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    if (!me) return;
    const ac = new AbortController();
    listMyOrgInvitations(ac.signal).then(
      (r) => setRows(r),
      (e) => {
        if (isAborted(e)) return;
        // An older backend (no such route) or a role without organizations:
        // nothing to show, and nothing worth an error on someone's dashboard.
        if (!isRouteMissing(e)) logApiError("org invitations", e);
        setRows([]);
      },
    );
    return () => ac.abort();
  }, [me, nonce]);

  async function answer(m: OrgMember, accept: boolean) {
    if (busy) return;
    setBusy(m.id || m.organizationId);
    const nid = `org-invite-${m.organizationId}`;
    try {
      await (accept ? acceptOrgInvitation : declineOrgInvitation)(m.organizationId, m.userId || me);
      setRows((cur) => cur.filter((x) => x !== m));
      notify.success(accept ? t("accepted") : t("declined"), { id: nid, body: m.organizationName || undefined });
      if (accept) onAccepted?.();
    } catch (e) {
      // 409 "Taklif holati o'zgargan" / 404 "Taklif topilmadi": it was
      // answered or withdrawn elsewhere — read the list again.
      if (isConflict(e) || (e as { status?: number })?.status === 404) {
        notify.warning(t("changed"), { id: nid });
        reload();
      } else notify.error(t("failed"), { id: nid, error: e });
    } finally {
      setBusy("");
    }
  }

  if (!rows.length) return null;
  return (
    <section className={`orginv${compact ? " orginv--compact" : ""}`} aria-labelledby="orginv-h" data-ai-id="organization.invitations" data-ai-type="list">
      <div className="orginv__h">
        <span className="orginv__ic" aria-hidden="true"><IconBuilding /></span>
        <div className="orginv__ht">
          <b id="orginv-h">{t("title", { n: rows.length })}</b>
          <span>{t("lead")}</span>
        </div>
      </div>
      <ul className="orginv__list">
        {rows.map((m) => {
          const key = m.id || m.organizationId;
          return (
            <li key={key} className="orginv__row" data-ai-id={`organization.invitation.${m.organizationId}`}>
              <div className="orginv__m">
                <b>{m.organizationName || t("unnamed")}</b>
                <span>
                  {[m.title ? t("asTitle", { title: m.title }) : "", m.createdAt ? dateTimeFull(m.createdAt, locale) : ""].filter(Boolean).join(" · ")}
                </span>
              </div>
              <div className="orginv__acts">
                <button type="button" className="btn btn--line btn--sm" onClick={() => void answer(m, false)} disabled={!!busy}>
                  <IconClose />
                  {t("decline")}
                </button>
                <button type="button" className="btn btn--pri btn--sm" onClick={() => void answer(m, true)} disabled={!!busy} aria-busy={busy === key || undefined}>
                  <IconCheck />
                  {busy === key ? t("saving") : t("accept")}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
