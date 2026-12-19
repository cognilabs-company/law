"use client";

import { useEffect, useRef, useState } from "react";
import { GripVertical, Maximize2 } from "lucide-react";
import {
  COLORS,
  KIND_LABEL,
  SIZE_LABEL,
  type DetailMode,
  type Metric,
  type Widget,
  type WidgetKind,
  type WidgetSize,
} from "./wsCore";
import { MetricView } from "./WsCharts";

type Props = {
  widgets: Widget[];
  metrics: Map<string, Metric>;
  editing: boolean;
  locale: string;
  freshKeys: Set<string>;
  onOpen: (w: Widget) => void;
  onChange: (next: Widget[]) => void;
};

export default function WsGrid({ widgets, metrics, editing, locale, freshKeys, onOpen, onChange }: Props) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const focusId = useRef<string | null>(null);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const id = focusId.current;
    if (!id || !root.current) return;
    focusId.current = null;
    const el = root.current.querySelector<HTMLElement>(`[data-handle="${CSS.escape(id)}"]`);
    el?.focus();
  }, [widgets]);

  const move = (from: number, to: number, announce = true) => {
    if (from === to || to < 0 || to >= widgets.length) return;
    const next = widgets.slice();
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    focusId.current = item.id;
    onChange(next);
    if (announce) {
      const m = metrics.get(item.metric);
      setNote(`${m?.label ?? "Kartochka"}: ${to + 1}-o'rin, jami ${widgets.length} ta`);
    }
  };

  const patch = (id: string, p: Partial<Widget>) => onChange(widgets.map((w) => (w.id === id ? { ...w, ...p } : w)));
  const remove = (id: string) => {
    const m = metrics.get(widgets.find((w) => w.id === id)?.metric ?? "");
    onChange(widgets.filter((w) => w.id !== id));
    setNote(`${m?.label ?? "Kartochka"} olib tashlandi`);
  };

  if (!widgets.length) {
    return (
      <div className="wsp-blank">
        <p className="wsp-blank__t">Boshqaruv panelida hali kartochka yo&apos;q</p>
        <p>
          {editing
            ? "«Ko'rsatkich qo'shish» tugmasi orqali kerakli ma'lumotlarni tanlang."
            : "«Sozlash» tugmasini bosib, kerakli ko'rsatkichlarni qo'shing."}
        </p>
      </div>
    );
  }

  return (
    <div ref={root}>
      <p className="sr-only" role="status" aria-live="polite">
        {note}
      </p>
      <ul className="wsp-grid" data-editing={editing || undefined}>
        {widgets.map((w, i) => {
          const m = metrics.get(w.metric);
          const fresh = freshKeys.has(w.metric);
          const limit = w.size === "l" ? 10 : w.size === "m" ? 6 : 4;
          return (
            <li
              key={w.id}
              className="wsp-card"
              data-size={w.size}
              data-c={w.color}
              data-drag={dragId === w.id || undefined}
              data-over={overId === w.id && dragId !== w.id ? "" : undefined}
              draggable={editing}
              onDragStart={(e) => {
                if (!editing) return;
                setDragId(w.id);
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", w.id);
              }}
              onDragOver={(e) => {
                if (!editing || !dragId) return;
                e.preventDefault();
                setOverId(w.id);
              }}
              onDrop={(e) => {
                if (!editing || !dragId) return;
                e.preventDefault();
                const from = widgets.findIndex((x) => x.id === dragId);
                move(from, i, true);
                setDragId(null);
                setOverId(null);
              }}
              onDragEnd={() => {
                setDragId(null);
                setOverId(null);
              }}
            >
              <header className="wsp-card__h">
                {editing && (
                  <button
                    type="button"
                    className="wsp-icon wsp-handle"
                    data-handle={w.id}
                    aria-label={`${m?.label ?? "Kartochka"}: o'rnini o'zgartirish. Strelka tugmalari bilan suring`}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
                        e.preventDefault();
                        move(i, i - 1);
                      } else if (e.key === "ArrowRight" || e.key === "ArrowDown") {
                        e.preventDefault();
                        move(i, i + 1);
                      } else if (e.key === "Home") {
                        e.preventDefault();
                        move(i, 0);
                      } else if (e.key === "End") {
                        e.preventDefault();
                        move(i, widgets.length - 1);
                      }
                    }}
                  >
                    <GripVertical size={16} aria-hidden="true" />
                  </button>
                )}
                <div className="wsp-card__tt">
                  <h3>{m?.label ?? "Ko'rsatkich topilmadi"}</h3>
                  {m && <span className="wsp-card__sec">{m.section}</span>}
                </div>
                {fresh && <span className="wsp-new">Yangi</span>}
                {!editing && m && (
                  <button
                    type="button"
                    className="wsp-icon"
                    onClick={() => onOpen(w)}
                    aria-label={`${m.label}: batafsil ko'rish`}
                    title="Batafsil"
                  >
                    <Maximize2 size={15} aria-hidden="true" />
                  </button>
                )}
              </header>
              <div
                className="wsp-card__b"
                data-click={!editing && m ? "" : undefined}
                onClick={() => {
                  if (!editing && m && !window.getSelection()?.toString()) onOpen(w);
                }}
              >
                {m ? (
                  <MetricView metric={m} kind={w.kind} locale={locale} limit={limit} />
                ) : (
                  <p className="wsp-empty">Bu ko&apos;rsatkich endi mavjud emas. Uni olib tashlashingiz mumkin.</p>
                )}
              </div>
              {editing && (
                <footer className="wsp-card__tools">
                  <label>
                    <span>Ko&apos;rinishi</span>
                    <select value={w.kind} onChange={(e) => patch(w.id, { kind: e.target.value as WidgetKind })}>
                      {(Object.keys(KIND_LABEL) as WidgetKind[]).map((k) => (
                        <option key={k} value={k}>
                          {KIND_LABEL[k]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>O&apos;lchami</span>
                    <select value={w.size} onChange={(e) => patch(w.id, { size: e.target.value as WidgetSize })}>
                      {(Object.keys(SIZE_LABEL) as WidgetSize[]).map((k) => (
                        <option key={k} value={k}>
                          {SIZE_LABEL[k]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>Bosganda</span>
                    <select value={w.detail} onChange={(e) => patch(w.id, { detail: e.target.value as DetailMode })}>
                      <option value="table">Jadval ochilsin</option>
                      <option value="bars">Diagramma ochilsin</option>
                    </select>
                  </label>
                  <fieldset className="wsp-swatches">
                    <legend>Rangi</legend>
                    {COLORS.map((c) => (
                      <label key={c.id} className="wsp-swatch" data-c={c.id} title={c.label}>
                        <input
                          type="radio"
                          name={`color-${w.id}`}
                          checked={w.color === c.id}
                          onChange={() => patch(w.id, { color: c.id })}
                        />
                        <span className="sr-only">{c.label}</span>
                        <i aria-hidden="true" />
                      </label>
                    ))}
                  </fieldset>
                  <div className="wsp-card__row">
                    <button type="button" className="wsp-btn wsp-btn--quiet" onClick={() => move(i, i - 1)} disabled={i === 0}>
                      Oldinga
                    </button>
                    <button
                      type="button"
                      className="wsp-btn wsp-btn--quiet"
                      onClick={() => move(i, i + 1)}
                      disabled={i === widgets.length - 1}
                    >
                      Keyinga
                    </button>
                    <button type="button" className="wsp-btn wsp-btn--danger" onClick={() => remove(w.id)}>
                      Olib tashlash
                    </button>
                  </div>
                </footer>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
