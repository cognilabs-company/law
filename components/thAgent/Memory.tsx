"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { http } from "@/lib/http";
import { notify } from "@/lib/toast";
import { fmtDateTime } from "@/lib/date";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/portal/DataState";
import { IconBriefcase, IconLightbulb, IconPlus, IconTrash } from "@/components/icons";
import { errKey, root, useData, write, type Note } from "./model";
import { Head, Wait } from "./bits";

const MAX = 800;

function Item({ item, reload }: { item: Note; reload: () => void }) {
  const t = useTranslations("thAgent.memory");
  const te = useTranslations("thAgent.err");
  const locale = useLocale();
  const [text, setText] = useState(item.text);
  const [busy, setBusy] = useState(false);
  const dirty = text.trim() !== item.text;
  async function save() {
    setBusy(true);
    try {
      await write(`${root}/memory/${encodeURIComponent(item.id)}`, { text: text.trim(), revision: item.revision }, "PATCH");
      notify.success(t("saved"));
      reload();
    } catch (e) {
      notify.error(te(errKey(e)));
      if (errKey(e) === "stale") reload();
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    const ok = await confirmDialog({ title: t("deleteTitle"), text: t("deleteText"), confirmLabel: t("delete"), cancelLabel: t("cancel"), tone: "danger" });
    if (!ok) return;
    setBusy(true);
    try {
      await http(`${root}/memory/${encodeURIComponent(item.id)}`, { method: "DELETE" });
      notify.success(t("deleted"));
      reload();
    } catch (e) {
      notify.error(te(errKey(e)));
      setBusy(false);
    }
  }
  return (
    <li className="tha-note">
      <small>{[t(`source.${item.source === "auto" ? "auto" : "manual"}`), fmtDateTime(item.updated_at, locale)].filter(Boolean).join(" · ")}</small>
      <textarea data-unsaved={dirty} maxLength={MAX} rows={2} aria-label={t("noteLabel")} value={text} disabled={busy} onChange={(e) => setText(e.target.value)} />
      <div className="tha-row">
        {dirty ? (
          <>
            <button type="button" className="btn btn--pri btn--sm" disabled={busy || !text.trim()} onClick={() => void save()}>{t("save")}</button>
            <button type="button" className="btn btn--line btn--sm" disabled={busy} onClick={() => setText(item.text)}>{t("undo")}</button>
          </>
        ) : null}
        <button type="button" className="btn btn--line btn--sm tha-danger" disabled={busy} onClick={() => void remove()}>
          <IconTrash aria-hidden="true" />
          {t("delete")}
        </button>
      </div>
    </li>
  );
}

// Personal working notes without an order; case notes with one. Notes are
// 1–800 characters; the hint warns off credentials and payment data.
export function Memory({ order }: { order: string }) {
  const t = useTranslations("thAgent.memory");
  const te = useTranslations("thAgent.err");
  const q = useData<{ items: Note[] }>(`${root}/memory${order ? `?order_id=${encodeURIComponent(order)}` : ""}`);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  async function add() {
    setBusy(true);
    try {
      await write(`${root}/memory`, { text: text.trim(), order_id: order || undefined });
      setText("");
      notify.success(t("added"));
      q.reload();
    } catch (e) {
      notify.error(te(errKey(e)));
    } finally {
      setBusy(false);
    }
  }
  const items = q.data?.items ?? [];
  return (
    <section className="lx-card lxp-main tha-memory" aria-labelledby="tha-mem-h">
      <Head id="tha-mem-h" icon={order ? <IconBriefcase /> : <IconLightbulb />} title={order ? t("caseTitle") : t("ownTitle")} lead={order ? t("caseLead") : t("ownLead")} />
      <div className="tha-new">
        <textarea data-unsaved={!!text.trim()} maxLength={MAX} rows={3} aria-label={t("newLabel")} value={text} disabled={busy} onChange={(e) => setText(e.target.value)} placeholder={t("placeholder")} />
        <div className="tha-row">
          <small className="tha-row__grow tha-mute">{t("hint", { n: text.length, max: MAX })}</small>
          <button type="button" className="btn btn--pri btn--sm" disabled={busy || !text.trim()} onClick={() => void add()}>
            <IconPlus aria-hidden="true" />
            {t("add")}
          </button>
        </div>
      </div>
      {!q.data ? (
        <Wait {...q} />
      ) : items.length ? (
        <ul className="tha-notes">
          {items.map((n) => (
            <Item key={n.id + ":" + n.revision} item={n} reload={q.reload} />
          ))}
        </ul>
      ) : (
        <EmptyState icon={<IconLightbulb />} title={t("empty")} text={t("emptyText")} />
      )}
    </section>
  );
}
