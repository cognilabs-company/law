"use client";

import { useState, type ReactElement } from "react";
import { Check } from "lucide-react";
import { DeskTag } from "@/components/deskFrame/DeskFrame";
import { errDetail, isConflict } from "@/lib/http";
import { money, saveCatalog, statusOf, when, type CatalogEntry, type DocsState } from "./api";

type Draft = { price: string; minutes: string; enabled: boolean };

const initial = (c: CatalogEntry): Draft => ({ price: c.price == null ? "" : String(c.price), minutes: c.minutes == null ? "" : String(c.minutes), enabled: c.enabled });

function Row({ entry, onChanged }: { entry: CatalogEntry; onChanged: () => void }): ReactElement {
  const [d, setD] = useState<Draft>(() => initial(entry));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);

  const price = Number(d.price);
  const minutes = Number(d.minutes);
  const valid = Number.isInteger(price) && price > 0 && Number.isInteger(minutes) && minutes > 0;
  const dirty = d.price !== (entry.price == null ? "" : String(entry.price)) || d.minutes !== (entry.minutes == null ? "" : String(entry.minutes)) || d.enabled !== entry.enabled;
  const blocked = d.enabled && !valid;

  async function save() {
    if (busy || !dirty || !valid) return;
    setBusy(true);
    setMsg(null);
    try {
      await saveCatalog(entry.code, { price, minutes, revision: entry.revision, enabled: d.enabled });
      setMsg({ tone: "ok", text: "Saqlandi" });
      onChanged();
    } catch (e) {
      setMsg({ tone: "bad", text: isConflict(e) ? "Boshqa administrator o'zgartirgan. Sahifani yangilang." : errDetail(e) || "Saqlab bo'lmadi" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <tr>
      <td>
        <b className="ud-strong">{entry.title}</b>
        <div className="ud-sub">{entry.code}</div>
      </td>
      <td>
        <label className="ud-cell">
          <span className="df-sr">Narx, so'm</span>
          <input className="df-input ud-narrow" inputMode="numeric" value={d.price} onChange={(e) => setD({ ...d, price: e.target.value.replace(/\D/g, "") })} placeholder="Belgilanmagan" />
        </label>
      </td>
      <td>
        <label className="ud-cell">
          <span className="df-sr">Muddat, daqiqa</span>
          <input className="df-input ud-narrow" inputMode="numeric" value={d.minutes} onChange={(e) => setD({ ...d, minutes: e.target.value.replace(/\D/g, "") })} placeholder="Belgilanmagan" />
        </label>
      </td>
      <td>
        <label className="ud-switch">
          <input type="checkbox" checked={d.enabled} onChange={(e) => setD({ ...d, enabled: e.target.checked })} />
          <span>{d.enabled ? "Yoqilgan" : "O'chirilgan"}</span>
        </label>
        {blocked ? <div className="ud-sub ud-warn">Yoqish uchun narx va muddat kerak</div> : null}
      </td>
      <td className="df-num">
        <button type="button" className="df-btn df-btn--pri df-btn--sm" disabled={busy || !dirty || !valid} onClick={() => void save()}>
          {busy ? "Saqlanmoqda…" : "Saqlash"}
        </button>
        {msg ? (
          <div className={`ud-sub ${msg.tone === "bad" ? "ud-bad" : "ud-ok"}`} role={msg.tone === "bad" ? "alert" : "status"}>
            {msg.tone === "ok" ? <Check size={13} aria-hidden="true" /> : null} {msg.text}
          </div>
        ) : null}
      </td>
    </tr>
  );
}

export default function AdminCatalog({ state, onChanged }: { state: DocsState; onChanged: () => void }): ReactElement {
  return (
    <>
      <section aria-labelledby="ud-cat">
        <h2 id="ud-cat" className="ud-h2">Hujjatlar ro'yxati</h2>
        {state.catalog.length === 0 ? (
          <p className="df-empty">Hujjat turlari hali qo'shilmagan.</p>
        ) : (
          <div className="df-tablewrap">
            <table className="df-table">
              <thead>
                <tr>
                  <th scope="col">Hujjat</th>
                  <th scope="col">Narx (so'm)</th>
                  <th scope="col">Muddat (daqiqa)</th>
                  <th scope="col">Holat</th>
                  <th scope="col"><span className="df-sr">Amal</span></th>
                </tr>
              </thead>
              <tbody>
                {state.catalog.map((c) => (
                  <Row key={`${c.code}:${c.revision}`} entry={c} onChanged={onChanged} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby="ud-ord" className="ud-gap">
        <h2 id="ud-ord" className="ud-h2">Buyurtmalar</h2>
        {state.items.length === 0 ? (
          <p className="df-empty">Hozircha buyurtmalar yo'q.</p>
        ) : (
          <div className="df-tablewrap">
            <table className="df-table">
              <thead>
                <tr>
                  <th scope="col">Hujjat</th>
                  <th scope="col">Holat</th>
                  <th scope="col">Summa</th>
                  <th scope="col">Muddat</th>
                </tr>
              </thead>
              <tbody>
                {state.items.map((it) => {
                  const s = statusOf(it.status);
                  return (
                    <tr key={it.id}>
                      <td>
                        <b className="ud-strong">{it.title}</b>
                        <div className="ud-sub">Yaratilgan: {when(it.createdAt)}</div>
                      </td>
                      <td><DeskTag tone={s.tone}>{s.label}</DeskTag></td>
                      <td className="df-num">{money(it.amount)}</td>
                      <td>{when(it.deadlineAt)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {state.catalog.some((c) => !c.enabled) ? <p className="ud-sub ud-gap">O'chirilgan hujjatlar mijozlarga «mavjud emas» deb ko'rsatiladi va operator raqami taklif qilinadi.</p> : null}
    </>
  );
}
