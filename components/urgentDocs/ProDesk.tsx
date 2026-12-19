"use client";

import { useRef, useState, type ReactElement } from "react";
import { DeskNote, DeskTag } from "@/components/deskFrame/DeskFrame";
import { errDetail, isConflict } from "@/lib/http";
import { isDone, money, saveResult, statusOf, when, type DocItem, type DocsState } from "./api";

function Editor({ item, onChanged, onBack }: { item: DocItem; onChanged: () => void; onBack: () => void }): ReactElement {
  const [text, setText] = useState(item.result);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState<"" | "draft" | "deliver">("");
  const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const lock = useRef(false);
  const done = isDone(item.status);
  const empty = text.trim().length === 0;

  async function run(deliver: boolean) {
    if (lock.current || empty || done) return;
    lock.current = true;
    setBusy(deliver ? "deliver" : "draft");
    setMsg(null);
    try {
      await saveResult(item.id, { text, deliver, revision: item.revision });
      setMsg({ tone: "ok", text: deliver ? "Matn mijozga topshirildi." : "Qoralama saqlandi." });
      setConfirm(false);
      onChanged();
    } catch (e) {
      setMsg({ tone: "bad", text: isConflict(e) ? "Buyurtma boshqa joyda o'zgargan. Yangilab, qayta urinib ko'ring." : errDetail(e) || "Saqlab bo'lmadi. Matn saqlanmadi, qayta urinib ko'ring." });
    } finally {
      lock.current = false;
      setBusy("");
    }
  }

  const s = statusOf(item.status);
  return (
    <div className="ud-editor">
      <button type="button" className="df-btn df-btn--quiet df-btn--sm df-split__back" onClick={onBack}>← Ro'yxatga qaytish</button>
      <div className="ud-entry__top">
        <h2 className="ud-h2">{item.title}</h2>
        <DeskTag tone={s.tone}>{s.label}</DeskTag>
      </div>
      <dl className="df-dl">
        <dt>Muddat</dt><dd>{when(item.deadlineAt)}</dd>
        <dt>Summa</dt><dd>{money(item.amount)}</dd>
        <dt>Yaratilgan</dt><dd>{when(item.createdAt)}</dd>
      </dl>
      <div className="ud-brief">
        <div className="ud-sub">Mijoz bayoni</div>
        <p className="ud-desc">{item.description || "Bayon kiritilmagan."}</p>
      </div>
      <label className="df-field">
        Hujjat matni
        <textarea className="ud-text" rows={16} value={text} onChange={(e) => setText(e.target.value)} disabled={done || !!busy} />
      </label>
      {done ? <DeskNote tone="ok">Hujjat mijozga topshirilgan, matnni o'zgartirib bo'lmaydi.</DeskNote> : null}
      {msg ? <DeskNote tone={msg.tone}>{msg.text}</DeskNote> : null}
      {!done ? (
        <div className="ud-deliver">
          <button type="button" className="df-btn" disabled={empty || !!busy} onClick={() => void run(false)}>
            {busy === "draft" ? "Saqlanmoqda…" : "Qoralamani saqlash"}
          </button>
          <div className="ud-deliver__final">
            <label className="ud-check">
              <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} disabled={!!busy} />
              <span>Matn tekshirildi, mijozga topshirishga tayyor.</span>
            </label>
            <button type="button" className="df-btn df-btn--pri" disabled={empty || !confirm || !!busy} onClick={() => void run(true)}>
              {busy === "deliver" ? "Topshirilmoqda…" : "Mijozga topshirish"}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default function ProDesk({ state, onChanged }: { state: DocsState; onChanged: () => void }): ReactElement {
  const [openId, setOpenId] = useState("");
  const current = state.items.find((i) => i.id === openId) ?? null;

  if (state.items.length === 0) return <p className="df-empty">Sizga hozircha hujjat biriktirilmagan.</p>;

  return (
    <div className="df-split" data-open={current ? "true" : "false"}>
      <div className="df-split__list">
        <ul className="df-rows">
          {state.items.map((it) => {
            const s = statusOf(it.status);
            return (
              <li key={it.id}>
                <button type="button" className="df-rowbtn" aria-current={it.id === openId} onClick={() => setOpenId(it.id)}>
                  <b>{it.title}</b>
                  <small>Muddat: {when(it.deadlineAt)}</small>
                  <span><DeskTag tone={s.tone}>{s.label}</DeskTag></span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      <div className="df-split__view">
        {current ? <Editor key={`${current.id}:${current.revision}`} item={current} onChanged={onChanged} onBack={() => setOpenId("")} /> : <p className="df-empty">Chap tomondan buyurtmani tanlang.</p>}
      </div>
    </div>
  );
}
