"use client";

import { useCallback, useEffect, useState, type ReactElement } from "react";
import { RefreshCw } from "lucide-react";
import DeskFrame, { DeskNote, DeskSkeleton } from "@/components/deskFrame/DeskFrame";
import { errDetail, isAborted } from "@/lib/http";
import { getDocs, type DocSpace, type DocsState } from "./api";
import ClientOrder from "./ClientOrder";
import ProDesk from "./ProDesk";
import AdminCatalog from "./AdminCatalog";
import "./urgentDocs.css";

export default function UrgentDocs({ space }: { space: DocSpace }): ReactElement {
  const [state, setState] = useState<DocsState | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      setState(await getDocs(signal));
      setError("");
    } catch (e) {
      if (isAborted(e)) return;
      setError(errDetail(e) || "Ma'lumotlarni yuklab bo'lmadi. Aloqani tekshirib, qayta urinib ko'ring.");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const ac = new AbortController();
    void load(ac.signal);
    return () => ac.abort();
  }, [load]);

  const manage = state?.manage === true && space==="admin";
  const client = !!state && !manage && state.role === "client";

  const title = manage ? "Shoshilinch hujjatlar narxi va muddati" : client ? "Jinoyat ishi bo‘yicha shoshilinch hujjat" : "Shoshilinch hujjatlar";
  const lead = manage
    ? "Har bir hujjat uchun narx, tayyorlash muddati va mavjudligini belgilang."
    : client
      ? "Jinoyat jarayoni uchun hujjat tanlang, vaziyatni yozing. Advokat belgilangan muddatda tayyorlab beradi."
      : "Sizga biriktirilgan hujjat buyurtmalari. Matnni tayyorlang, qoralamani saqlang va tayyor bo'lgach topshiring.";

  return (
    <DeskFrame
      title={title}
      lead={state ? lead : undefined}
      busy={loading}
      wide={manage || (!client && !!state)}
      actions={
        <button type="button" className="df-btn df-btn--sm" onClick={() => void load()} disabled={loading}>
          <RefreshCw size={15} aria-hidden="true" />
          Yangilash
        </button>
      }
    >
      {error ? <DeskNote tone="bad">{error}</DeskNote> : null}
      {!state && loading ? <DeskSkeleton rows={3} /> : null}
      {state && manage ? <AdminCatalog state={state} onChanged={() => load()} /> : null}
      {state && !manage && client ? <ClientOrder state={state} onChanged={() => load()} /> : null}
      {state && !manage && !client ? <ProDesk state={state} onChanged={() => load()} /> : null}
    </DeskFrame>
  );
}
