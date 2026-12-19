"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { DataTable, Delta, MetricView } from "./WsCharts";
import { fmtValue, type DetailMode, type Metric } from "./wsCore";

type Props = {
  metric: Metric;
  initial: DetailMode;
  locale: string;
  busy: boolean;
  onClose: () => void;
  onExport: (key: string) => void;
  onRequest: (m: Metric) => void;
};

export default function WsDetail({ metric, initial, locale, busy, onClose, onExport, onRequest }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<DetailMode>(initial);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!el.open) el.showModal();
    return () => {
      if (el.open) el.close();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className="wsp-dialog"
      aria-labelledby="wsp-detail-t"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) ref.current?.close();
      }}
    >
      <div className="wsp-dialog__in">
        <header className="wsp-dialog__h">
          <div>
            <p className="wsp-eyebrow">{metric.section}</p>
            <h2 id="wsp-detail-t">{metric.label}</h2>
          </div>
          <button type="button" className="wsp-icon" onClick={() => ref.current?.close()} aria-label="Yopish">
            <X size={18} aria-hidden="true" />
          </button>
        </header>
        <div className="wsp-dialog__sum">
          <p className="wsp-kpi__v">{fmtValue(metric.value, metric.unit, locale)}</p>
          <p className="wsp-kpi__c">
            <Delta value={metric.value} previous={metric.previous} locale={locale} />
            <span className="wsp-kpi__p">{`Oldingi davr: ${fmtValue(metric.previous, metric.unit, locale)}`}</span>
          </p>
        </div>
        <div className="wsp-seg" role="group" aria-label="Batafsil ko'rinish">
          <button type="button" aria-pressed={mode === "table"} onClick={() => setMode("table")}>
            Jadval
          </button>
          <button type="button" aria-pressed={mode === "bars"} onClick={() => setMode("bars")}>
            Diagramma
          </button>
        </div>
        <div className="wsp-dialog__body">
          {mode === "table" ? (
            <DataTable metric={metric} locale={locale} limit={200} />
          ) : (
            <MetricView metric={metric} kind="bars" locale={locale} limit={200} />
          )}
        </div>
        <footer className="wsp-dialog__f">
          <button type="button" className="wsp-btn" onClick={() => onExport(metric.key)} disabled={busy}>
            Excel (XLSX) yuklab olish
          </button>
          <button
            type="button"
            className="wsp-btn wsp-btn--quiet"
            onClick={() => {
              ref.current?.close();
              onRequest(metric);
            }}
          >
            Dasturchiga o&apos;zgartirish so&apos;rash
          </button>
        </footer>
      </div>
    </dialog>
  );
}
