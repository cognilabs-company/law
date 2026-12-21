"use client";

import { http } from "@/lib/http";
import { useEffect, useState } from "react";
import { useSameTickGuard } from "@/lib/useSameTickGuard";
import { intakePhone, root, write, explain, intakeEligible } from "./model";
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
  can_request_call?: boolean;
  call_state?: "queued" | "calling" | "failed" | "completed" | "cancelled" | "";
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
  const [item, update] = useState<Intake>();
  const [busy, lock] = useState(false);
  const [warning, warn] = useState("");
  const [text, set] = useState("");
  const once = useSameTickGuard();
  const phone = intakePhone(pro, item);
  useEffect(() => {
    if (busy || warning || (item && !phone.busy)) return;
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const data = await http<Intake>(path, { signal: ctrl.signal });
        if (!ctrl.signal.aborted) update(data);
      } catch (err) {
        if (!ctrl.signal.aborted) warn(explain(err));
      }
    }, item ? 6000 : 0);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [busy, warning, item, phone.busy, path]);
  const state = item?.state;

  function refresh() {
    warn("");
    set("");
    update(undefined);
  }
  async function act(action: "call" | "invite" | "reply" | "consent" | "human" | "decline") {
    if (!item || busy || !once()) return;
    if (action === "call" && (
      !phone.allowed || text.trim() ||
      !window.confirm("TH AI Agent hozir ro‘yxatdan o‘tgan telefon raqamingizga qo‘ng‘iroq qiladi. Og‘zaki javoblaringiz matnga aylantirilib, ishingiz bo‘yicha mutaxassisga yuboriladi. Istalgan payt mutaxassis bilan gaplashishni so‘rashingiz mumkin. Bunga rozimisiz?")
    )) return;
    lock(true);
    try {
      const next = action === "call"
        ? await write<Intake>(path + "/call", { revision: item.revision, consent: true })
        : action === "invite"
        ? await write<Intake>(root + "/cases/" + id + "/intake", {})
        : await write<Intake>(path, {
            action,
            revision: item.revision,
            ...(action === "reply" ? { text: text.trim() } : {}),
          });
      update(next);
      set("");
    } catch (err) {
      warn(explain(err));
    } finally {
      lock(false);
    }
  }

  if (warning) return (
    <section className="thai-intake">
      <strong>TH AI Agent</strong>
      <p role="alert">{warning}</p>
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
      {item.call_state && (
        <p role="status">{{
          queued: "Qo‘ng‘iroq navbatga qo‘yildi.",
          calling: "Qo‘ng‘iroq davom etmoqda.",
          failed: "Qo‘ng‘iroq amalga oshmadi.",
          cancelled: "Qo‘ng‘iroq bekor qilindi.",
          completed: "Qo‘ng‘iroq yakunlandi.",
        }[item.call_state]}</p>
      )}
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
          {!pro && !phone.busy && <textarea value={text} rows={3} maxLength={3000} disabled={busy}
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
        {!pro && active && !phone.busy && (
          <button type="button" data-main disabled={!text.trim()} onClick={() => act("reply")}>Javobni yuborish</button>
        )}
        {phone.allowed && (
          <button type="button" disabled={!!text.trim()} onClick={() => act("call")}>
            Telefon orqali javob berish
          </button>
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
