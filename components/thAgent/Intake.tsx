"use client";

import { useState } from "react";
import { useSameTickGuard } from "@/lib/useSameTickGuard";
import { useData, root, write, explain, intakeEligible } from "./model";
import "./intake.css";

const labels = {
  unavailable: "Mijozga qisqa savolnoma taklif qiling.",
  pending: "Mijoz roziligi kutilmoqda",
  active: "Savolnoma davom etmoqda",
  human: "Suhbatni mutaxassis davom ettiradi.",
  declined: "Savolnoma rad etildi.",
  completed: "Javoblar mutaxassisga yetkazildi.",
};

type Intake = {
  order_id: string;
  state: keyof typeof labels;
  revision: number;
  disclosure: string;
  question: string;
  answers: { question: string; text: string }[];
};

export function IntakePanel({ order, status, pro = false }: {
  order: string;
  status: string;
  pro?: boolean;
}) {
  if (!intakeEligible(order, status)) return null;
  return <Interview key={order} order={order} pro={pro} />;
}

function Interview({ order, pro }: { order: string; pro: boolean }) {
  const id = encodeURIComponent(order);
  const path = root + "/intake/" + id;
  const { data, error, reload } = useData<Intake>(path);
  const [updated, setUpdated] = useState<Intake>();
  const [busy, lock] = useState(false);
  const [warning, warn] = useState("");
  const [text, set] = useState("");
  const once = useSameTickGuard();
  const item = updated && (!data || updated.revision > data.revision) ? updated : data;
  const state = item?.state;

  function refresh() {
    warn("");
    set("");
    reload();
  }
  async function act(action: "invite" | "reply" | "consent" | "human" | "decline") {
    if (!item || busy || !once()) return;
    lock(true);
    try {
      const next = action === "invite"
        ? await write<Intake>(root + "/cases/" + id + "/intake", {})
        : await write<Intake>(path, {
            action,
            revision: item.revision,
            ...(action === "reply" ? { text: text.trim() } : {}),
          });
      setUpdated(next);
      set("");
    } catch (err) {
      warn(explain(err));
    } finally {
      lock(false);
    }
  }

  if (error || warning) return (
    <section className="thai-intake">
      <strong>TH AI Agent</strong>
      <p role="alert">{error || warning}</p>
      <button type="button" onClick={refresh}>Holatni yangilash</button>
    </section>
  );
  if (!item || !state || item.order_id !== order || (!pro && state === "unavailable")) return null;
  const pending = state === "pending";
  const active = state === "active";
  return (
    <section className="thai-intake" aria-busy={busy}>
      <strong>TH AI Agent · Savolnoma</strong>
      <p role="status">{pending && !pro ? item.disclosure : labels[state]}</p>
      {!!item.answers.length && (
        <details>
          <summary>Javoblar ({item.answers.length})</summary>
          {item.answers.map(({ question, text }, i) => (
            <div key={i}><b>{question}</b><p>{text}</p></div>
          ))}
        </details>
      )}
      {active && item.question && (
        <label>
          {item.question}
          {!pro && <textarea value={text} rows={3} maxLength={3000} disabled={busy}
            onChange={(e) => set(e.target.value)} placeholder="Javobingiz" />}
        </label>
      )}
      <fieldset disabled={busy}>
        {pro && state === "unavailable" && (
          <button type="button" data-main onClick={() => act("invite")}>Mijozga taklif yuborish</button>
        )}
        {pro && (active || pending) && <button type="button" onClick={refresh}>Yangilash</button>}
        {!pro && pending && (
          <button type="button" data-main onClick={() => act("consent")}>Roziman, boshlash</button>
        )}
        {!pro && active && (
          <button type="button" data-main disabled={!text.trim()} onClick={() => act("reply")}>Javobni yuborish</button>
        )}
        {!pro && (active || pending) && (
          <>
            <button type="button" onClick={() => act("human")}>Mutaxassis bilan gaplashish</button>
            <button type="button" onClick={() => act("decline")}>Rad etish</button>
          </>
        )}
      </fieldset>
    </section>
  );
}
