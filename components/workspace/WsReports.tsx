"use client";

import { useMemo, useState } from "react";
import { Download, Trash2 } from "lucide-react";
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
  const groups = useMemo(() => {
    const map = new Map<string, Metric[]>();
    for (const m of visible) map.set(m.section, [...(map.get(m.section) ?? []), m]);
    return [...map.entries()];
  }, [visible]);
  const chosen = useMemo(() => metrics.filter((m) => picked.includes(m.key)), [metrics, picked]);

  const toggleSection = (s: string) =>
    setPickedSections((p) => (p.includes(s) ? p.filter((x) => x !== s) : [...p, s]));
  const toggleMetric = (k: string) => setPicked((p) => (p.includes(k) ? p.filter((x) => x !== k) : [...p, k]));

  const saveTemplate = () => {
    const n = name.trim();
    if (!n || !picked.length) return;
    onSaveTemplates([...templates, { id: newId("t"), name: n, sections: pickedSections, metrics: picked, filters }]);
    setName("");
  };

  const applyTemplate = (t: Template) => {
    setPickedSections(t.sections);
    setPicked(t.metrics.filter((k) => metrics.some((m) => m.key === k)));
    onApplyFilters(t.filters);
  };

  return (
    <div className="wsq">
      <div className="wsq__main">
        <section className="wsq__sec" aria-labelledby="wsq-pick">
          <header className="wsq__h">
            <div>
              <h2 id="wsq-pick">Hisobotga nimalar kiradi</h2>
              <p>{`Tanlangan: ${picked.length} ta. Davr va filtrlar sahifa yuqorisidagi sana tugmasidan olinadi.`}</p>
            </div>
            <div className="wsq__acts">
              <button type="button" className="wsp-btn wsp-btn--quiet" onClick={() => setPicked(visible.map((m) => m.key))}>
                Hammasini belgilash
              </button>
              <button type="button" className="wsp-btn wsp-btn--quiet" onClick={() => setPicked([])} disabled={!picked.length}>
                Belgini olish
              </button>
            </div>
          </header>

          {sections.length > 1 && (
            <div className="wsq__filter" role="group" aria-label="Bo'limlar bo'yicha saralash">
              <span>Bo&apos;lim:</span>
              {sections.map((s) => (
                <button key={s} type="button" aria-pressed={pickedSections.includes(s)} onClick={() => toggleSection(s)}>
                  {s}
                </button>
              ))}
            </div>
          )}

          {groups.map(([section, list]) => (
            <fieldset key={section} className="wsq__grp">
              <legend>{section}</legend>
              <ul>
                {list.map((m) => (
                  <li key={m.key}>
                    <label>
                      <input type="checkbox" checked={picked.includes(m.key)} onChange={() => toggleMetric(m.key)} />
                      <span>{m.label}</span>
                      <b>{fmtValue(m.value, m.unit, locale)}</b>
                    </label>
                  </li>
                ))}
              </ul>
            </fieldset>
          ))}
          {!metrics.length && <p className="wsp-empty">Ko&apos;rsatkichlar hali yo&apos;q.</p>}
        </section>

        <section className="wsq__sec" aria-labelledby="wsq-prev">
          <header className="wsq__h">
            <div>
              <h2 id="wsq-prev">Ko&apos;rib chiqish</h2>
              <p>Fayl oddiy Excel (XLSX) jadvali bo&apos;ladi.</p>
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
      </div>

      <aside className="wsq__side" aria-label="Yuklab olish va shablonlar">
        <section className="wsq__box" aria-labelledby="wsq-dl">
          <h2 id="wsq-dl">Yuklab olish</h2>
          <p className="wsp-note">{picked.length ? `${picked.length} ta ko'rsatkich tayyor.` : "Avval ko'rsatkichlarni belgilang."}</p>
          <button type="button" className="wsp-btn wsp-btn--pri" disabled={busy || !picked.length} onClick={() => onExport(picked)}>
            <Download size={16} aria-hidden="true" />
            Tanlanganlarni yuklash
          </button>
          <button type="button" className="wsp-btn" disabled={busy} onClick={() => onExport(null)}>
            Hammasini yuklash
          </button>
        </section>

        <section className="wsq__box" aria-labelledby="wsq-tpl">
          <h2 id="wsq-tpl">Shablonlar</h2>
          <p className="wsp-note">Tanlov va filtrlarni saqlab qo&apos;ying, keyin bir bosishda qaytaring.</p>
          <form
            className="wsq__save"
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
            <button type="submit" className="wsp-btn" disabled={busy || !name.trim() || !picked.length}>
              Shablonni saqlash
            </button>
          </form>
          {templates.length ? (
            <ul className="wsq__tpls">
              {templates.map((t) => (
                <li key={t.id}>
                  <button type="button" className="wsq__apply" onClick={() => applyTemplate(t)}>
                    <b>{t.name}</b>
                    <small>{`${t.metrics.length} ta ko'rsatkich${t.filters.date_from ? `, ${t.filters.date_from} — ${t.filters.date_to}` : ""}`}</small>
                    <span className="sr-only">: qo&apos;llash</span>
                  </button>
                  <button
                    type="button"
                    className="wsp-icon"
                    disabled={busy}
                    onClick={() => onSaveTemplates(templates.filter((x) => x.id !== t.id))}
                    aria-label={`O'chirish: ${t.name}`}
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="wsp-empty">Hali shablon saqlanmagan.</p>
          )}
        </section>
      </aside>
    </div>
  );
}
