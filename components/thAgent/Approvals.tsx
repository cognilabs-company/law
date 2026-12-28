"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { notify } from "@/lib/toast";
import { EmptyState } from "@/components/portal/DataState";
import { IconArrowRight, IconCircleCheck, IconClipboardCheck, IconRefresh } from "@/components/icons";
import type { BackendOrder } from "@/lib/services/backend";
import { errKey, orderOf, useData, write, type Decision, type ErrKey } from "./model";
import { CalendarClock, FileText, Hourglass, ListChecks, MessageSquareText, ShieldQuestion, type LucideIcon } from "lucide-react";
import { Tile, type Tone } from "@/components/ui/fresh";
import { CaseName, Head, Lines, Wait } from "./bits";
import { orderLabel, type useInbox } from "./Inbox";
import { ReviewBox, proAct, useInterview } from "./ProInterview";
import { taskChanges, type ProAction } from "./interview";
import { PlannerCard } from "./PlannerCard";
import { PLANNER, failedWhy, outcomeOf, pingDesk, tk, tkWhen, useDesk } from "./plan";

const EDIT_MIN = 10;

const LOOK: Record<string, [LucideIcon, Tone]> = { "agent.client_message.send": [MessageSquareText, "blue"], [PLANNER]: [CalendarClock, "violet"], "agent.task.apply_changes": [ListChecks, "teal"], "agent.document.package": [FileText, "amber"] };

// Reviewed sends (contract "Reviewed sends and spoken decisions"): an edit is
// saved first and does not send anything; the refreshed draft, with its new
// hash, has to be reviewed again before approval. A 409 reloads the latest
// state and asks for a fresh decision.
function Review({ item, reload }: { item: Decision; reload: () => void }) {
  const t = useTranslations("thAgent.approvals");
  const te = useTranslations("thAgent.err");
  const tc = useTranslations("thAgent.change");
  const original = item.client_message?.body_text ?? "";
  const [draft, setDraft] = useState(original);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrKey | "">("");
  const path = `/agent/approvals/${encodeURIComponent(item.id)}`;
  const edited = !!item.client_message && draft !== original;
  const short = edited && draft.trim().length < EDIT_MIN;
  const until = tk(item.expires_at)?.ms;
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (until === undefined) return;
    const timer = setTimeout(() => setLate(true), Math.min(Math.max(0, until - Date.now()), 2_000_000_000));
    return () => clearTimeout(timer);
  }, [until]);
  async function submit(action: "edit" | "approve" | "reject") {
    setBusy(true);
    setError("");
    try {
      if (action === "edit") {
        await write(`${path}/message`, { body_text: draft, payload_hash: item.payload_hash }, "PATCH");
        notify.info(t("editSaved"));
      } else {
        const done = await write<Decision>(`${path}/decision`, { decision: action, channel: "in_app", payload_hash: item.payload_hash });
        // A 200 is the decision; whether it was carried out is said inside.
        const out = outcomeOf(done);
        if (action === "reject") notify.success(t("rejected"));
        else if (out === "applied") notify.success(t("approved"));
        else if (out === "failed") notify.warning(failedWhy(done) ? tc(`why.${failedWhy(done)}`) : t("notDone"));
        else notify.info(tc("out.running"));
        pingDesk();
      }
      reload();
    } catch (e) {
      const k = errKey(e);
      setError(k);
      setBusy(false);
      // Stale hash or a timeout: read the live state before anything else.
      if (k === "stale" || k === "down" || k === "generic") reload();
    }
  }
  const kindKey = `kind.${item.action_type.replace(/[^a-zA-Z0-9]+/g, "_")}`;
  const kind = t.has(kindKey) ? t(kindKey) : t("kind.other");
  return (
    <div className="tha-review">
      <div className="tha-review__meta">
        <span className="tha-tag">{kind}</span>
        {item.risk && t.has(`risk.${item.risk}`) ? <span className={`tha-tag tha-tag--${item.risk}`}>{t(`risk.${item.risk}`)}</span> : null}
      </div>
      {item.client_message ? (
        <label className="tha-field tha-field--block">
          <span>{t("to", { name: item.client_message.client_name || t("client") })}</span>
          <textarea data-unsaved={edited} maxLength={2000} rows={5} value={draft} disabled={busy || late} aria-invalid={short || undefined} aria-describedby={short ? `tha-short-${item.id}` : undefined} onChange={(e) => setDraft(e.target.value)} />
          {short ? <small id={`tha-short-${item.id}`} className="tha-danger">{t("tooShort", { n: EDIT_MIN })}</small> : null}
        </label>
      ) : item.action_type === "agent.task.apply_changes" ? (
        <TaskChanges payload={item.payload} />
      ) : (
        <Lines data={item.payload} empty={t("noPreview")} />
      )}
      {late ? <p className="tha-warn" role="alert">{t("late")}</p> : <p className="tha-mute">{edited ? t("editFirst") : item.client_message ? t("notSentYet") : t("notDoneYet")}</p>}
      <div className="tha-review__a">
        <button type="button" className="btn btn--line tha-danger" disabled={busy || late} onClick={() => void submit("reject")}>{t("reject")}</button>
        {edited ? (
          <>
            <button type="button" className="btn btn--line" disabled={busy} onClick={() => setDraft(original)}>{t("undo")}</button>
            <button type="button" className="btn btn--pri" disabled={busy || late || short} onClick={() => void submit("edit")}>{t("saveEdit")}</button>
          </>
        ) : (
          <button
            type="button"
            className="btn btn--pri"
            disabled={busy || late || !item.payload_hash || (item.action_type === "agent.client_message.send" && !item.client_message)}
            onClick={() => void submit("approve")}
          >
            <IconCircleCheck aria-hidden="true" />
            {item.client_message ? t("approveSend") : t("approve")}
          </button>
        )}
      </div>
      {error ? <p className="tha-warn" role="alert">{te(error)}</p> : null}
    </div>
  );
}

// agent.task.apply_changes: each task, its previous due date and what will
// happen. A null due_at completes the task; a timestamp reschedules it.
export function TaskChanges({ payload }: { payload: unknown }) {
  const t = useTranslations("thAgent.approvals");
  const locale = useLocale();
  const rows = taskChanges(payload);
  if (!rows.length) return <Lines data={payload} empty={t("noPreview")} />;
  return (
    <ul className="tha-changes">
      {rows.map((r, i) => (
        <li key={r.task_id || i}>
          <b>{r.title || t("untitledTask")}</b>
          <small>{t("was", { at: r.previous ? tkWhen(r.previous, locale) : t("noDue") })}</small>
          <span className={`tha-tag${r.complete ? " tha-tag--low" : ""}`}>{r.complete ? t("willComplete") : t("willMove", { at: tkWhen(r.due_at || "", locale) })}</span>
        </li>
      ))}
    </ul>
  );
}

function Opened({ id, reload }: { id: string; reload: () => void }) {
  const t = useTranslations("thAgent.approvals");
  const q = useData<Decision>(`/agent/approvals/${encodeURIComponent(id)}`);
  if (!q.data) return <Wait {...q} rows={2} />;
  if (q.data.status !== "pending") return <p className="tha-mute" role="status">{t("changed")}</p>;
  return (
    <Review
      key={q.data.payload_hash}
      item={q.data}
      reload={() => {
        q.reload();
        reload();
      }}
    />
  );
}

// One order's private interview review, read fresh for this order.
function InterviewReview({ order, label, done }: { order: string; label: string; done: () => void }) {
  const t = useTranslations("thAgent.interview");
  const te = useTranslations("thAgent.err");
  const q = useInterview(order);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrKey | "">("");
  async function act(action: ProAction, extra: { text?: string } = {}) {
    const iv = q.data;
    if (!iv || busy) return false;
    setBusy(true);
    setError("");
    try {
      await proAct(order, { action, revision: iv.revision, ...extra });
      notify.success(t(`done.${action}`));
      done();
      return true;
    } catch (e) {
      const k = errKey(e);
      setError(k);
      if (k !== "auth" && k !== "invalid") q.reload();
      return false;
    } finally {
      setBusy(false);
    }
  }
  return (
    <li className="tha-appr__i is-open tha-ivr">
      <div className="tha-ivr__h">
        <b><CaseName text={label} /></b>
        {q.data?.kind && t.has(`kind.${q.data.kind}`) ? <span className="tha-tag">{t(`kind.${q.data.kind}`)}</span> : null}
      </div>
      {!q.data ? (
        <div className="tha-ivr__b"><Wait error={q.error} reload={q.reload} rows={2} /></div>
      ) : q.data.state !== "review" ? (
        <p className="tha-mute tha-ivr__b" role="status">{t("reviewGone")}</p>
      ) : (
        <div className="tha-ivr__b">
          <ReviewBox iv={q.data} busy={busy} act={act} />
        </div>
      )}
      {error || (q.data && q.error) ? <p className="tha-warn tha-ivr__b" role="alert">{error ? te(error) : t("old")}</p> : null}
    </li>
  );
}

// The picked case stands first; nothing waiting is ever left out.
const ownFirst = <T,>(order: string, of: (x: T) => string) => (a: T, b: T) => Number(!!order && of(b) === order) - Number(!!order && of(a) === order);

// Decisions of one order stand together, in the order their first one came.
function byOrder(items: Decision[]): Decision[] {
  const at = new Map<string, number>();
  for (const i of items) if (!at.has(orderOf(i))) at.set(orderOf(i), at.size);
  return [...items].sort((a, b) => at.get(orderOf(a))! - at.get(orderOf(b))!);
}

function InterviewReviews({ inbox, orders, order }: { inbox: ReturnType<typeof useInbox>; orders?: BackendOrder[]; order: string }) {
  const t = useTranslations("thAgent.interview");
  const ta = useTranslations("thAgent");
  const items = (inbox.items ?? []).filter((i) => i.state === "review").sort(ownFirst(order, (i) => i.order_id));
  if (!items.length) return null;
  return (
    <section className="lx-card lxp-main" aria-labelledby="tha-ivr-h">
      <Head id="tha-ivr-h" tone="rose" icon={<IconClipboardCheck />} title={t("reviewTitle")} />
      <ul className="tha-appr">
        {items.map((i) => (
          <InterviewReview key={i.order_id} order={i.order_id} label={orderLabel(orders?.find((o) => o.id === i.order_id), ta("orders.untitled"))} done={inbox.reload} />
        ))}
      </ul>
    </section>
  );
}

export function Approvals({ inbox, orders, order }: { inbox: ReturnType<typeof useInbox>; orders?: BackendOrder[]; order: string }) {
  return (
    <>
      <InterviewReviews inbox={inbox} orders={orders} order={order} />
      <AgentApprovals orders={orders} order={order} />
    </>
  );
}

function Kind({ type }: { type: string }) {
  const [Icon, tone] = LOOK[type] ?? [ShieldQuestion, "slate" as Tone];
  return <Tile tone={tone} px={44}><Icon /></Tile>;
}

function AgentApprovals({ orders, order }: { orders?: BackendOrder[]; order: string }) {
  const t = useTranslations("thAgent.approvals");
  // Re-read on focus too: what another tab has settled leaves this list.
  const q = useDesk<{ items: Decision[] }>("/agent/approvals?status=pending&limit=100");
  const [open, setOpen] = useState("");
  const tc = useTranslations("thAgent.change");
  const refresh = useRef<HTMLButtonElement>(null);
  const items = byOrder([...(q.data?.items ?? [])].sort(ownFirst(order, orderOf)));
  const ta = useTranslations("thAgent");
  const locale = useLocale();
  const caseOf = (id?: string | null) => (id ? orders?.find((o) => o.id === id) : undefined);
  return (
    <section className="lx-card lxp-main tha-approvals" aria-labelledby="tha-appr-h">
      <Head id="tha-appr-h" icon={<IconClipboardCheck />} title={t("title")}>
        <button ref={refresh} type="button" className="tha-ico" aria-label={t("refresh")} title={t("refresh")} onClick={q.reload}>
          <IconRefresh aria-hidden="true" />
        </button>
      </Head>
      {q.data && q.error ? <p className="tha-mute" role="status">{t("old")}</p> : null}
      {!q.data ? (
        <Wait {...q} />
      ) : !items.length ? (
        <EmptyState icon={<IconClipboardCheck />} title={t("empty")} text={t("emptyText")} />
      ) : (
        <ul className="tha-appr">
          {items.map((a) => (
            <li key={a.id} className={`tha-appr__i${open === a.id ? " is-open" : ""}`}>
              <button type="button" className="tha-appr__open" aria-expanded={open === a.id} onClick={() => setOpen(open === a.id ? "" : a.id)}>
                <Kind type={a.action_type} />
                <span className="tha-appr__t">
                  <span>{a.summary || t("untitled")}</span>
                  {caseOf(orderOf(a)) ? <small><CaseName text={orderLabel(caseOf(orderOf(a)), ta("orders.untitled"))} /></small> : null}
                </span>
                {a.expires_at ? <span className="fx-pill t-amber tha-appr__x"><Hourglass aria-hidden="true" />{tkWhen(a.expires_at, locale)}</span> : null}
                <IconArrowRight aria-hidden="true" />
              </button>
              {open === a.id && a.action_type === PLANNER ? (
                <div className="tha-review">
                  <PlannerCard
                    id={a.id}
                    orders={orders}
                    back={() => refresh.current}
                    onDone={(outcome, why) => {
                      if (outcome === "applied") notify.success(tc("out.applied"));
                      else if (outcome === "rejected") notify.info(tc("out.rejected"));
                      else notify.warning(outcome === "failed" && why ? tc(`why.${why}`) : tc(`out.${outcome}`));
                      q.reload();
                    }}
                  />
                </div>
              ) : null}
              {open === a.id && a.action_type !== PLANNER ? <Opened key={a.id + a.payload_hash} id={a.id} reload={q.reload} /> : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
