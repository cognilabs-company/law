"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, Download, FileSpreadsheet, Search, Trash2 } from "lucide-react";
import { Delta } from "./WsCharts";
import { changePct, fmtValue, newId, periodLabel, type Filters, type Metric, type Template } from "./wsCore";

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

type SortKey = "label" | "section" | "value" | "change";
type Sort = { key: SortKey; dir: 1 | -1 } | null;

const SORT_LABEL: Record<SortKey, string> = {
  label: "Ko'rsatkich",
  section: "Bo'lim",
  value: "Hozir",
  change: "O'zgarish",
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
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<Sort>(null);
  const allRef = useRef<HTMLInputElement>(null);
  const secRef = useRef<HTMLDetailsElement>(null);
  const [secOpen, setSecOpen] = useState(false);

  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = metrics.filter(
      (m) =>
        (!pickedSections.length || pickedSections.includes(m.section)) &&
        (!needle || `${m.label} ${m.section}`.toLowerCase().includes(needle)),
    );
    if (!sort) return list;
    const val = (m: Metric): string | number | null => {
      if (sort.key === "label") return m.label.toLowerCase();
      if (sort.key === "section") return m.section.toLowerCase();
      if (sort.key === "value") return m.value;
      return changePct(m.value, m.previous);
    };
    return list.slice().sort((a, b) => {
      const x = val(a);
      const y = val(b);
      if (x === null && y === null) return 0;
      if (x === null) return 1;
      if (y === null) return -1;
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
    });
  }, [metrics, pickedSections, q, sort]);

  const visibleKeys = useMemo(() => visible.map((m) => m.key), [visible]);
  const pickedVisible = visibleKeys.filter((k) => picked.includes(k)).length;
  const allOn = visibleKeys.length > 0 && pickedVisible === visibleKeys.length;

  useEffect(() => {
    if (allRef.current) allRef.current.indeterminate = pickedVisible > 0 && !allOn;
  }, [pickedVisible, allOn]);

  useEffect(() => {
    if (!secOpen) return;
    const onDown = (e: MouseEvent) => {
      if (secRef.current && !secRef.current.contains(e.target as Node)) setSecOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSecOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [secOpen]);

  const toggleSection = (s: string) =>
    setPickedSections((p) => (p.includes(s) ? p.filter((x) => x !== s) : [...p, s]));
  const toggleMetric = (k: string) => setPicked((p) => (p.includes(k) ? p.filter((x) => x !== k) : [...p, k]));
  const toggleAll = () =>
    setPicked((p) => (allOn ? p.filter((k) => !visibleKeys.includes(k)) : [...new Set([...p, ...visibleKeys])]));
  const sortBy = (key: SortKey) =>
    setSort((s) => (!s || s.key !== key ? { key, dir: 1 } : s.dir === 1 ? { key, dir: -1 } : null));
  const ariaSort = (key: SortKey) => (sort?.key === key ? (sort.dir === 1 ? "ascending" : "descending") : "none");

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

  const sortHead = (key: SortKey, cls = "") => (
    <th scope="col" className={cls} aria-sort={ariaSort(key)}>
      <button type="button" className="wsq-sort" onClick={() => sortBy(key)}>
        <span>{SORT_LABEL[key]}</span>
        {sort?.key === key ? (
          sort.dir === 1 ? <ArrowUp size={14} aria-hidden="true" /> : <ArrowDown size={14} aria-hidden="true" />
        ) : null}
      </button>
    </th>
  );

  const stats: { label: string; value: number }[] = [
    { label: "Jami ko'rsatkichlar", value: metrics.length },
    { label: "Bo'limlar", value: sections.length },
    { label: "Tanlangan", value: picked.length },
    { label: "Saqlangan shablonlar", value: templates.length },
  ];

  return (
    <div className="wsq">
      <div className="wsq__main">
        <dl className="wsq-stats">
          {stats.map((s) => (
            <div key={s.label}>
              <dt>{s.label}</dt>
              <dd>{s.value}</dd>
            </div>
          ))}
        </dl>

        <section className="wsp-box" aria-labelledby="wsq-pick">
          <header className="wsp-box__h">
            <div>
              <h2 id="wsq-pick">Hisobotga kiradigan ko&apos;rsatkichlar</h2>
              <p>Kerakli qatorlarni belgilang. Qiymatlar yuqoridagi «Davr» tanloviga ko&apos;ra ko&apos;rsatiladi.</p>
            </div>
          </header>

          <div className="wsq-tools">
            <label className="wsq-find">
              <span className="sr-only">Ko&apos;rsatkichni qidirish</span>
              <Search size={16} aria-hidden="true" />
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ko'rsatkich nomi bo'yicha qidirish" />
            </label>
            {sections.length > 1 && (
              <details className="wsq-sec" ref={secRef} open={secOpen} onToggle={(e) => setSecOpen(e.currentTarget.open)}>
                <summary>
                  <span>{pickedSections.length ? `Bo'lim: ${pickedSections.length} ta` : "Barcha bo'limlar"}</span>
                  <ChevronDown size={16} aria-hidden="true" />
                </summary>
                <div className="wsx-pop wsq-sec__pop">
                  <fieldset>
                    <legend className="sr-only">Bo&apos;limlar bo&apos;yicha saralash</legend>
                    {sections.map((s) => (
                      <label key={s}>
                        <input type="checkbox" checked={pickedSections.includes(s)} onChange={() => toggleSection(s)} />
                        <span>{s}</span>
                      </label>
                    ))}
                  </fieldset>
                  {pickedSections.length > 0 && (
                    <button type="button" className="wsp-link" onClick={() => setPickedSections([])}>
                      Tozalash
                    </button>
                  )}
                </div>
              </details>
            )}
          </div>

          {visible.length ? (
            <div className="wsp-tablewrap">
              <table className="wsp-table wsq-table">
                <caption className="sr-only">Hisobotga kiradigan ko&apos;rsatkichlar</caption>
                <thead>
                  <tr>
                    <th scope="col" className="wsq-table__c">
                      <input
                        ref={allRef}
                        type="checkbox"
                        checked={allOn}
                        onChange={toggleAll}
                        aria-label="Ko'rinib turganlarning hammasini belgilash"
                      />
                    </th>
                    {sortHead("label")}
                    {sortHead("section", "wsq-hide")}
                    {sortHead("value", "is-num")}
                    <th scope="col" className="is-num wsq-hide">Oldin</th>
                    {sortHead("change", "is-num")}
                  </tr>
                </thead>
                <tbody>
                  {visible.map((m) => {
                    const on = picked.includes(m.key);
                    return (
                      <tr key={m.key} data-on={on || undefined}>
                        <td className="wsq-table__c">
                          <input
                            id={`wsq-m-${m.key}`}
                            type="checkbox"
                            checked={on}
                            onChange={() => toggleMetric(m.key)}
                            aria-label={`Belgilash: ${m.label}`}
                          />
                        </td>
                        <th scope="row">
                          <label htmlFor={`wsq-m-${m.key}`}>{m.label}</label>
                        </th>
                        <td className="wsq-hide wsq-table__s">{m.section}</td>
                        <td className="is-num">{fmtValue(m.value, m.unit, locale)}</td>
                        <td className="is-num wsq-hide wsq-table__s">{fmtValue(m.previous, m.unit, locale)}</td>
                        <td className="is-num">
                          <Delta value={m.value} previous={m.previous} locale={locale} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="wsp-empty">{metrics.length ? "Qidiruv bo'yicha ko'rsatkich topilmadi." : "Ko'rsatkichlar hali yo'q."}</p>
          )}

          <footer className="wsp-box__f">
            <span>{`Ko'rinib turgan: ${visible.length} ta, belgilangan: ${picked.length} ta`}</span>
            {picked.length > 0 && (
              <button type="button" className="wsp-link" onClick={() => setPicked([])}>
                Belgilarni olib tashlash
              </button>
            )}
          </footer>
        </section>
      </div>

      <aside className="wsq__side" aria-label="Yuklab olish va shablonlar">
        <section className="wsp-box" aria-labelledby="wsq-dl">
          <h2 id="wsq-dl" className="wsp-box__t">
            <FileSpreadsheet size={18} aria-hidden="true" />
            Yuklab olish
          </h2>
          <dl className="wsq-sum">
            <div>
              <dt>Davr</dt>
              <dd>{periodLabel(filters)}</dd>
            </div>
            <div>
              <dt>Ko&apos;rsatkichlar</dt>
              <dd>{picked.length ? `${picked.length} ta tanlangan` : "Hali tanlanmagan"}</dd>
            </div>
            <div>
              <dt>Fayl turi</dt>
              <dd>Excel (XLSX)</dd>
            </div>
          </dl>
          <button type="button" className="wsp-btn wsp-btn--pri" disabled={busy || !picked.length} onClick={() => onExport(picked)}>
            <Download size={16} aria-hidden="true" />
            Tanlanganlarni yuklash
          </button>
          <button type="button" className="wsp-btn" disabled={busy || !metrics.length} onClick={() => onExport(null)}>
            Hammasini yuklash
          </button>
        </section>

        <section className="wsp-box" aria-labelledby="wsq-tpl">
          <h2 id="wsq-tpl" className="wsp-box__t">
            Shablonlar
          </h2>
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
