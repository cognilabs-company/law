"use client";

import { useMemo, useState } from "react";
import { Delta } from "./WsCharts";
import { fmtValue, newId, type Filters, type Metric, type Template } from "./wsCore";

type Props = {
  metrics: Metric[];
  filters: Filters;
  locale: string;
  templates: Template[];
  busy: boolean;
  onExport: (keys: string[] | null) => void;
  onSaveTemplates: (next: Template[]) => void;
  onApplyFilters: (f: Filters) => void;
};

export default function WsReports({
  metrics,
  filters,
  locale,
  templates,
  busy,
  onExport,
  onSaveTemplates,
  onApplyFilters,
}: Props) {
  const sections = useMemo(() => [...new Set(metrics.map((m) => m.section))], [metrics]);
  const [pickedSections, setPickedSections] = useState<string[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [name, setName] = useState("");

  const visible = useMemo(
    () => (pickedSections.length ? metrics.filter((m) => pickedSections.includes(m.section)) : metrics),
    [metrics, pickedSections],
  );
  const chosen = useMemo(() => metrics.filter((m) => picked.includes(m.key)), [metrics, picked]);

  const toggleSection = (s: string) => {
    const next = pickedSections.includes(s) ? pickedSections.filter((x) => x !== s) : [...pickedSections, s];
    setPickedSections(next);
  };
  const toggleMetric = (k: string) =>
    setPicked((p) => (p.includes(k) ? p.filter((x) => x !== k) : [...p, k]));

  const saveTemplate = () => {
    const n = name.trim();
    if (!n || !picked.length) return;
    const tpl: Template = { id: newId("t"), name: n, sections: pickedSections, metrics: picked, filters };
    onSaveTemplates([...templates, tpl]);
    setName("");
  };

  const applyTemplate = (t: Template) => {
    setPickedSections(t.sections);
    setPicked(t.metrics.filter((k) => metrics.some((m) => m.key === k)));
    onApplyFilters(t.filters);
  };

  return (
    <div className="wsp-reports">
      <section className="wsp-panel" aria-labelledby="wsp-rep-sec">
        <header className="wsp-panel__h">
          <div>
            <h2 id="wsp-rep-sec">1. Bo&apos;limlarni tanlang</h2>
            <p>Hech narsa tanlanmasa, barcha bo&apos;limlar ko&apos;rsatiladi.</p>
          </div>
        </header>
        <div className="wsp-chips" role="group" aria-label="Bo'limlar">
          {sections.map((s) => (
            <button key={s} type="button" aria-pressed={pickedSections.includes(s)} onClick={() => toggleSection(s)}>
              {s}
            </button>
          ))}
          {!sections.length && <p className="wsp-empty">Bo&apos;limlar hali yo&apos;q.</p>}
        </div>
      </section>

      <section className="wsp-panel" aria-labelledby="wsp-rep-met">
        <header className="wsp-panel__h">
          <div>
            <h2 id="wsp-rep-met">2. Ko&apos;rsatkichlarni tanlang</h2>
            <p>{`Tanlangan: ${picked.length} ta. Davr va filtrlar yuqoridagi paneldan olinadi.`}</p>
          </div>
          <div className="wsp-panel__acts">
            <button type="button" className="wsp-btn wsp-btn--quiet" onClick={() => setPicked(visible.map((m) => m.key))}>
              Hammasini belgilash
            </button>
            <button type="button" className="wsp-btn wsp-btn--quiet" onClick={() => setPicked([])} disabled={!picked.length}>
              Belgini olish
            </button>
          </div>
        </header>
        <ul className="wsp-checks">
          {visible.map((m) => (
            <li key={m.key}>
              <label>
                <input type="checkbox" checked={picked.includes(m.key)} onChange={() => toggleMetric(m.key)} />
                <span>
                  {m.label}
                  <small>{m.section}</small>
                </span>
              </label>
            </li>
          ))}
        </ul>
        {!visible.length && <p className="wsp-empty">Bu bo&apos;limda ko&apos;rsatkich yo&apos;q.</p>}
      </section>

      <section className="wsp-panel" aria-labelledby="wsp-rep-prev">
        <header className="wsp-panel__h">
          <div>
            <h2 id="wsp-rep-prev">3. Ko&apos;rib chiqing va yuklab oling</h2>
            <p>Fayl oddiy Excel (XLSX) jadvali bo&apos;ladi.</p>
          </div>
          <div className="wsp-panel__acts">
            <button
              type="button"
              className="wsp-btn wsp-btn--pri"
              disabled={busy || !picked.length}
              onClick={() => onExport(picked)}
            >
              Tanlanganlarni yuklash
            </button>
            <button type="button" className="wsp-btn" disabled={busy} onClick={() => onExport(null)}>
              Hammasini yuklash
            </button>
          </div>
        </header>
        {chosen.length ? (
          <div className="wsp-tablewrap">
            <table className="wsp-table">
              <caption className="sr-only">Tanlangan ko&apos;rsatkichlar</caption>
              <thead>
                <tr>
                  <th scope="col">Ko&apos;rsatkich</th>
                  <th scope="col" className="is-num">Hozir</th>
                  <th scope="col" className="is-num">Oldin</th>
                  <th scope="col" className="is-num">O&apos;zgarish</th>
                </tr>
              </thead>
              <tbody>
                {chosen.map((m) => (
                  <tr key={m.key}>
                    <th scope="row">{m.label}</th>
                    <td className="is-num">{fmtValue(m.value, m.unit, locale)}</td>
                    <td className="is-num">{fmtValue(m.previous, m.unit, locale)}</td>
                    <td className="is-num">
                      <Delta value={m.value} previous={m.previous} locale={locale} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="wsp-empty">Ko&apos;rib chiqish uchun yuqorida ko&apos;rsatkichlarni belgilang.</p>
        )}
      </section>

      <section className="wsp-panel" aria-labelledby="wsp-rep-tpl">
        <header className="wsp-panel__h">
          <div>
            <h2 id="wsp-rep-tpl">Saqlangan hisobot shablonlari</h2>
            <p>Tanlov va filtrlarni saqlab qo&apos;ying, keyin bir bosishda qaytaring.</p>
          </div>
        </header>
        <form
          className="wsp-inline"
          onSubmit={(e) => {
            e.preventDefault();
            saveTemplate();
          }}
        >
          <label className="wsp-field">
            <span>Shablon nomi</span>
            <input
              type="text"
              value={name}
              maxLength={80}
              onChange={(e) => setName(e.target.value)}
              placeholder="Masalan, Haftalik hisobot"
            />
          </label>
          <button type="submit" className="wsp-btn wsp-btn--pri" disabled={busy || !name.trim() || !picked.length}>
            Shablonni saqlash
          </button>
        </form>
        {!picked.length && <p className="wsp-note">Saqlash uchun avval ko&apos;rsatkichlarni belgilang.</p>}
        {templates.length ? (
          <ul className="wsp-tpls">
            {templates.map((t) => (
              <li key={t.id}>
                <div>
                  <b>{t.name}</b>
                  <small>{`${t.metrics.length} ta ko'rsatkich${t.filters.date_from ? `, ${t.filters.date_from} — ${t.filters.date_to}` : ""}`}</small>
                </div>
                <div className="wsp-panel__acts">
                  <button type="button" className="wsp-btn" onClick={() => applyTemplate(t)}>
                    Qo&apos;llash
                  </button>
                  <button
                    type="button"
                    className="wsp-btn wsp-btn--danger"
                    disabled={busy}
                    onClick={() => onSaveTemplates(templates.filter((x) => x.id !== t.id))}
                  >
                    O&apos;chirish
                    <span className="sr-only">{`: ${t.name}`}</span>
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="wsp-empty">Hali shablon saqlanmagan.</p>
        )}
      </section>
    </div>
  );
}
