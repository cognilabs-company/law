"use client";

import "./lawyerAi.css";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowLeft, Copy, FileText, Pencil, Plus, Search, Trash2, Wand2 } from "lucide-react";
import Select from "@/components/Select";
import Modal from "@/components/admin/Modal";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState, ErrorState, Skeleton } from "@/components/portal/DataState";
import { notify } from "@/lib/toast";
import {
  CUSTOM_TEMPLATE_LIMIT,
  createCustomTemplate,
  deleteCustomTemplate,
  listTemplates,
  renderTemplate,
  updateCustomTemplate,
  type Rendered,
  type ReplyOptions,
  type ReplyTemplate,
} from "@/lib/lawyerAi/api";
import { noteLaiError } from "@/lib/lawyerAi/gate";
import { replyOptions, useLaiOwner } from "@/lib/lawyerAi/useLai";
import { unknownVariables, unresolvedPlaceholders } from "@/lib/lawyerAi/text";
import { Pills, PhText, useLaiErrorText, useOptionLabel } from "./bits";

const LANGS = ["uz", "ru", "en"];

// Reply templates: the 42-template library (uz/ru/en, 8 categories) plus
// the lawyer's own (up to 200). Filter, search, fill the variables and
// render; own templates are created, edited and deleted here.
export default function TemplatesPanel(): ReactElement {
  const t = useTranslations("lawyerAi.tpl");
  const owner = useLaiOwner();
  const catLabel = useOptionLabel("categories");
  const langLabel = useOptionLabel("languages");
  const errText = useLaiErrorText();
  const tv = useOptionLabel("variables");
  const [opts, setOpts] = useState<ReplyOptions | null>(null);
  const varName = (k: string) => tv(k, opts?.variables.find((v) => v.key === k)?.label);
  const [category, setCategory] = useState("");
  const [language, setLanguage] = useState("");
  const [q, setQ] = useState("");
  const [items, setItems] = useState<ReplyTemplate[] | null>(null);
  const [fail, setFail] = useState<unknown>(null);
  const [reload, setReload] = useState(0);
  const [pick, setPick] = useState("");
  const [edit, setEdit] = useState<ReplyTemplate | "new" | null>(null);
  // How many own templates there are in all (the list may be filtered).
  const [own, setOwn] = useState<number | null>(null);
  const [stale, setStale] = useState(false);
  const split = useRef<HTMLDivElement>(null);

  // Asked again with the list when it failed: without the options an own
  // template has no category or variables to choose from.
  const noOpts = !opts;
  useEffect(() => {
    if (!noOpts) return;
    let alive = true;
    replyOptions(owner).then((o) => alive && setOpts(o)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [owner, reload, noOpts]);

  useEffect(() => {
    let alive = true;
    listTemplates({ category, language })
      .then((x) => {
        if (!alive) return;
        setItems(x);
        setFail(null);
        setStale(false);
        if (!category && !language) setOwn(x.filter((i) => i.custom).length);
      })
      .catch((e) => {
        if (!alive) return;
        if (noteLaiError("replies", e)) return;
        setFail(e);
        setStale(false);
      });
    return () => {
      alive = false;
    };
  }, [category, language, reload]);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    // An own template is found by the names of its fields as they are shown.
    const words = (x: ReplyTemplate) => x.body.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_m, k: string) => varName(k));
    return (items ?? []).filter((x) => !s || `${x.title} ${words(x)} ${x.category ? catLabel(x.category) : ""}`.toLowerCase().includes(s));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, q, opts]);
  const chosen = shown.find((x) => x.key === pick) ?? null;
  const langs = opts?.languages.length ? opts.languages.map((l) => l.key) : LANGS;

  // In a narrow body the chosen template takes the list's place: its top (or
  // the row it came from) is brought into view.
  const stacked = () => !!split.current && getComputedStyle(split.current).getPropertyValue("--lai-stacked").trim() === "1";
  function choose(key: string) {
    setPick(key);
    if (stacked()) requestAnimationFrame(() => split.current?.scrollIntoView({ block: "start" }));
  }
  function back() {
    const key = pick;
    setPick("");
    requestAnimationFrame(() => {
      const row = [...(split.current?.querySelectorAll<HTMLElement>(".lai-tpl") ?? [])].find((el) => el.dataset.key === key);
      row?.scrollIntoView({ block: "center" });
      row?.focus({ preventScroll: true });
    });
  }
  const filter = (now: string, set: (v: string) => void) => (v: string) => {
    if (v === now) return;
    set(v);
    setStale(true);
  };
  const retry = () => {
    setFail(null);
    setItems(null);
    setReload((n) => n + 1);
  };

  async function remove(x: ReplyTemplate) {
    const ok = await confirmDialog({ title: t("deleteTitle"), text: x.title, tone: "danger", confirmLabel: t("delete") });
    if (!ok) return;
    try {
      await deleteCustomTemplate(x.id);
      notify.success(t("deleted"));
      setPick("");
      setOwn((n) => (n === null ? n : Math.max(0, n - 1)));
      setReload((n) => n + 1);
    } catch (e) {
      if (!noteLaiError("replies", e)) notify.error(errText(e));
    }
  }

  return (
    <div className="lx-card lai-card lai-tpls" data-ai-id="lawyer-ai.templates">
      <div className="lai-bar lai-bar--tpl">
        <label className="lai-bar__q">
          <Search aria-hidden />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("search")} aria-label={t("search")} />
        </label>
        <div className="lai-bar__sel">
          <Select
            value={category}
            onChange={filter(category, setCategory)}
            ariaLabel={t("category")}
            options={[{ value: "", label: t("allCategories") }, ...(opts?.categories ?? []).map((c) => ({ value: c.key, label: catLabel(c.key, c.label) }))]}
          />
        </div>
        <div className="lai-bar__sel">
          <Select value={language} onChange={filter(language, setLanguage)} ariaLabel={t("language")} options={[{ value: "", label: t("allLanguages") }, ...langs.map((k) => ({ value: k, label: langLabel(k, opts?.languages.find((l) => l.key === k)?.label) }))]} />
        </div>
        <button type="button" className="btn btn--pri btn--sm lai-bar__new" onClick={() => setEdit("new")} disabled={(own ?? 0) >= CUSTOM_TEMPLATE_LIMIT || !opts}>
          <Plus aria-hidden />
          {t("new")}
        </button>
        {own !== null ? <small className="lai-bar__count">{own >= CUSTOM_TEMPLATE_LIMIT ? t("ownFull", { max: CUSTOM_TEMPLATE_LIMIT }) : t("ownCount", { n: own, max: CUSTOM_TEMPLATE_LIMIT })}</small> : null}
      </div>

      {fail ? (
        <ErrorState error={fail} title={t("loadFailed")} onRetry={retry} compact />
      ) : items === null ? (
        <Skeleton rows={4} />
      ) : !shown.length ? (
        <EmptyState
          icon={<FileText />}
          title={t("empty")}
          text={q.trim() || category || language ? t("emptyFiltered") : undefined}
          size="sm"
          action={q.trim() || category || language ? { label: t("clearFilters"), onClick: () => { setQ(""); filter(category, setCategory)(""); filter(language, setLanguage)(""); } } : undefined}
        />
      ) : (
        <div ref={split} className="lai-split" data-picked={chosen ? "" : undefined} aria-busy={stale || undefined}>
          <ul className="lai-tpl-list" aria-label={t("listLabel")}>
            {shown.map((x) => (
              <li key={x.key}>
                <button type="button" className="lai-tpl" data-key={x.key} aria-pressed={pick === x.key} onClick={() => choose(x.key)}>
                  <span className="lai-tpl__h">
                    <b>{x.title || t("untitled")}</b>
                    {x.custom ? <em className="lai-tag lai-tag--own">{t("own")}</em> : null}
                  </span>
                  <span className="lai-tpl__tags">
                    {x.category ? <em className="lai-tag">{catLabel(x.category, opts?.categories.find((c) => c.key === x.category)?.label)}</em> : null}
                    {x.language ? <em className="lai-tag">{langLabel(x.language, opts?.languages.find((l) => l.key === x.language)?.label)}</em> : null}
                  </span>
                  <small>
                    <PhText text={x.body} label={varName} />
                  </small>
                </button>
              </li>
            ))}
          </ul>
          <div className="lai-pane">
            {chosen ? (
              <TemplateRender key={`${chosen.key}|${chosen.body}`} tpl={chosen} varName={varName} onBack={back} onEdit={() => setEdit(chosen)} onDelete={() => void remove(chosen)} />
            ) : (
              <div className="lai-pane__empty">
                <Wand2 aria-hidden />
                <p>{t("pickOne")}</p>
              </div>
            )}
          </div>
        </div>
      )}

      {edit ? (
        <TemplateEditor
          tpl={edit === "new" ? null : edit}
          opts={opts}
          onClose={() => setEdit(null)}
          onSaved={(x) => {
            setEdit(null);
            if (edit === "new") setOwn((n) => (n === null ? n : n + 1));
            setQ("");
            // A new template outside the current filter would not be listed.
            if (category && x.category !== category) setCategory("");
            if (language && x.language !== language) setLanguage("");
            setPick(x.key);
            setReload((n) => n + 1);
          }}
        />
      ) : null}
    </div>
  );
}

function TemplateRender({ tpl, varName, onBack, onEdit, onDelete }: { tpl: ReplyTemplate; varName: (k: string) => string; onBack: () => void; onEdit: () => void; onDelete: () => void }): ReactElement {
  const t = useTranslations("lawyerAi.tpl");
  const locale = useLocale();
  const errText = useLaiErrorText();
  const [vars, setVars] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<Rendered | null>(null);
  const [text, setText] = useState("");
  const [err, setErr] = useState("");

  async function render() {
    if (busy) return;
    setBusy(true);
    setErr("");
    try {
      const r = await renderTemplate({ template_key: tpl.key, language: tpl.language || locale, variables: vars });
      setOut(r);
      setText(r.text);
    } catch (e) {
      if (!noteLaiError("replies", e)) setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      notify.success(t("copied"));
    } catch {
      notify.error(t("copyFailed"));
    }
  }
  // What is still to fill is read from the text as it is now, so the list
  // empties as the lawyer types the values in.
  const missing = out ? unresolvedPlaceholders(text) : [];

  return (
    <div className="lai-rend">
      <button type="button" className="btn btn--line btn--sm lai-self-start lai-rend__back" onClick={onBack}>
        <ArrowLeft aria-hidden />
        {t("backToList")}
      </button>
      <div className="lai-rend__h">
        <h2 className="lai-h">{tpl.title || t("untitled")}</h2>
        {tpl.custom ? (
          <span className="lai-rend__acts">
            <button type="button" className="btn btn--line btn--sm" onClick={onEdit}>
              <Pencil aria-hidden />
              {t("edit")}
            </button>
            <button type="button" className="btn btn--line btn--sm lai-danger" onClick={onDelete}>
              <Trash2 aria-hidden />
              {t("delete")}
            </button>
          </span>
        ) : null}
      </div>
      <p className="lai-rend__body">
        <PhText text={tpl.body} label={varName} />
      </p>
      {tpl.variables.length ? (
        <div className="lai-vars">
          {tpl.variables.map((v) => (
            <label key={v} className="lai-fld">
              <span>{varName(v)}</span>
              <input type="text" value={vars[v] ?? ""} maxLength={300} onChange={(e) => setVars((p) => ({ ...p, [v]: e.target.value }))} />
            </label>
          ))}
        </div>
      ) : null}
      <div className="lai-go">
        <button type="button" className="btn btn--pri btn--sm" onClick={() => void render()} disabled={busy}>
          <Wand2 aria-hidden />
          {busy ? t("rendering") : t("render")}
        </button>
      </div>
      {err ? (
        <p className="lai-err" role="alert">
          {err}
        </p>
      ) : null}
      {out ? (
        <div className="lai-fld">
          <span>{t("result")}</span>
          <textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} aria-label={t("result")} />
          {missing.length ? (
            <span className="lai-missing">
              <span>{t("missing")}</span>
              {missing.map((m) => (
                <mark key={m} className="lai-ph">{varName(m)}</mark>
              ))}
            </span>
          ) : null}
          <button type="button" className="btn btn--soft btn--sm lai-self-start" onClick={() => void copy()} disabled={!text.trim()}>
            <Copy aria-hidden />
            {t("copy")}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function TemplateEditor({ tpl, opts, onClose, onSaved }: { tpl: ReplyTemplate | null; opts: ReplyOptions | null; onClose: () => void; onSaved: (x: ReplyTemplate) => void }): ReactElement {
  const t = useTranslations("lawyerAi.tpl");
  const locale = useLocale();
  const catLabel = useOptionLabel("categories");
  const langLabel = useOptionLabel("languages");
  const tv = useOptionLabel("variables");
  const errText = useLaiErrorText();
  const [title, setTitle] = useState(tpl?.title ?? "");
  const [category, setCategory] = useState(tpl?.category || opts?.categories[0]?.key || "");
  const [language, setLanguage] = useState(tpl?.language || (LANGS.includes(locale) ? locale : "uz"));
  const [body, setBody] = useState(tpl?.body ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  // Save is in the footer, the reason at the end of a form that scrolls.
  const errRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (err) errRef.current?.scrollIntoView({ block: "center" });
  }, [err]);
  const allowed = (opts?.variables ?? []).map((v) => v.key);
  const bad = allowed.length ? unknownVariables(body, allowed) : [];
  const langs = opts?.languages.length ? opts.languages.map((l) => l.key) : LANGS;
  const [tried, setTried] = useState(false);
  const noTitle = tried && !title.trim();
  const noBody = tried && !body.trim();
  const ok = !!title.trim() && !!body.trim() && !!category && !!language && !bad.length;

  // The caret goes after an inserted variable in the same commit as the
  // text, so typing right after the tap continues where the lawyer expects.
  const caret = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (caret.current === null || !el) return;
    el.focus();
    el.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [body]);
  function insert(v: string) {
    const el = ref.current;
    const tag = `{{${v}}}`;
    const at = el ? el.selectionStart ?? body.length : body.length;
    const end = el ? el.selectionEnd ?? at : at;
    caret.current = at + tag.length;
    setBody(body.slice(0, at) + tag + body.slice(end));
  }

  async function save() {
    setTried(true);
    if (busy) return;
    if (!ok) {
      if (!title.trim()) titleRef.current?.focus();
      else ref.current?.focus();
      return;
    }
    setBusy(true);
    setErr("");
    const input = { title: title.trim(), category, language, body: body.trim() };
    try {
      const x = tpl ? await updateCustomTemplate(tpl.id, input) : await createCustomTemplate(input);
      notify.success(tpl ? t("saved") : t("created"));
      onSaved(x.key ? x : { ...x, key: tpl?.key ?? "" });
    } catch (e) {
      if (noteLaiError("replies", e)) return onClose();
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={tpl ? t("editTitle") : t("newTitle")}
      dirty={body !== (tpl?.body ?? "") || title !== (tpl?.title ?? "")}
      busy={busy}
      footer={
        <>
          <button type="button" className="btn btn--line" onClick={onClose} disabled={busy}>
            {t("cancel")}
          </button>
          <button type="button" className="btn btn--pri" onClick={() => void save()} disabled={busy} aria-busy={busy || undefined}>
            {busy ? t("saving") : t("save")}
          </button>
        </>
      }
    >
      <div className="lai-form">
        <label className="lai-fld">
          <span>{t("titleLabel")}</span>
          <input ref={titleRef} type="text" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder={t("titlePh")} aria-invalid={noTitle || undefined} aria-describedby={noTitle ? "lai-ed-t" : undefined} />
          {noTitle ? (
            <small id="lai-ed-t" className="lai-hint lai-hint--err" role="alert">
              {t("needTitle")}
            </small>
          ) : null}
        </label>
        <div className="lai-fld">
          <span>{t("category")}</span>
          <Select value={category} onChange={setCategory} ariaLabel={t("category")} options={(opts?.categories ?? []).map((c) => ({ value: c.key, label: catLabel(c.key, c.label) }))} />
        </div>
        <div className="lai-fld">
          <span id="lai-ed-lang">{t("language")}</span>
          <Pills value={language} onChange={setLanguage} labelledBy="lai-ed-lang" options={langs.map((k) => ({ value: k, label: langLabel(k, opts?.languages.find((l) => l.key === k)?.label) }))} />
        </div>
        <label className="lai-fld">
          <span>{t("body")}</span>
          <textarea ref={ref} rows={6} value={body} maxLength={4000} onChange={(e) => setBody(e.target.value)} placeholder={t("bodyPh")} aria-invalid={bad.length || noBody ? true : undefined} aria-describedby={noBody ? "lai-ed-b" : undefined} />
          {noBody ? (
            <small id="lai-ed-b" className="lai-hint lai-hint--err" role="alert">
              {t("needBody")}
            </small>
          ) : null}
        </label>
        {opts?.variables.length ? (
          <div className="lai-fld" role="group" aria-labelledby="lai-ed-vars">
            <span id="lai-ed-vars">{t("insertVar")}</span>
            <p className="lai-hint">{t("insertHint")}</p>
            <div className="lai-pills">
              {opts.variables.map((v) => (
                <button key={v.key} type="button" className="lai-pill" onClick={() => insert(v.key)}>
                  <Plus aria-hidden />
                  {tv(v.key, v.label)}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {bad.length ? (
          <p className="lai-err" role="alert">
            {t("badVars", { list: bad.map((b) => `{{${b}}}`).join(", ") })}
          </p>
        ) : null}
        {err ? (
          <p ref={errRef} className="lai-err" role="alert">
            {err}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
