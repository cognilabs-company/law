"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { subscribeUserEvents } from "@/lib/userSocket";
import { useTranslations } from "next-intl";
import Modal from "@/components/admin/Modal";
import { AtmosMark } from "./AtmosPay";
import { fmtUzs } from "@/lib/money";
import { goToPaymentPage } from "@/lib/services/paymentProviders";
import { isSosPaymentNotice, notifPaymentOf, type ClickPayment } from "@/lib/services/clickCheckout";

// Loaded only when a payment actually arrives: this sits on every page.
const ClickPayDialog = dynamic(() => import("./ClickPay"), { ssr: false });

type Dict = Record<string, unknown>;
const asDict = (v: unknown): Dict => (v && typeof v === "object" && !Array.isArray(v) ? (v as Dict) : {});

// Click integration §8: the client never creates an SOS payment. A call-centre
// operator does, once the situation is understood, and the client gets a
// notification with the payment and its checkout. When it arrives live, the
// Click dialog opens right away; the notifications page offers it too.
export default function ClickPaymentPrompt() {
  const { session } = useAuth();
  const client = session?.role === "client";
  const [pay, setPay] = useState<{ payment: ClickPayment; title: string; at: number } | null>(null);

  useEffect(() => {
    if (!client) return;
    return subscribeUserEvents((e) => {
      if (e.event !== "notification.created") return;
      const n = asDict(e.notification);
      const data = asDict(n.data);
      const kind = String(n.kind ?? data.event ?? "");
      if (!isSosPaymentNotice(kind, data)) return;
      const payment = notifPaymentOf(data);
      if (!payment) return;
      setPay((cur) => (cur && cur.payment.id === payment.id ? cur : { payment, title: String(n.title ?? ""), at: Date.now() }));
    });
  }, [client]);

  if (!client || !pay) return null;
  if (pay.payment.provider === "atmos") return <AtmosNoticeDialog payment={pay.payment} title={pay.title} onClose={() => setPay(null)} />;
  return <ClickPayDialog open payment={pay.payment} title={pay.title} urlIssuedAt={pay.at} aiId="sos.click" onClose={() => setPay(null)} />;
}

// An SOS payment taken through ATMOS: what it is for, the amount the backend
// sent, and the way to the ATMOS page. The app-wide return watcher reads the
// result when the client comes back (/payments/return/atmos).
export function AtmosNoticeDialog({ payment, title, onClose }: { payment: ClickPayment; title: string; onClose: () => void }) {
  const t = useTranslations("atmosPay");
  const [busy, setBusy] = useState(false);
  return (
    <Modal open onClose={onClose} title={t("title")} description={title || undefined} icon={<AtmosMark label="ATMOS" />} size="sm" aiId="sos.atmos">
      <div className="cform" style={{ maxWidth: "none" }}>
        {payment.amount > 0 ? (
          <p className="atmos-amount">
            <b>{fmtUzs(payment.amount)}</b> {payment.currency === "UZS" ? "so'm" : payment.currency}
          </p>
        ) : null}
        <ol className="advmuted" style={{ margin: 0, paddingLeft: 18 }}>
          <li>{t("steps.open")}</li>
          <li>{t("steps.card")}</li>
          <li>{t("steps.back")}</li>
        </ol>
        <button
          type="button"
          className="btn btn--pri btn--full btn--lg"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            goToPaymentPage(payment.url, payment.id, payment.amount);
          }}
        >
          {busy ? t("opening") : t("open")}
        </button>
      </div>
    </Modal>
  );
}
