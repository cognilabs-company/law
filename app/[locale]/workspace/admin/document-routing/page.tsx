"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import DeskFrame, { DeskNote, DeskSkeleton } from "@/components/deskFrame/DeskFrame";
import { http, isForbidden } from "@/lib/http";

type Entry = { id: string; title: string; kind: string; need: string; revision: number };
type Queue = { items: Entry[]; specialties: string[] };

export default function RoutingPage() {
  const [queue, setQueue] = useState<Queue | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const path = "/workspace/document-routing";
  const refresh = useCallback(async (signal?: AbortSignal) => {
    setError("");
    setBusy(true);
    try {
      const data = await http<Queue>(path, { signal });
      if (!signal?.aborted) setQueue(data);
    } catch (e) {
      if (!signal?.aborted) {
        setQueue(null);
        setError(isForbidden(e) ? "Hujjatlarni taqsimlash uchun ruxsat kerak." : "Arizalarni yuklab bo‘lmadi.");
      }
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal);
    return () => controller.abort();
  }, [refresh]);

  async function submit(e: FormEvent<HTMLFormElement>, item: Entry) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    if (busy || !window.confirm("Yo‘nalishni tasdiqlab, arizani mos mutaxassislarga yuborasizmi?")) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await http<{ eligible: number }>(path + "/" + encodeURIComponent(item.id), {
        method: "PUT",
        body: JSON.stringify({ direction: form.get("direction"), specialty: form.get("specialty"),
          procedural: form.get("type") === "procedural", revision: item.revision }),
      });
      setMessage(result.eligible ? "Arizani ko‘radigan mutaxassislar soni — " + result.eligible : "Yo‘nalish saqlandi. Mos navbatchi ish boshlaganda ariza ko‘rinadi.");
      await refresh();
    } catch {
      setError("Saqlanmadi. Navbatni yangilang va ariza holatini tekshiring.");
      setBusy(false);
    }
  }
  return (
    <DeskFrame title="Hujjatlarni taqsimlash" lead="Har bir arizaning yo‘nalishini aniqlang. Protsessual hujjatlarni faqat advokatlar oladi."
      back={{ href: "/workspace/admin", label: "Boshqaruv" }} busy={busy}
      actions={<button className="df-btn" disabled={busy} onClick={() => void refresh()}>Yangilash</button>}>
      {error && <DeskNote tone="bad">{error}</DeskNote>}
      {message && <DeskNote tone="ok">{message}</DeskNote>}
      {!queue && busy && <DeskSkeleton />}
      {queue?.items.length === 0 && <DeskNote>Yo‘nalish kutayotgan arizalar yo‘q.</DeskNote>}
      {queue?.items.map(item => (
        <form className="df-card" style={{ marginBottom: 16 }} key={item.id} onSubmit={e => void submit(e,item)}>
          <div className="df-card__h"><h2>{item.title}</h2></div>
          <div className="df-card__b">
            <p style={{ overflowWrap: "anywhere" }}>{[item.kind,item.need].filter(Boolean).join(" · ")}</p>
            <div style={{ display: "grid", gap: 14, gridTemplateColumns: "repeat(auto-fit,minmax(min(220px,100%),1fr))", marginBottom: 14 }}>
              <label className="df-field">Yo‘nalish<select name="direction" required defaultValue="">
                <option value="">Tanlang</option><option value="civil">Fuqarolik</option><option value="economic">Iqtisodiy</option>
                <option value="criminal">Jinoiy</option><option value="administrative">Ma’muriy</option>
              </select></label>
              <label className="df-field">Hujjat turi<select name="type" required defaultValue="">
                <option value="">Tanlang</option><option value="procedural">Protsessual</option><option value="regular">Boshqa hujjat</option>
              </select></label>
              <label className="df-field">Ixtisoslik<select name="specialty">
                <option value="">Belgilanmagan</option>{queue.specialties.map(name => <option key={name}>{name}</option>)}
              </select></label>
            </div>
            <button className="df-btn df-btn--pri" disabled={busy}>Tasdiqlash va yuborish</button>
          </div>
        </form>
      ))}
    </DeskFrame>
  );
}
