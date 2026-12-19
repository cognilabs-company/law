"use client";

import { useMemo, useState } from "react";
import type { Metric, Widget } from "./wsCore";

type Props = {
  metrics: Metric[];
  widgets: Widget[];
  freshKeys: Set<string>;
  onAdd: (m: Metric) => void;
  onRemove: (key: string) => void;
  onClose: () => void;
};

export default function WsChooser({ metrics, widgets, freshKeys, onAdd, onRemove, onClose }: Props) {
  const [q, setQ] = useState("");
  const used = useMemo(() => new Set(widgets.map((w) => w.metric)), [widgets]);
  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const map = new Map<string, Metric[]>();
    for (const m of metrics) {
      if (needle && !`${m.label} ${m.section}`.toLowerCase().includes(needle)) continue;
      const list = map.get(m.section) ?? [];
      list.push(m);
      map.set(m.section, list);
    }
    return [...map.entries()];
  }, [metrics, q]);

  return (
    <section className="wsp-panel wsp-chooser" aria-labelledby="wsp-chooser-t">
      <header className="wsp-panel__h">
        <div>
          <h2 id="wsp-chooser-t">Ko&apos;rsatkich qo&apos;shish</h2>
          <p>Panelga kerakli ko&apos;rsatkichlarni qo&apos;shing yoki ortiqchasini olib tashlang.</p>
        </div>
        <button type="button" className="wsp-btn wsp-btn--quiet" onClick={onClose}>
          Yopish
        </button>
      </header>
      <label className="wsp-field">
        <span>Qidirish</span>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ko'rsatkich nomi" />
      </label>
      {!groups.length && <p className="wsp-empty">Hech narsa topilmadi.</p>}
      <div className="wsp-chooser__groups">
        {groups.map(([section, list]) => (
          <div key={section} className="wsp-chooser__g">
            <h3>{section}</h3>
            <ul>
              {list.map((m) => {
                const on = used.has(m.key);
                return (
                  <li key={m.key}>
                    <span className="wsp-chooser__n">
                      {m.label}
                      {freshKeys.has(m.key) && <span className="wsp-new">Yangi</span>}
                    </span>
                    <button
                      type="button"
                      className={on ? "wsp-btn wsp-btn--quiet" : "wsp-btn"}
                      aria-pressed={on}
                      onClick={() => (on ? onRemove(m.key) : onAdd(m))}
                    >
                      {on ? "Olib tashlash" : "Qo'shish"}
                      <span className="sr-only">{`: ${m.label}`}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
