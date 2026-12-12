"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { ApiError } from "@/lib/http";
import {
  changeAgentWorkflow,
  listAgentWorkflows,
  retryAgentWorkflowOrder,
  startAgentWorkflow,
  type AgentWorkflow,
} from "@/lib/services/agentWorkflows";
import { listMarketplaceOrdersPage, type MarketOrder } from "@/lib/services/marketplace";

const ORDER_PAGE_SIZE = 50;
const MAX_ORDERS = 10;

export function AgentWorkflows() {
  const t = useTranslations("agentWorkflows");
  const [items, setItems] = useState<AgentWorkflow[]>();
  const [orders, setOrders] = useState<MarketOrder[]>([]);
  const [moreOrders, setMoreOrders] = useState(true);
  const [selected, setSelected] = useState<string[]>([]);
  const [goal, setGoal] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(false);
  const [hidden, setHidden] = useState(false);
  const pending = useRef(false);
  const keys = useRef(new Map<string, string>());

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    async function refresh() {
      try {
        const workflows = await listAgentWorkflows(controller.signal);
        if (controller.signal.aborted) return;
        if (!pending.current) setItems(workflows);
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
          setHidden(true);
          return;
        }
        setProblem(true);
      }
      timer = setTimeout(() => void refresh(), 7000);
    }
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, []);

  async function update(work: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setProblem(false);
    try {
      await work();
    } catch {
      setProblem(true);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function loadOrders() {
    await update(async () => {
      const result = await listMarketplaceOrdersPage("seller", { limit: ORDER_PAGE_SIZE, offset: orders.length });
      setOrders((previous) => [...previous, ...result.items]);
      setMoreOrders(result.items.length === ORDER_PAGE_SIZE && result.count > orders.length);
    });
  }

  function replace(workflow: AgentWorkflow) {
    setItems((previous) => [workflow, ...(previous ?? []).filter((item) => item.id !== workflow.id)]);
  }

  async function keyed(signature: string, perform: (key: string) => Promise<AgentWorkflow>) {
    await update(async () => {
      const key = keys.current.get(signature) ?? crypto.randomUUID();
      keys.current.set(signature, key);
      replace(await perform(key));
      keys.current.delete(signature);
    });
  }

  function change(id: string, action: "pause" | "resume" | "cancel") {
    return update(async () => replace(await changeAgentWorkflow(id, action)));
  }

  if (hidden) return null;
  return (
    <section className="seller1920-card" aria-label={t("title")}>
      <h2>{t("title")}</h2>
      {problem ? <p role="alert">{t("error")}</p> : null}
      {items ? (
        <>
          <form onSubmit={(event) => {
            event.preventDefault();
            const text = goal.trim();
            if (!text || !selected.length) return;
            void keyed(JSON.stringify([selected, text]), async (key) => {
              const workflow = await startAgentWorkflow(selected, text, key);
              setSelected([]);
              setGoal("");
              return workflow;
            });
          }}>
            <label>{t("goal")}<textarea required maxLength={2000} value={goal} disabled={busy} onChange={(event) => setGoal(event.target.value)} /></label>
            <fieldset disabled={busy}>
              <legend>{t("orders", { count: selected.length })}</legend>
              {orders.map((order) => (
                <button type="button" key={order.id} aria-pressed={selected.includes(order.id)} disabled={selected.length >= MAX_ORDERS && !selected.includes(order.id)}
                  onClick={() => setSelected((previous) => previous.includes(order.id) ? previous.filter((id) => id !== order.id) : [...previous, order.id])}>
                  {order.serviceTitle || order.workId || order.id}{order.clientName ? ` · ${order.clientName}` : ""}
                </button>
              ))}
              {moreOrders ? <button type="button" onClick={() => void loadOrders()}>{t("loadOrders")}</button> : null}
            </fieldset>
            <button type="submit" disabled={busy || !selected.length || !goal.trim()}>{t("start")}</button>
          </form>
          <ul>
            {items.map((workflow) => (
              <li key={workflow.id}>
                <h3>{workflow.goal}</h3>
                <p>{t.has(`status.${workflow.status}`) ? t(`status.${workflow.status}`) : workflow.status}</p>
                {["queued", "running"].includes(workflow.status) ? <button type="button" disabled={busy} onClick={() => void change(workflow.id, "pause")}>{t("pause")}</button> : null}
                {workflow.status === "paused" ? <button type="button" disabled={busy} onClick={() => void change(workflow.id, "resume")}>{t("resume")}</button> : null}
                {["queued", "running", "paused", "attention"].includes(workflow.status) ? <button type="button" disabled={busy} onClick={() => void change(workflow.id, "cancel")}>{t("cancel")}</button> : null}
                <ul>
                  {workflow.items.map((item) => (
                    <li key={item.orderId}>
                      <span>{orders.find((order) => order.id === item.orderId)?.workId || item.orderId}</span>{" "}
                      <span>{t.has(`status.${item.status}`) ? t(`status.${item.status}`) : item.status}</span>{" "}
                      {item.error ? <span role="status">{item.error}</span> : null}
                      {item.status === "failed" && workflow.status === "attention" ? <button type="button" disabled={busy} onClick={() => void keyed(`${workflow.id}:${item.orderId}`, (key) => retryAgentWorkflowOrder(workflow.id, item.orderId, key))}>{t("retry")}</button> : null}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </>
      ) : !problem ? <p role="status">{t("loading")}</p> : null}
    </section>
  );
}
