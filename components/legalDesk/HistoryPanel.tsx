"use client";

import { useMemo, useState } from "react";
import { parseServerTime } from "@/lib/http";
import type { Copy } from "./copy";
import { collapseDiff, diffLines, type LegalDoc, type Status, type Version } from "./model";

type Source = { key: string; label: string; body: string };

export function fmtDate(v: string, locale: string): string {
  const t = parseServerTime(v);
  if (!Number.isFinite(t)) return "";
  try {
    return new Intl.DateTimeFormat(locale === "uz" ? "uz-UZ" : locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(t));
  } catch {
    return new Date(t).toLocaleString();
  }
}

export default function HistoryPanel({
  doc,
  draftBody,
  dirty,
  serverBody,
  serverRevision,
  from,
  to,
  onFrom,
  onTo,
  locale,
  t,
  busy,
  canRestore,
  onRestore,
}: {
  doc: LegalDoc;
  draftBody: string;
  dirty: boolean;
  serverBody: string | null;
  serverRevision: number;
  from: string | null;
  to: string | null;
  onFrom: (k: string) => void;
  onTo: (k: string) => void;
  locale: string;
  t: Copy;
  busy: boolean;
  canRestore: boolean;
  onRestore: (v: Version) => void;
}) {
  const [changesOnly, setChangesOnly] = useState(true);

  const sources = useMemo<Source[]>(() => {
    const list: Source[] = [{ key: "saved", label: t.srcSaved(doc.revision), body: doc.body }];
    if (dirty) list.push({ key: "draft", label: t.srcDraft, body: draftBody });
    if (serverBody !== null) list.push({ key: "server", label: t.srcServer(serverRevision), body: serverBody });
    for (const v of doc.versions) {
      list.push({ key: `v${v.revision}`, label: `${t.versionN(v.revision)} · ${fmtDate(v.createdAt, locale)}`.replace(/ · $/, ""), body: v.body });
    }
    return list;
  }, [doc, dirty, draftBody, serverBody, serverRevision, locale, t]);

  const byKey = (k: string | null) => sources.find((s) => s.key === k);
  const defaultTo = serverBody !== null ? "draft" : dirty ? "draft" : "saved";
  const defaultFrom = serverBody !== null ? "server" : doc.versions.length > 1 ? `v${doc.versions[1].revision}` : doc.versions[0] ? `v${doc.versions[0].revision}` : "saved";
  const a = byKey(from) ?? byKey(defaultFrom) ?? sources[0];
  const b = byKey(to) ?? byKey(defaultTo) ?? sources[0];

  const rows = useMemo(() => diffLines(a.body, b.body), [a.body, b.body]);
  const added = rows.filter((r) => r.type === "add").length;
  const removed = rows.filter((r) => r.type === "del").length;
  const same = added === 0 && removed === 0;
  const items = useMemo(() => (changesOnly ? collapseDiff(rows) : rows.map((row) => ({ row }))), [rows, changesOnly]);

  const statusLabel = (s: string) => t.statuses[s as Status] ?? s;

  return (
    <div className="ld-hist">
      <section className="ld-hist__list" aria-label={t.versions(doc.versions.length)}>
        <h3 className="ld-h3">{t.versions(doc.versions.length)}</h3>
        {doc.versions.length === 0 ? (
          <p className="ld-muted">{t.noVersions}</p>
        ) : (
          <ol className="ld-tl">
            {doc.versions.map((v) => {
              const key = `v${v.revision}`;
              const active = a.key === key || b.key === key;
              return (
                <li key={`${v.revision}-${v.createdAt}`} className={`ld-tl__i${active ? " is-on" : ""}`}>
                  <div className="ld-tl__top">
                    <b>{t.versionN(v.revision)}</b>
                    {v.restoredFrom ? ` ← ${t.versionN(v.restoredFrom)}` : ""}
                    {v.status && <span className={`ld-pill ld-pill--${v.status}`}>{statusLabel(v.status)}</span>}
                  </div>
                  <p className="ld-tl__meta">
                    {fmtDate(v.createdAt, locale)}
                    {v.author ? ` · ${t.by}: ${v.author}` : ""}
                  </p>
                  {v.title && <p className="ld-tl__title">{v.title}</p>}
                  <div className="ld-tl__row">
                    <button
                      type="button"
                      className="ld-link"
                      onClick={() => {
                        onFrom(key);
                        onTo(dirty ? "draft" : "saved");
                      }}
                    >
                      {t.compareWithCurrent}
                    </button>
                    {canRestore && v.revision < doc.revision && (
                      <button type="button" className="ld-link" disabled={busy} onClick={() => onRestore(v)}>
                        {t.restore}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>

      <section className="ld-hist__diff" aria-label={t.tabHistory}>
        <div className="ld-cmp">
          <label className="ld-field">
            <span>{t.compareFrom}</span>
            <select value={a.key} onChange={(e) => onFrom(e.target.value)}>
              {sources.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <label className="ld-field">
            <span>{t.compareTo}</span>
            <select value={b.key} onChange={(e) => onTo(e.target.value)}>
              {sources.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="ld-cmp__bar">
          <p className="ld-cmp__sum" aria-live="polite">
            {same ? t.identical : t.changes(added, removed)}
          </p>
          {!same && (
            <button type="button" className="ld-link" aria-pressed={changesOnly} onClick={() => setChangesOnly((v) => !v)}>
              {changesOnly ? t.showAllLines : t.onlyChanges}
            </button>
          )}
        </div>
        {!same && (
          <div className="ld-diff" role="table" aria-label={t.tabHistory}>
            {items.map((it, i) =>
              "gap" in it ? (
                <div key={`g${i}`} className="ld-diff__gap" role="row">
                  {t.hiddenLines(it.gap)}
                </div>
              ) : (
                <div key={`r${i}`} className={`ld-diff__row ld-diff__row--${it.row.type}`} role="row">
                  <span className="ld-diff__no" aria-hidden>
                    {it.row.a ?? ""}
                  </span>
                  <span className="ld-diff__no" aria-hidden>
                    {it.row.b ?? ""}
                  </span>
                  <span className="ld-diff__mark">
                    <span aria-hidden>{it.row.type === "add" ? "+" : it.row.type === "del" ? "−" : ""}</span>
                    {it.row.type !== "eq" && <span className="ld-sr">{it.row.type === "add" ? t.added : t.removed}</span>}
                  </span>
                  <span className="ld-diff__txt">{it.row.text === "" ? <i>{t.emptyLine}</i> : it.row.text}</span>
                </div>
              ),
            )}
          </div>
        )}
      </section>
    </div>
  );
}
