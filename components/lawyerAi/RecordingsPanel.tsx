"use client";

import "./lawyerAi.css";
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowRight, Check, Mic, Search, UploadCloud, X } from "lucide-react";
import Select from "@/components/Select";
import DatePicker from "@/components/DatePicker";
import InlineAlert from "@/components/ui/InlineAlert";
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
  const [hits, setHits] = useState<{ q: string; items: Recording[] } | null>(null);
  const [searchFail, setSearchFail] = useState<unknown>(null);
  const [stale, setStale] = useState(false);
  const [searching, setSearching] = useState(false);
  const [upload, setUpload] = useState(false);
  const [clients, setClients] = useState<{ value: string; label: string }[]>([]);
  const [accepting, setAccepting] = useState("");
  const ctl = useRef<AbortController | null>(null);
  const searchCtl = useRef<AbortController | null>(null);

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
        setStale(false);
      })
      .catch((e) => {
        if (isAborted(e) || c.signal.aborted) return;
        if (noteLaiError("recordings", e)) return;
        setFail(e);
        setStale(false);
      });
    return () => c.abort();
  }, [filter, reload]);

  // One recording changed: in the list and among the search results.
  const patch = useCallback((id: string, p: Partial<Recording>) => {
    const one = (xs: Recording[]) => xs.map((x) => (x.id === id ? { ...x, ...p } : x));
    setItems((xs) => (xs ? one(xs) : xs));
    setHits((h) => (h ? { ...h, items: one(h.items) } : h));
  }, []);
  const drop = (id: string) => {
    setItems((xs) => xs?.filter((x) => x.id !== id) ?? xs);
    setHits((h) => (h ? { ...h, items: h.items.filter((x) => x.id !== id) } : h));
  };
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
      if (hit?.status) patch(hit.id, { status: hit.status });
      refresh();
    });
    const off2 = onUserSocketResync(refresh);
    return () => {
      off();
      off2();
    };
  }, [refresh, patch]);

  // A slow poll while something is still being transcribed.
  const pending = !!items?.some((x) => busyStatus(x.status)) && !openId;
  useEffect(() => {
    if (!pending) return;
    const h = setInterval(() => setReload((n) => n + 1), POLL_MS);
    return () => clearInterval(h);
  }, [pending]);

  async function search() {
    const s = q.trim();
    if (!s) return clearSearch();
    searchCtl.current?.abort();
    const c = new AbortController();
    searchCtl.current = c;
    setSearching(true);
    setSearchFail(null);
    try {
      const found = await searchRecordings(s, c.signal);
      if (!c.signal.aborted) setHits({ q: s, items: found });
    } catch (err) {
      if (isAborted(err) || c.signal.aborted) return;
      if (!noteLaiError("recordings", err)) setSearchFail(err);
    } finally {
      if (searchCtl.current === c) setSearching(false);
    }
  }
  function clearSearch() {
    searchCtl.current?.abort();
    setSearching(false);
    setSearchFail(null);
    setHits(null);
  }
  useEffect(() => () => searchCtl.current?.abort(), []);
  async function accept(r: Recording) {
    if (accepting) return;
    setAccepting(r.id);
    try {
      await acceptRecording(r.id);
      patch(r.id, { status: "queued" });
      notify.success(t("accepted"));
    } catch (e) {
      if (!noteLaiError("recordings", e)) notify.error(errText(e));
    } finally {
      setAccepting("");
    }
  }

  const list = useRef<HTMLDivElement>(null);
  const set = (p: RecordingFilter) => {
    setStale(true);
    setFilter((f) => ({ ...f, ...p, page: p.page ?? 1 }));
    if (p.page) list.current?.scrollIntoView({ block: "start" });
  };
  const clearFilters = () => {
    setStale(true);
    setFilter({ page: 1 });
  };
  const fmt = (v: string) => (v ? shortDateTime(v, locale) : "");
  const shown = hits?.items ?? items;
  const nameOf = (r: Recording) => r.clientName || clients.find((c) => c.value === r.clientId)?.label || "";
  const filtered = !!(filter.client_id || filter.status || filter.date_from || filter.date_to);

  return (
    <div ref={list} className="lx-card lai-card lai-recs" data-ai-id="lawyer-ai.recordings">
      <div className="lai-bar lai-bar--rec">
        <form className="lai-bar__q" onSubmit={(e) => { e.preventDefault(); void search(); }} role="search">
          <Search aria-hidden />
          <input type="search" value={q} onChange={(e) => { setQ(e.target.value); if (!e.target.value.trim()) clearSearch(); }} placeholder={t("search")} aria-label={t("search")} enterKeyHint="search" />
          <button type="submit" className="lai-ib lai-bar__go" disabled={!q.trim() || searching} aria-label={t("searchGo")} title={t("searchGo")}>
            {searching ? <span className="rf__spinner" aria-hidden /> : <ArrowRight aria-hidden />}
          </button>
        </form>
        <button type="button" className="btn btn--pri btn--sm lai-bar__new" onClick={() => setUpload(true)}>
          <UploadCloud aria-hidden />
          {t("uploadButton")}
        </button>
      </div>
      {/* The search looks through every transcript, so the filters step aside. */}
      {hits ? null : (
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
            <button type="button" className="btn btn--line btn--sm" onClick={() => clearFilters()}>
              <X aria-hidden />
              {t("clearFilters")}
            </button>
          ) : null}
        </div>
      )}
      {hits ? (
        <div className="lai-found" role="status">
          <span>{t("searchResults", { n: hits.items.length, q: hits.q })}</span>
          <button type="button" className="btn btn--line btn--sm" onClick={() => { clearSearch(); setQ(""); }}>
            <X aria-hidden />
            {t("clearSearch")}
          </button>
        </div>
      ) : null}
      {searchFail ? (
        <InlineAlert tone="error" action={{ label: t("retry"), onClick: search }} onDismiss={() => setSearchFail(null)}>
          {t("searchFailed")}
        </InlineAlert>
      ) : null}

      {fail && !hits ? (
        <ErrorState error={fail} title={t("listFailed")} onRetry={() => { setFail(null); setItems(null); setReload((n) => n + 1); }} compact />
      ) : shown === null ? (
        <Skeleton rows={4} />
      ) : !shown.length ? (
        hits ? (
          <EmptyState icon={<Mic />} title={t("searchEmpty")} text={t("searchEmptyText")} size="sm" />
        ) : filtered ? (
          <EmptyState icon={<Mic />} title={t("filterEmpty")} text={t("filterEmptyText")} size="sm" />
        ) : (
          <EmptyState icon={<Mic />} title={t("empty")} text={t("emptyText")} size="sm" action={{ label: t("uploadButton"), onClick: () => setUpload(true) }} />
        )
      ) : (
        <ul className="lai-rec-list" aria-busy={(stale && !hits) || undefined}>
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
        <nav className="lai-pager" aria-label={t("pages")}>
          <button type="button" className="btn btn--line btn--sm" disabled={stale || (filter.page ?? 1) <= 1} onClick={() => set({ page: (filter.page ?? 1) - 1 })}>
            {t("prev")}
          </button>
          <span>{t("pageOf", { n: filter.page ?? 1, total: pages })}</span>
          <button type="button" className="btn btn--line btn--sm" disabled={stale || (filter.page ?? 1) >= pages} onClick={() => set({ page: (filter.page ?? 1) + 1 })}>
            {t("next")}
          </button>
        </nav>
      ) : null}

      {upload ? (
        <RecordingUpload
          onClose={() => setUpload(false)}
          onDone={(r) => {
            setUpload(false);
            clearSearch();
            setQ("");
            if (r.id) setItems((xs) => [r, ...(xs ?? []).filter((x) => x.id !== r.id)]);
            setReload((n) => n + 1);
          }}
        />
      ) : null}
      {openId ? (
        <RecordingDetail
          key={openId}
          id={openId}
          reloadKey={detailKey}
          onClose={() => onOpen("")}
          onChanged={(r) => {
            if (!r) drop(openId);
            else patch(r.id, r);
          }}
        />
      ) : null}
    </div>
  );
}
