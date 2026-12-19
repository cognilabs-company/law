"use client";

import { useRef, useState, type ReactElement } from "react";
import { Check, Copy, Download, ExternalLink, Phone } from "lucide-react";
import { DeskNote, DeskTag } from "@/components/deskFrame/DeskFrame";
import { errDetail } from "@/lib/http";
import {
  createDoc, duration, isDone, money, OPERATOR_LABEL, OPERATOR_TEL, safePayUrl, statusOf, when,
  type CatalogEntry, type DocItem, type DocProvider, type DocsState,
} from "./api";

const MIN_LEN = 20;
const orderable = (c: CatalogEntry) => c.enabled && c.price != null && c.price > 0 && c.minutes != null && c.minutes > 0;

function PayLink({ url }: { url: string | null }): ReactElement | null {
  const safe = safePayUrl(url);
  if (!safe) return null;
  return (
    <a className="df-btn df-btn--pri df-btn--sm" href={safe} target="_blank" rel="noopener noreferrer">
      To'lovga o'tish <ExternalLink size={14} aria-hidden="true" />
    </a>
  );
}

function ResultBox({ item }: { item: DocItem }): ReactElement {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(item.result);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }
  function download() {
    const url = URL.createObjectURL(new Blob([item.result], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(item.title || "hujjat").replace(/[^\p{L}\p{N}]+/gu, "-").toLowerCase()}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }
  return (
    <div className="ud-result">
      <pre className="ud-pre" tabIndex={0} aria-label="Tayyor hujjat matni">{item.result}</pre>
      <div className="ud-actions">
        <button type="button" className="df-btn df-btn--sm" onClick={() => void copy()}>
          {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
          {copied ? "Nusxalandi" : "Nusxalash"}
        </button>
        <button type="button" className="df-btn df-btn--sm" onClick={download}>
          <Download size={15} aria-hidden="true" /> Yuklab olish (.txt)
        </button>
      </div>
    </div>
  );
}

export default function ClientOrder({ state, onChanged }: { state: DocsState; onChanged: () => void }): ReactElement {
  const [code, setCode] = useState("");
  const [description, setDescription] = useState("");
  const [provider, setProvider] = useState<DocProvider>("click");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [created, setCreated] = useState<DocItem | null>(null);
  const lock = useRef(false);

  const chosen = state.catalog.find((c) => c.code === code && orderable(c)) ?? null;
  const longEnough = description.trim().length >= MIN_LEN;
  const ready = !!chosen && longEnough && confirmed && !busy;
  const anyOrderable = state.catalog.some(orderable);

  async function submit() {
    if (lock.current || !chosen) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const item = await createDoc({ code: chosen.code, revision: chosen.revision, description: description.trim(), provider });
      setCreated(item);
      setDescription("");
      setConfirmed(false);
      setCode("");
      onChanged();
    } catch (e) {
      setError(errDetail(e) || "Buyurtmani yuborib bo'lmadi. Narx yoki shartlar o'zgargan bo'lishi mumkin — sahifani yangilab, qayta urinib ko'ring.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      {created ? (
        <DeskNote tone="ok" action={<PayLink url={created.paymentUrl} />}>
          Buyurtma qabul qilindi: «{created.title}». {safePayUrl(created.paymentUrl) ? "Ishni boshlash uchun to'lovni amalga oshiring." : "To'lov havolasi tayyor bo'lgach, quyidagi ro'yxatda ko'rinadi."}
        </DeskNote>
      ) : null}

      <section className="ud-order" aria-labelledby="ud-pick">
        <div className="ud-order__pick">
          <h2 id="ud-pick" className="ud-h2">1. Hujjatni tanlang</h2>
          {state.catalog.length === 0 ? <p className="df-empty">Hujjat turlari hozircha mavjud emas.</p> : null}
          <div role="radiogroup" aria-labelledby="ud-pick" className="ud-choices">
            {state.catalog.map((c) => {
              const ok = orderable(c);
              return (
                <label key={c.code} className="ud-choice" data-on={code === c.code} data-off={!ok}>
                  <input type="radio" name="doc" value={c.code} checked={code === c.code} disabled={!ok} onChange={() => setCode(c.code)} />
                  <span className="ud-choice__body">
                    <b>{c.title}</b>
                    {ok ? (
                      <small>{money(c.price as number)} · tayyorlash muddati: {duration(c.minutes as number)}</small>
                    ) : (
                      <small>Hozircha mavjud emas</small>
                    )}
                  </span>
                </label>
              );
            })}
          </div>
          {!anyOrderable && state.catalog.length > 0 ? (
            <DeskNote tone="warn" action={<a className="df-btn df-btn--sm" href={`tel:${OPERATOR_TEL}`}><Phone size={15} aria-hidden="true" />{OPERATOR_LABEL}</a>}>
              Narxlar hozircha belgilanmagan. Operator bilan bog'lanib, hujjatni telefon orqali buyurtma qiling.
            </DeskNote>
          ) : (
            <p className="ud-sub">
              Kerakli hujjat ro'yxatda yo'qmi? <a className="df-link" href={`tel:${OPERATOR_TEL}`}>Operatorga qo'ng'iroq qiling: {OPERATOR_LABEL}</a>
            </p>
          )}
        </div>

        <form className="ud-order__form" onSubmit={(e) => { e.preventDefault(); if (ready) void submit(); }} noValidate>
          <h2 className="ud-h2">2. Vaziyatni yozing</h2>
          <label className="df-field">
            Nima sodir bo'lgani va qanday hujjat kerakligi
            <textarea
              rows={7}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              disabled={busy}
              placeholder="Masalan: ish raqami, ishning bosqichi, kim va qachon ushlangani, nima so'ralayotgani."
              aria-describedby="ud-count"
            />
          </label>
          <div id="ud-count" className="ud-sub" aria-live="polite">
            {longEnough ? "Yetarli." : `Kamida ${MIN_LEN} ta belgi yozing (hozir ${description.trim().length}).`}
          </div>

          <fieldset className="ud-fieldset">
            <legend>To'lov usuli</legend>
            <div className="ud-seg">
              {(["click", "atmos"] as const).map((p) => (
                <label key={p} data-on={provider === p}>
                  <input type="radio" name="provider" value={p} checked={provider === p} onChange={() => setProvider(p)} disabled={busy} />
                  {p === "click" ? "Click" : "Atmos"}
                </label>
              ))}
            </div>
          </fieldset>

          <div className="ud-summary" aria-live="polite">
            {chosen ? (
              <dl className="df-dl">
                <dt>Hujjat</dt><dd>{chosen.title}</dd>
                <dt>Narx</dt><dd><b>{money(chosen.price as number)}</b></dd>
                <dt>Muddat</dt><dd>{duration(chosen.minutes as number)} ichida</dd>
              </dl>
            ) : (
              <span className="ud-sub">Narx va muddatni ko'rish uchun hujjatni tanlang.</span>
            )}
          </div>

          <label className="ud-check">
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} disabled={busy} />
            <span>Ma'lumotlar to'g'ri ekanini tasdiqlayman va ko'rsatilgan narx hamda muddatga roziman.</span>
          </label>

          {error ? <DeskNote tone="bad">{error}</DeskNote> : null}
          <button type="submit" className="df-btn df-btn--pri" disabled={!ready} aria-disabled={!ready}>
            {busy ? "Yuborilmoqda…" : "Buyurtma berish"}
          </button>
        </form>
      </section>

      <section className="ud-history" aria-labelledby="ud-hist">
        <h2 id="ud-hist" className="ud-h2">Oldingi buyurtmalar</h2>
        {state.items.length === 0 ? (
          <p className="df-empty">Siz hali hujjat buyurtma qilmagansiz.</p>
        ) : (
          <ul className="df-rows ud-list">
            {state.items.map((it) => {
              const s = statusOf(it.status);
              const pay = !isDone(it.status) && safePayUrl(it.paymentUrl);
              return (
                <li key={it.id} className="ud-entry">
                  <div className="ud-entry__top">
                    <div>
                      <b className="ud-strong">{it.title}</b>
                      <div className="ud-sub">
                        {when(it.createdAt)} · {money(it.amount)}
                        {it.deadlineAt ? ` · muddat: ${when(it.deadlineAt)}` : ""}
                      </div>
                    </div>
                    <DeskTag tone={s.tone}>{s.label}</DeskTag>
                  </div>
                  {it.description ? <p className="ud-desc">{it.description}</p> : null}
                  {pay ? <div className="ud-actions"><PayLink url={it.paymentUrl} /></div> : null}
                  {it.result ? <ResultBox item={it} /> : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}
