"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { http } from "@/lib/http";
import { notify } from "@/lib/toast";
import type { BackendOrder } from "@/lib/services/backend";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/portal/DataState";
import { IconBriefcase, IconEdit, IconLayers, IconLightbulb, IconPlus, IconSparkle, IconTrash } from "@/components/icons";
import { Share2 } from "lucide-react";
import { errKey, errText, root, useData, useHold, write, type CaseCard, type Note } from "./model";
import { Head, Pick, Wait, useAim, type Aim } from "./bits";
import { orderLabel } from "./Inbox";
import { tkWhen } from "./plan";

const MAX = 800;
const enc = encodeURIComponent;
const isStyle = (n: Note) => /^style_/.test(n.source);

// Sharing is asked for in so many words, with how to take it back. Nothing is
// saved by the answer itself: the note's own button saves it.
function useShareConsent() {
  const t = useTranslations("thAgent.memory");
  return () => confirmDialog({ title: t("shareTitle"), text: t("shareText"), confirmLabel: t("shareOk"), cancelLabel: t("cancel"), tone: "primary" });
}

function Item({ item, order, reload }: { item: Note; order: string; reload: () => void }) {
  const t = useTranslations("thAgent.memory");
  const te = useTranslations("thAgent.err");
  const locale = useLocale();
  const consent = useShareConsent();
  const wasShared = item.share_with_client_orders === true;
  const [text, setText] = useState(item.text);
  const [share, setShare] = useState(wasShared);
  const [busy, setBusy] = useState(false);
  const [held, hold] = useHold();
  const dirty = text.trim() !== item.text || share !== wasShared;
  async function save() {
    // Saved by hand, a learned preference becomes the professional's own note.
    if (isStyle(item) && !(await confirmDialog({ title: t("styleEditTitle"), text: t("styleEditText"), confirmLabel: t("save"), cancelLabel: t("cancel"), tone: "primary" }))) return;
    setBusy(true);
    try {
      // The switch always travels with a case note: left out, the server
      // would make the note private without a word.
      await write<Note>(`${root}/memory/${enc(item.id)}`, { text: text.trim(), revision: item.revision, ...(order ? { share_with_client_orders: share } : {}) }, "PATCH");
      notify.success(share === wasShared ? t("saved") : share ? t("shareOn") : t("shareOff"));
      reload();
    } catch (e) {
      notify.error(errText(te, e));
      hold(e);
      if (errKey(e) === "stale") reload();
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    const ok = await confirmDialog({ title: t("deleteTitle"), text: wasShared ? t("deleteShared") : t("deleteText"), confirmLabel: t("delete"), cancelLabel: t("cancel"), tone: "danger" });
    if (!ok) return;
    setBusy(true);
    try {
      await http(`${root}/memory/${enc(item.id)}`, { method: "DELETE" });
      notify.success(t("deleted"));
      reload();
    } catch (e) {
      notify.error(errText(te, e));
      setBusy(false);
      if (errKey(e) === "missing") reload();
    }
  }
  const source = isStyle(item) ? (t.has(`source.${item.source}`) ? t(`source.${item.source}`) : t("source.style")) : t(`source.${item.source === "auto" ? "auto" : "manual"}`);
  return (
    <li className={`tha-note ${isStyle(item) || item.source === "auto" ? "t-violet" : "t-amber"}`} data-aim={`note:${item.id}`} tabIndex={-1}>
      <small>{[source, tkWhen(item.updated_at, locale)].filter(Boolean).join(" · ")}</small>
      <textarea data-unsaved={dirty} maxLength={MAX} rows={2} aria-label={t("noteLabel")} value={text} disabled={busy} onChange={(e) => setText(e.target.value)} />
      {order ? (
        <Pick on={share} disabled={busy} icon={<Share2 aria-hidden="true" />} title={share ? t("shareHintOn") : t("shareHint")} onChange={async (v) => (!v || wasShared || (await consent())) && setShare(v)}>
          {t("share")}
        </Pick>
      ) : null}
      <div className="tha-row">
        {dirty ? (
          <>
            <button type="button" className="btn btn--pri btn--sm" disabled={busy || held || !text.trim()} onClick={() => void save()}>{t("save")}</button>
            <button type="button" className="btn btn--line btn--sm" disabled={busy} onClick={() => { setText(item.text); setShare(wasShared); }}>{t("undo")}</button>
          </>
        ) : null}
        <button type="button" className="tha-ico tha-ico--quiet tha-note__rm" aria-label={t("delete")} title={t("delete")} disabled={busy} onClick={() => void remove()}>
          <IconTrash aria-hidden="true" />
        </button>
      </div>
    </li>
  );
}

// Personal working notes without an order; case notes with one, and under
// them the notes shared from the same client's other matters (read-only here,
// each with the matter it came from). Learned style preferences stand apart
// from both. Notes are 1–800 characters; the hint warns off credentials.
export function Memory({ order, orders, autoMemory, aim, onSource }: { order: string; orders?: BackendOrder[]; autoMemory: boolean; aim?: Aim; onSource: (order: string, note: string) => void }) {
  const t = useTranslations("thAgent.memory");
  const te = useTranslations("thAgent.err");
  const consent = useShareConsent();
  const q = useData<{ items: Note[] }>(`${root}/memory${order ? `?order_id=${enc(order)}` : ""}`);
  const [text, setText] = useState("");
  const [share, setShare] = useState(false);
  const [busy, setBusy] = useState(false);
  const [held, hold] = useHold();
  const missed = useAim(aim, !!q.data);
  async function add() {
    setBusy(true);
    try {
      await write(`${root}/memory`, { text: text.trim(), order_id: order || undefined, ...(order && share ? { share_with_client_orders: true } : {}) });
      setText("");
      setShare(false);
      notify.success(t("added"));
      q.reload();
    } catch (e) {
      notify.error(errText(te, e));
      hold(e);
    } finally {
      setBusy(false);
    }
  }
  const all = q.data?.items ?? [];
  const styles = order ? [] : all.filter(isStyle);
  const items = order ? all : all.filter((n) => !isStyle(n));
  const list = (rows: Note[]) => (
    <ul className="tha-notes">
      {rows.map((n) => (
        <Item key={n.id + ":" + n.revision} item={n} order={order} reload={q.reload} />
      ))}
    </ul>
  );
  return (
    <>
      <section className="lx-card lxp-main tha-memory" aria-labelledby="tha-mem-h">
        <Head id="tha-mem-h" tone="amber" icon={order ? <IconBriefcase /> : <IconLightbulb />} title={order ? t("caseTitle") : t("ownTitle")} />
        <div className="tha-new">
          <textarea data-unsaved={!!text.trim()} maxLength={MAX} rows={3} aria-label={t("newLabel")} value={text} disabled={busy} onChange={(e) => setText(e.target.value)} placeholder={t("placeholder")} />
          {order ? (
            <Pick on={share} disabled={busy} icon={<Share2 aria-hidden="true" />} title={t("shareHint")} onChange={async (v) => (!v || (await consent())) && setShare(v)}>
              {t("share")}
            </Pick>
          ) : null}
          <div className="tha-row">
            <small className="tha-row__grow tha-mute">{t("hint", { n: text.length, max: MAX })}</small>
            <button type="button" className="btn btn--pri btn--sm" disabled={busy || held || !text.trim()} onClick={() => void add()}>
              <IconPlus aria-hidden="true" />
              {t("add")}
            </button>
          </div>
        </div>
        {missed ? <p className="tha-warn" role="alert">{t("noteGone")}</p> : null}
        {!q.data ? <Wait {...q} /> : items.length ? list(items) : <EmptyState icon={<IconLightbulb />} title={t("empty")} text={t("emptyText")} />}
      </section>
      {order ? <Related order={order} orders={orders} onSource={onSource} /> : null}
      {!order && q.data ? (
        <section className="lx-card lxp-main tha-styles" aria-labelledby="tha-style-h">
          <Head id="tha-style-h" tone="violet" icon={<IconSparkle />} title={t("styleTitle")} />
          {styles.length ? list(styles) : <p className="tha-mute">{autoMemory ? t("styleEmpty") : t("styleOff")}</p>}
        </section>
      ) : null}
    </>
  );
}

function Related({ order, orders, onSource }: { order: string; orders?: BackendOrder[]; onSource: (order: string, note: string) => void }) {
  const t = useTranslations("thAgent.memory");
  const ta = useTranslations("thAgent");
  const locale = useLocale();
  const q = useData<CaseCard>(`${root}/cases/${enc(order)}`);
  // The case's own notes are above; an order the agent is closed for has none.
  if (q.error === "denied" || q.error === "missing") return null;
  const rows = (q.data?.related_notes ?? []).filter((n) => n.order_id !== order).slice(0, 8);
  return (
    <section className="lx-card lxp-main tha-related" aria-labelledby="tha-rel-h">
      <Head id="tha-rel-h" tone="teal" icon={<IconLayers />} title={t("relatedTitle")} />
      {!q.data ? (
        <Wait {...q} rows={2} />
      ) : !rows.length ? (
        <p className="tha-mute">{t("relatedEmpty")}</p>
      ) : (
        <ul className="tha-notes">
          {rows.map((n) => {
            const from = n.order_id ? orders?.find((o) => o.id === n.order_id) : undefined;
            return (
              <li key={n.id} className="tha-note t-teal">
                <small>{t("from", { order: from ? orderLabel(from, ta("orders.untitled")) : n.order_title || t("otherCase") })}{n.updated_at ? ` · ${tkWhen(n.updated_at, locale)}` : ""}</small>
                <p className="tha-note__t">{n.text}</p>
                {from ? (
                  <div className="tha-row">
                    <button type="button" className="btn btn--line btn--sm" onClick={() => onSource(from.id, n.id)}>
                      <IconEdit aria-hidden="true" />
                      {t("openSource")}
                    </button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
