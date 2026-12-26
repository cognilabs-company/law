"use client";

import RefundDesk from "@/components/workspace/RefundDesk";
import PaymentProviders from "@/components/admin/payments/PaymentProviders";

export default function AdminPayments() {
  return (
    <>
      <PaymentProviders />
      <RefundDesk />
    </>
  );
}
