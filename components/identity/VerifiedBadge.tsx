"use client";

import "./identity.css";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { BadgeCheck, FileText, MapPinHouse, RefreshCw, UserRound } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { genderKey, getIdentityProfile, plainDate, tashkentTime, type IdentityDetails } from "@/lib/identity";
import Modal from "@/components/admin/Modal";
import { ErrorState, Skeleton } from "@/components/portal/DataState";

// "Tasdiqlangan" beside a person's own name: the account passed MyID, and
// the server says so now (/auth/me). A tap opens what MyID confirmed; it
// never starts a check. When the status could not be read there is no badge,
// only a way to ask again.
export default function VerifiedBadge() {
  const t = useTranslations("myid.badge");
  const { identity, session, refreshIdentity } = useAuth();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (identity.status === "error") {
    return (
      <button
        type="button"
        className="idb idb--retry"
        disabled={busy}
        aria-busy={busy}
        onClick={() => {
          setBusy(true);
          void refreshIdentity().finally(() => setBusy(false));
        }}
      >
        <RefreshCw aria-hidden />
        {t("retry")}
      </button>
    );
  }
  if (identity.status !== "ready" || !identity.data.verified) return null;
  return (
    <>
      <button type="button" className="idb" aria-haspopup="dialog" aria-label={t("label")} onClick={() => setOpen(true)} data-ai-id="profile.identity.badge">
        <BadgeCheck aria-hidden />
        {t("verified")}
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={t("title")} icon={<BadgeCheck aria-hidden />} size="lg" initialFocus="title" aiId="profile.identity.details">
        <Details key={session?.id} verifiedAt={identity.data.verifiedAt} onGone={() => setOpen(false)} />
      </Modal>
    </>
  );
}

type State = { status: "loading" | "error" } | { status: "ready"; details: IdentityDetails | null };

// Read when opened and gone when closed: kept nowhere else.
function Details({ verifiedAt, onGone }: { verifiedAt: string; onGone: () => void }) {
  const t = useTranslations("myid.badge");
  const { refreshIdentity } = useAuth();
  const [state, setState] = useState<State>({ status: "loading" });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const ctl = new AbortController();
    getIdentityProfile(ctl.signal)
      .then((p) => {
        if (ctl.signal.aborted) return;
        setState({ status: "ready", details: p.details });
        if (p.details) return;
        // Nothing stands behind the badge any more: it is asked about again.
        void refreshIdentity().then((i) => {
          if (!ctl.signal.aborted && i && !i.verified) onGone();
        });
      })
      .catch(() => {
        if (!ctl.signal.aborted) setState({ status: "error" });
      });
    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick]);

  const at = tashkentTime(verifiedAt);
  const d = state.status === "ready" ? state.details : null;
  return (
    <div className="idd" data-ai-private data-ra-sensitivity="secret" data-myid-sensitive="true">
      <div className="idd__top">
        <span className="idd__seal" aria-hidden>
          <BadgeCheck />
        </span>
        <p>{t("text")}</p>
        {at ? <span className="idd__at">{t("at", { time: at })}</span> : null}
      </div>
      {state.status === "loading" ? (
        <Skeleton rows={4} />
      ) : state.status === "error" ? (
        <ErrorState
          compact
          title={t("loadError")}
          onRetry={() => {
            setState({ status: "loading" });
            setTick((n) => n + 1);
          }}
        />
      ) : d ? (
        <>
          <Part icon={<UserRound />} title={t("personal")} rows={d.personal.flatMap((r) => (r.key === "gender" ? (genderKey(r.value) ? [{ label: t("f.gender"), value: t(`gender.${genderKey(r.value)}`) }] : []) : [{ label: t(`f.${r.key}`), value: r.key === "birth_date" ? plainDate(r.value) : r.value }]))} />
          <Part icon={<FileText />} title={t("document")} rows={d.document.map((r) => ({ label: t(`f.${r.key}`), value: /_date$/.test(r.key) ? plainDate(r.value) : r.value }))} />
          <Part icon={<MapPinHouse />} title={t("registration")} rows={d.registration.map((r) => ({ label: t(`f.${r.key}`), value: r.key === "registration_date" ? plainDate(r.value) : r.value }))} />
        </>
      ) : null}
    </div>
  );
}

function Part({ icon, title, rows }: { icon: ReactNode; title: string; rows: { label: string; value: string }[] }) {
  if (!rows.length) return null;
  return (
    <section className="idd__part">
      <h3>
        <span aria-hidden>{icon}</span>
        {title}
      </h3>
      <dl>
        {rows.map((r) => (
          <div key={r.label}>
            <dt>{r.label}</dt>
            <dd>{r.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
