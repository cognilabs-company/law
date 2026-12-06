"use client";

import "./activityJournal.css";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import Modal from "@/components/admin/Modal";
import { Skeleton, EmptyState, ErrorState } from "@/components/portal/DataState";
import { IconHistory } from "@/components/icons";
import { logApiError } from "@/lib/http";
import { getObjectHistory, type ObjectHistory } from "@/lib/services/activity";
import { JournalRow } from "./ActivityJournal";

function HistoryList({ type, id }: { type: string; id: string }) {
  const t = useTranslations("activityJournal");
  const key = `${type}|${id}`;
  const [got, setGot] = useState<{ key: string; data: ObjectHistory | null } | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const ctl = new AbortController();
    getObjectHistory(type, id, ctl.signal)
      .then((data) => setGot({ key, data }))
      .catch((e) => {
        if (ctl.signal.aborted) return;
        logApiError("activity.object-history", e);
        setGot({ key, data: null });
      });
    return () => ctl.abort();
  }, [type, id, key, retry]);
  const cur = got && got.key === key ? got : null;
  if (!cur) return <Skeleton rows={3} />;
  if (!cur.data) return <ErrorState title={t("historyFailed")} onRetry={() => (setGot(null), setRetry((n) => n + 1))} compact />;
  if (!cur.data.items.length) return <EmptyState size="sm" icon={<IconHistory />} title={t("historyEmpty")} />;
  return (
    <div className="alist pf-list ajr-hist" data-ai-private>
      <p className="ajr-hist__lead">{t("historyLead")}</p>
      {cur.data.items.map((e, i) => (
        <JournalRow key={e.id || i} e={e} history={false} />
      ))}
    </div>
  );
}

/** The history modal on its own, for a page that opens it from a menu. */
export function ObjectHistoryModal({ type, id, label, onClose }: { type: string; id: string; label?: string; onClose: () => void }) {
  const t = useTranslations("activityJournal");
  return (
    <Modal open onClose={onClose} title={label ? t("historyOf", { name: label }) : t("history")} size="lg" aiId="activity.history.modal">
      <HistoryList type={type} id={id} />
    </Modal>
  );
}

// "Tarix" on an order, a file or a service (part 2 contract §4.3): the full
// history of that one object, oldest first, from the user's own journal
// (GET /users/me/activity/objects/{type}/{id}).
export default function ObjectHistoryButton({
  type,
  id,
  label,
  compact = false,
  className = "",
  trigger,
}: {
  type: string;
  id: string;
  label?: string;
  compact?: boolean;
  className?: string;
  // A page with its own button look passes its own button.
  trigger?: (open: () => void, text: string) => ReactNode;
}) {
  const t = useTranslations("activityJournal");
  const [open, setOpen] = useState(false);
  if (!type || !id) return null;
  const title = label ? t("historyOf", { name: label }) : t("history");
  return (
    <>
      {trigger ? (
        trigger(() => setOpen(true), t("history"))
      ) : (
        <button type="button" className={`btn btn--line btn--sm ajr-histbtn${compact ? " ajr-histbtn--c" : ""}${className ? ` ${className}` : ""}`} onClick={() => setOpen(true)} data-ai-id={`activity.history.${type}`} aria-label={title}>
          <IconHistory aria-hidden="true" />
          {t("history")}
        </button>
      )}
      {open ? <ObjectHistoryModal type={type} id={id} label={label} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
