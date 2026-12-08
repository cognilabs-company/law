"use client";

import "./lawyerAi.css";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Copy, FileText, Pencil, Plus, Search, Trash2, Wand2 } from "lucide-react";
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
import { PhText, useLaiErrorText } from "./bits";
import { useOptionLabel } from "./ChatReplyAssist";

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
  const [opts, setOpts] = useState<ReplyOptions | null>(null);
  const [category, setCategory] = useState("");
  const [language, setLanguage] = useState("");
  const [q, setQ] = useState("");
  const [items, setItems] = useState<ReplyTemplate[] | null>(null);
  const [fail, setFail] = useState<unknown>(null);
  const [reload, setReload] = useState(0);
  const [pick, setPick] = useState("");
  const [edit, setEdit] = useState<ReplyTemplate | "new" | null>(null);

  useEffect(() => {
    let alive = true;
    replyOptions(owner).then((o) => alive && setOpts(o)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [owner]);

  useEffect(() => {
    let alive = true;
    listTemplates({ category, language })
      .then((x) => {
        if (!alive) return;
        setItems(x);
        setFail(null);
      })
      .catch((e) => {
        if (!alive) return;
        if (noteLaiError("replies", e)) return;
        setFail(e);
      });
    return () => {
      alive = false;
    };
  }, [category, language, reload]);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (items ?? []).filter((x) => !s || `${x.title} ${x.body} ${x.category}`.toLowerCase().includes(s));
  }, [items, q]);
  const own = (items ?? []).filter((x) => x.custom).length;
  const chosen = shown.find((x) => x.key === pick) ?? null;
  const varLabel = (k: string) => opts?.variables.find((v) => v.key === k)?.label || "";
  const langs = opts?.languages.length ? opts.languages.map((l) => l.key) : LANGS;

  async function remove(x: ReplyTemplate) {
    const ok = await confirmDialog({ title: t("deleteTitle"), text: x.title, tone: "danger", confirmLabel: t("delete") });
    if (!ok) return;
    try {
      await deleteCustomTemplate(x.id);
      notify.success(t("deleted"));
      setPick("");
      setReload((n) => n + 1);
    } catch (e) {
      if (!noteLaiError("replies", e)) notify.error(errText(e));
    }
  }

  return (
    <div className="lai-tpls" data-ai-id="lawyer-ai.templates">
      <div className="lai-bar">
        <label className="lai-bar__q">
          <Search aria-hidden />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("search")} aria-label={t("search")} />
        </label>
        <div className="lai-bar__sel">
          <Select
            value={category}
            onChange={setCategory}
            ariaLabel={t("category")}
            options={[{ value: "", label: t("allCategories") }, ...(opts?.categories ?? []).map((c) => ({ value: c.key, label: catLabel(c.key, c.label) }))]}
          />
        </div>
        <div className="lai-bar__sel">
          <Select value={language} onChange={setLanguage} ariaLabel={t("language")} options={[{ value: "", label: t("allLanguages") }, ...langs.map((k) => ({ value: k, label: langLabel(k, opts?.languages.find((l) => l.key === k)?.label) }))]} />
        </div>
        <button type="button" className="btn btn--pri btn--sm lai-bar__new" onClick={() => setEdit("new")} disabled={own >= CUSTOM_TEMPLATE_LIMIT || !opts}>
          <Plus aria-hidden />
          {t("new")}
        </button>
        <small className="lai-bar__count">{t("ownCount", { n: own, max: CUSTOM_TEMPLATE_LIMIT })}</small>
      </div>

      {fail ? (
        <ErrorState error={fail} title={t("loadFailed")} onRetry={() => setReload((n) => n + 1)} compact />
      ) : items === null ? (
        <Skeleton rows={4} />
      ) : !shown.length ? (
        <EmptyState icon={<FileText />} title={t("empty")} size="sm" />
      ) : (
        <div className="lai-split">
          <ul className="lai-tpl-list" aria-label={t("listLabel")}>
            {shown.map((x) => (
              <li key={x.key}>
                <button type="button" className="lai-tpl" aria-pressed={pick === x.key} onClick={() => setPick(x.key)}>
                  <span className="lai-tpl__h">
                    <b>{x.title || x.key}</b>
                    {x.custom ? <em className="lai-tag lai-tag--own">{t("own")}</em> : null}
                  </span>
                  <span className="lai-tpl__tags">
                    {x.category ? <em className="lai-tag">{catLabel(x.category, opts?.categories.find((c) => c.key === x.category)?.label)}</em> : null}
                    {x.language ? <em className="lai-tag">{x.language.toUpperCase()}</em> : null}
                  </span>
                  <small>
                    <PhText text={x.body} />
                  </small>
                </button>
              </li>
            ))}
          </ul>
          <div className="lai-pane">
            {chosen ? (
              <TemplateRender key={chosen.key} tpl={chosen} varLabel={varLabel} onEdit={() => setEdit(chosen)} onDelete={() => void remove(chosen)} />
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
            setPick(x.key);
            setReload((n) => n + 1);
          }}
        />
      ) : null}
    </div>
  );
}

function TemplateRender({ tpl, varLabel, onEdit, onDelete }: { tpl: ReplyTemplate; varLabel: (k: string) => string; onEdit: () => void; onDelete: () => void }): ReactElement {
  const t = useTranslations("lawyerAi.tpl");
  const tv = useOptionLabel("variables");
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
  const missing = out ? (out.missing.length ? out.missing : unresolvedPlaceholders(text)) : [];

  return (
    <div className="lai-rend">
      <div className="lai-rend__h">
        <b>{tpl.title || tpl.key}</b>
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
        <PhText text={tpl.body} />
      </p>
      {tpl.variables.length ? (
        <div className="lai-vars">
          {tpl.variables.map((v) => (
            <label key={v} className="lai-fld">
              <span>{tv(v, varLabel(v))}</span>
              <input value={vars[v] ?? ""} onChange={(e) => setVars((p) => ({ ...p, [v]: e.target.value }))} placeholder={`{{${v}}}`} />
            </label>
          ))}
        </div>
      ) : null}
      <div className="lai-rp__go">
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
            <span className="lai-cbar__ph">
              <span>{t("missing")}</span>
              {missing.map((m) => (
                <mark key={m} className="lai-ph">{`{{${m}}}`}</mark>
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
  const allowed = (opts?.variables ?? []).map((v) => v.key);
  const bad = allowed.length ? unknownVariables(body, allowed) : [];
  const langs = opts?.languages.length ? opts.languages.map((l) => l.key) : LANGS;
  const ok = title.trim() && body.trim() && category && language && !bad.length;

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
    if (!ok || busy) return;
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
      dirty={!!body.trim() && body !== (tpl?.body ?? "")}
      busy={busy}
      footer={
        <>
          <button type="button" className="btn btn--line" onClick={onClose}>
            {t("cancel")}
          </button>
          <button type="button" className="btn btn--pri" onClick={() => void save()} disabled={!ok || busy}>
            {busy ? t("saving") : t("save")}
          </button>
        </>
      }
    >
      <div className="lai-form">
        <label className="lai-fld">
          <span>{t("titleLabel")}</span>
          <input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="lai-fld">
          <span>{t("category")}</span>
          <Select value={category} onChange={setCategory} ariaLabel={t("category")} options={(opts?.categories ?? []).map((c) => ({ value: c.key, label: catLabel(c.key, c.label) }))} />
        </label>
        <div className="lai-fld">
          <span id="lai-ed-lang">{t("language")}</span>
          <div className="lai-pills" role="radiogroup" aria-labelledby="lai-ed-lang">
            {langs.map((k) => (
              <button key={k} type="button" role="radio" aria-checked={language === k} className="lai-pill" onClick={() => setLanguage(k)}>
                {langLabel(k, opts?.languages.find((l) => l.key === k)?.label)}
              </button>
            ))}
          </div>
        </div>
        <label className="lai-fld">
          <span>{t("body")}</span>
          <textarea ref={ref} rows={6} value={body} maxLength={4000} onChange={(e) => setBody(e.target.value)} aria-invalid={bad.length ? true : undefined} />
        </label>
        {opts?.variables.length ? (
          <div className="lai-fld">
            <span>{t("insertVar")}</span>
            <div className="lai-pills">
              {opts.variables.map((v) => (
                <button key={v.key} type="button" className="lai-pill" onClick={() => insert(v.key)} title={`{{${v.key}}}`}>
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
          <p className="lai-err" role="alert">
            {err}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
