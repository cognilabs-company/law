"use client";

import "./lawyerAi.css";
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Check, Mic, Search, UploadCloud, X } from "lucide-react";
import Select from "@/components/Select";
import DatePicker from "@/components/DatePicker";
import { EmptyState, ErrorState, Skeleton } from "@/components/portal/DataState";
import { notify } from "@/lib/toast";
import { fmtDuration, shortDateTime } from "@/lib/date";
import { isAborted } from "@/lib/http";
import { getLawyerClients } from "@/lib/services/backend";
import { subscribeUserEvents, onUserSocketResync } from "@/lib/userSocket";
import { acceptRecording, listRecordings, recordingEventOf, RECORDING_STATUSES, searchRecordings, type Recording, type RecordingFilter } from "@/lib/lawyerAi/api";
import { noteLaiError } from "@/lib/lawyerAi/gate";
import { RecStatus, useLaiErrorText } from "./bits";
import RecordingUpload from "./RecordingUpload";
import RecordingDetail from "./RecordingDetail";

const POLL_MS = 15_000;
const busyStatus = (s: string) => s === "queued" || s === "processing";

// Call recordings and their transcripts: upload (with the client's consent),
// filter by client/status/dates, search the transcripts, open one. Status
// follows the realtime lawyer_recording.updated event, with a slow poll
// while anything is still being transcribed.
export default function RecordingsPanel({ openId, onOpen }: { openId: string; onOpen: (id: string) => void }): ReactElement {
  const t = useTranslations("lawyerAi.rec");
  const locale = useLocale();
  const errText = useLaiErrorText();
  const [filter, setFilter] = useState<RecordingFilter>({ page: 1 });
  const [items, setItems] = useState<Recording[] | null>(null);
  const [pages, setPages] = useState(1);
  const [fail, setFail] = useState<unknown>(null);
  const [reload, setReload] = useState(0);
  const [detailKey, setDetailKey] = useState(0);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Recording[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [upload, setUpload] = useState(false);
  const [clients, setClients] = useState<{ value: string; label: string }[]>([]);
  const [accepting, setAccepting] = useState("");
  const ctl = useRef<AbortController | null>(null);

  useEffect(() => {
    let alive = true;
    getLawyerClients()
      .then((xs) => alive && setClients(xs.map((c) => ({ value: c.id, label: c.name || c.phone || c.id }))))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    ctl.current?.abort();
    const c = new AbortController();
    ctl.current = c;
    listRecordings(filter, c.signal)
      .then((p) => {
        if (c.signal.aborted) return;
        setItems(p.items);
        setPages(p.pages);
        setFail(null);
      })
      .catch((e) => {
        if (isAborted(e) || c.signal.aborted) return;
        if (noteLaiError("recordings", e)) return;
        setFail(e);
      });
    return () => c.abort();
  }, [filter, reload]);

  const refresh = useCallback(() => {
    setReload((n) => n + 1);
    setDetailKey((n) => n + 1);
  }, []);

  // Realtime: lawyer_recording.updated, and the ready/failed/offered
  // notifications; a reconnect resyncs.
  useEffect(() => {
    const off = subscribeUserEvents((e) => {
      const ev = String(e.event ?? "");
      const kind = ev === "notification.created" ? String((e.notification as Record<string, unknown> | undefined)?.kind ?? "") : ev;
      if (!kind.startsWith("lawyer_recording.")) return;
      const hit = recordingEventOf(e);
      if (hit?.status) setItems((xs) => xs?.map((x) => (x.id === hit.id ? { ...x, status: hit.status } : x)) ?? xs);
      refresh();
    });
    const off2 = onUserSocketResync(refresh);
    return () => {
      off();
      off2();
    };
  }, [refresh]);

  // A slow poll while something is still being transcribed.
  const pending = !!items?.some((x) => busyStatus(x.status));
  useEffect(() => {
    if (!pending) return;
    const h = setInterval(() => setReload((n) => n + 1), POLL_MS);
    return () => clearInterval(h);
  }, [pending]);

  async function search(e?: { preventDefault: () => void }) {
    e?.preventDefault();
    const s = q.trim();
    if (!s) return setHits(null);
    setSearching(true);
    try {
      setHits(await searchRecordings(s));
    } catch (err) {
      if (!noteLaiError("recordings", err)) notify.error(errText(err));
    } finally {
      setSearching(false);
    }
  }
  async function accept(r: Recording) {
    if (accepting) return;
    setAccepting(r.id);
    try {
      await acceptRecording(r.id);
      setItems((xs) => xs?.map((x) => (x.id === r.id ? { ...x, status: "queued" } : x)) ?? xs);
      notify.success(t("accepted"));
    } catch (e) {
      if (!noteLaiError("recordings", e)) notify.error(errText(e));
    } finally {
      setAccepting("");
    }
  }

  const set = (patch: RecordingFilter) => setFilter((f) => ({ ...f, ...patch, page: patch.page ?? 1 }));
  const fmt = (v: string) => (v ? shortDateTime(v, locale) : "");
  const shown = hits ?? items;
  const nameOf = (r: Recording) => r.clientName || clients.find((c) => c.value === r.clientId)?.label || "";
  const filtered = !!(filter.client_id || filter.status || filter.date_from || filter.date_to);

  return (
    <div className="lai-recs" data-ai-id="lawyer-ai.recordings">
      <div className="lai-bar">
        <form className="lai-bar__q" onSubmit={(e) => void search(e)} role="search">
          <Search aria-hidden />
          <input type="search" value={q} onChange={(e) => { setQ(e.target.value); if (!e.target.value.trim()) setHits(null); }} placeholder={t("search")} aria-label={t("search")} />
          {searching ? <span className="rf__spinner" aria-hidden /> : null}
        </form>
        <button type="button" className="btn btn--pri btn--sm lai-bar__new" onClick={() => setUpload(true)}>
          <UploadCloud aria-hidden />
          {t("uploadButton")}
        </button>
      </div>
      <div className="lai-bar lai-bar--filters">
        <div className="lai-bar__sel">
          <Select value={filter.client_id ?? ""} onChange={(v) => set({ client_id: v || undefined })} ariaLabel={t("filterClient")} options={[{ value: "", label: t("allClients") }, ...clients]} search={clients.length > 8} />
        </div>
        <div className="lai-bar__sel">
          <Select value={filter.status ?? ""} onChange={(v) => set({ status: v || undefined })} ariaLabel={t("filterStatus")} options={[{ value: "", label: t("allStatuses") }, ...RECORDING_STATUSES.map((s) => ({ value: s, label: t(`status.${s}`) }))]} />
        </div>
        <div className="lai-bar__date">
          <DatePicker value={filter.date_from ?? ""} onChange={(v) => set({ date_from: v || undefined })} placeholder={t("dateFrom")} ariaLabel={t("dateFrom")} max={filter.date_to} />
        </div>
        <div className="lai-bar__date">
          <DatePicker value={filter.date_to ?? ""} onChange={(v) => set({ date_to: v || undefined })} placeholder={t("dateTo")} ariaLabel={t("dateTo")} min={filter.date_from} />
        </div>
        {filtered ? (
          <button type="button" className="btn btn--line btn--sm" onClick={() => setFilter({ page: 1 })}>
            <X aria-hidden />
            {t("clearFilters")}
          </button>
        ) : null}
      </div>
      {hits ? (
        <p className="lai-rp__hint">
          {t("searchResults", { n: hits.length, q: q.trim() })} ·{" "}
          <button type="button" className="lai-link" onClick={() => { setHits(null); setQ(""); }}>
            {t("clearSearch")}
          </button>
        </p>
      ) : null}

      {fail && !hits ? (
        <ErrorState error={fail} title={t("loadFailed")} onRetry={() => setReload((n) => n + 1)} compact />
      ) : shown === null ? (
        <Skeleton rows={4} />
      ) : !shown.length ? (
        <EmptyState icon={<Mic />} title={hits ? t("searchEmpty") : t("empty")} text={hits ? undefined : t("emptyText")} size="sm" />
      ) : (
        <ul className="lai-rec-list">
          {shown.map((r) => (
            <li key={r.id} className="lai-rec-row">
              <button type="button" className="lai-rec" onClick={() => onOpen(r.id)}>
                <span className="lai-rec__ic" aria-hidden>
                  <Mic />
                </span>
                <span className="lai-rec__m">
                  <b>{r.title || t("untitled")}</b>
                  <small>{[nameOf(r), fmt(r.recordedAt || r.createdAt), fmtDuration(r.durationSec, locale)].filter(Boolean).join(" · ")}</small>
                  {r.snippet ? <small className="lai-rec__snip">{r.snippet}</small> : null}
                </span>
                <RecStatus status={r.status} />
              </button>
              {r.status === "offered" ? (
                <div className="lai-offer">
                  <span>{t("offerAsk")}</span>
                  <button type="button" className="btn btn--pri btn--sm" onClick={() => void accept(r)} disabled={accepting === r.id}>
                    <Check aria-hidden />
                    {t("accept")}
                  </button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {!hits && pages > 1 ? (
        <div className="lai-pager">
          <button type="button" className="btn btn--line btn--sm" disabled={(filter.page ?? 1) <= 1} onClick={() => set({ page: (filter.page ?? 1) - 1 })}>
            {t("prev")}
          </button>
          <span>{t("pageOf", { n: filter.page ?? 1, total: pages })}</span>
          <button type="button" className="btn btn--line btn--sm" disabled={(filter.page ?? 1) >= pages} onClick={() => set({ page: (filter.page ?? 1) + 1 })}>
            {t("next")}
          </button>
        </div>
      ) : null}

      {upload ? (
        <RecordingUpload
          onClose={() => setUpload(false)}
          onDone={(r) => {
            setUpload(false);
            if (r.id) setItems((xs) => [r, ...(xs ?? []).filter((x) => x.id !== r.id)]);
            setReload((n) => n + 1);
          }}
        />
      ) : null}
      {openId ? (
        <RecordingDetail
          id={openId}
          reloadKey={detailKey}
          onClose={() => onOpen("")}
          onChanged={(r) => {
            if (!r) setItems((xs) => xs?.filter((x) => x.id !== openId) ?? xs);
            else setItems((xs) => xs?.map((x) => (x.id === r.id ? { ...x, ...r } : x)) ?? xs);
          }}
        />
      ) : null}
    </div>
  );
}
