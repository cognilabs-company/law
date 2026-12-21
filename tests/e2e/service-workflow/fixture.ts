// Service workflow contract 2026-12-15 (backend ba0407f): mocked backend
// answers for result acceptance, private agreements, travel and complaint
// rework. Every value is made up; the shapes follow the contract and, where
// it is silent, the same guesses the mobile app made (asked in the
// questions MD).
import { ORDER_ID, financials, order } from "../fixtures";
import type { Routes } from "../mock";

export { ORDER_ID };
export const AGREEMENT_ID = "agr-11111111";
export const HASH = "a".repeat(64);
const min = (n: number) => new Date(Date.now() + n * 60_000).toISOString();

export const CAPS = { capabilities: { result_acceptance: true, private_agreements: true, travel: true } };

export const REGIONS = {
  items: [
    ["tashkent", "Toshkent shahri"], ["tashkent_region", "Toshkent viloyati"], ["karakalpakstan", "Qoraqalpog'iston Respublikasi"], ["andijan", "Andijon viloyati"],
    ["bukhara", "Buxoro viloyati"], ["fergana", "Farg'ona viloyati"], ["jizzakh", "Jizzax viloyati"], ["namangan", "Namangan viloyati"], ["navoi", "Navoiy viloyati"],
    ["kashkadarya", "Qashqadaryo viloyati"], ["samarkand", "Samarqand viloyati"], ["syrdarya", "Sirdaryo viloyati"], ["surkhandarya", "Surxondaryo viloyati"], ["khorezm", "Xorazm viloyati"],
  ].map(([key, uz]) => ({ key, labels: { uz_latn: uz, uz_cyrl: uz, ru: uz, en: uz } })),
  total: 14,
};

// A delivered result waiting for the client's decision (§1).
export function delivered(extra: Record<string, unknown> = {}) {
  return order({
    status: "completed",
    payment_status: "paid",
    completed_at: min(-33),
    result_text: "Da'vo arizasi tayyorlandi va sudga topshirish tartibi tushuntirildi.",
    rating: { available: true, deadline_at: min(87), remaining_seconds: 87 * 60 },
    rating_url: `/marketplace/me/orders/${ORDER_ID}/rating`,
    complaint: { available: true, deadline_at: min(87) },
    result_acceptance: { status: "pending", delivered_at: min(-33), deadline_at: min(87), window_minutes: 120, version: 1, decision_url: `/marketplace/me/orders/${ORDER_ID}/result-decision` },
    chat_read_only: true,
    ...extra,
  });
}

export function agreementRow(extra: Record<string, unknown> = {}) {
  return {
    id: AGREEMENT_ID,
    version: 1,
    status: "awaiting_signatures",
    template_id: "legal_help_v1",
    subject: "Ajrashish bo'yicha da'vo arizasi",
    is_current: true,
    signed_user_ids: ["u-adv"],
    signatures: [{ user_id: "u-adv", role: "lawyer", signed_at: min(-10) }],
    created_at: min(-15),
    ...extra,
  };
}

// An accepted order whose private agreement waits for signatures (§3).
export function withAgreement(signedBy: string[] = ["u-adv"], extra: Record<string, unknown> = {}) {
  return order({
    status: "paid",
    payment_status: "paid",
    can_start: true,
    agreement: { required: true, status: signedBy.length >= 2 ? "signed" : "awaiting_signatures", current: agreementRow({ signed_user_ids: signedBy }), agreements_url: `/marketplace/me/orders/${ORDER_ID}/agreements` },
    ...extra,
  });
}

export const TEMPLATES = {
  items: [
    {
      id: "legal_help_v1",
      title: "Yuridik yordam shartnomasi",
      kind: "general",
      download_url: "/private-agreements/templates/legal_help_v1/download",
      fields: [
        { key: "subject", label: "Predmet", required: true, min_length: 10 },
        { key: "scope", label: "Ish hajmi", required: true, min_length: 10 },
        { key: "terms", label: "Shartlar", required: true, min_length: 30 },
        { key: "work_deadline", label: "Muddat", required: true, min_length: 3 },
      ],
    },
    { id: "family_v1", title: "Oilaviy nizo bo'yicha shartnoma", kind: "category", download_url: "/private-agreements/templates/family_v1/download", fields: [] },
  ],
  prefill: { subject: "Ajrashish bo'yicha da'vo", work_deadline: "2026-12-20" },
  organizations: [{ id: "org-1", name: "Misolov va hamkorlar", bank_verified: true }],
  signature_methods: ["handwritten"],
};

export const SIGNING_CONTEXT = {
  contract_id: AGREEMENT_ID,
  content_hash: HASH,
  consent_text: "Men shartnoma matnini o'qidim va unga o'z qo'lim bilan imzo qo'yishga roziman.",
  signed_user_ids: ["u-adv"],
  source_url: `/private-agreements/${AGREEMENT_ID}/source`,
  signed_download_url: `/private-agreements/${AGREEMENT_ID}/signed-file`,
};

export const EVIDENCE = {
  source_hash: HASH,
  signatures: [
    { signer_user_id: "u-adv", signer_name: "Test Advokat", role: "lawyer", signed_at: "2026-12-15T10:00:00Z", image_hash: "b".repeat(64), platform: "web", device_label: "Chrome, macOS", ip: "10.0.0.1", user_agent: "Mozilla/5.0" },
  ],
};

export function agreementRoutes(state: { order: Record<string, unknown>; signed: string[] }, sent: { sign: unknown[]; create: unknown[] } = { sign: [], create: [] }): Routes {
  return {
    "/legal/compliance/capabilities": CAPS,
    [`/marketplace/me/orders/${ORDER_ID}`]: () => state.order,
    [`/marketplace/me/orders/${ORDER_ID}/financials`]: financials([{ stage: "full_payment", status: "paid", amount: 110000 }]),
    [`/marketplace/me/orders/${ORDER_ID}/agreements`]: () => ({ items: [agreementRow({ signed_user_ids: state.signed })] }),
    "/private-agreements/templates": TEMPLATES,
    [`/private-agreements/${AGREEMENT_ID}/signing-context`]: () => ({ ...SIGNING_CONTEXT, signed_user_ids: state.signed }),
    [`/private-agreements/${AGREEMENT_ID}/evidence`]: EVIDENCE,
    // The document opened before signing (a fresh preview, contract §3).
    [`/private-agreements/${AGREEMENT_ID}/source`]: { file: "agreement.docx" },
    [`POST /private-agreements/${AGREEMENT_ID}/sign`]: (b: unknown) => {
      sent.sign.push(b);
      state.signed = [...state.signed, "u-client"];
      state.order = withAgreement(state.signed);
      return { status: "signed", signed_user_ids: state.signed };
    },
    [`POST /marketplace/me/orders/${ORDER_ID}/agreements`]: (b: unknown) => (sent.create.push(b), { agreement: agreementRow({ signed_user_ids: [] }) }),
  };
}

export const SERVICE = {
  id: "s1",
  service_id: "s1",
  title: "Ajrashish bo'yicha da'vo",
  category_title: "Oila va nikoh",
  status: "active",
  configured_price: 100000,
  effective_price: 100000,
  is_marketplace_visible: true,
  travel: { consent: true, regions: ["samarkand", "bukhara"] },
};

export const SERVICE_CONFIG = {
  service_id: "s1",
  selected_price: 100000,
  maximum_price: 100000,
  minimum_listing_price: 70000,
  recommended_price: 100000,
  pricing_limits: { base_price: 100000, potential_max_price: 120000, maximum_increase_percent: 20, requirements: [] },
};

export const COMPLAINT = {
  id: "mc-1",
  status: "new",
  reason: "Natija to'liq emas, ikkita bo'lim yo'q",
  rating: 2,
  order: { id: ORDER_ID, work_id: "ADV-1", status: "completed", payment_status: "paid", price: 500000, currency: "UZS" },
  client: { id: "c-1", lexgo_id: "LGC-1", name: "Test Mijoz", phone: "+998900000005" },
  seller: { id: "s-1", lexgo_id: "LGA-1", name: "Test Advokat", phone: "+998900000006" },
  evidence: [],
  settlement: { status: "complaint_hold", gross_amount: 500000, held_amount: 300000, refunded_amount: 0, pending_refund_amount: 0, currency: "UZS" },
  allowed_actions: ["valid_rework", "partial_refund", "full_refund", "invalid", "resolved"],
  created_at: "2026-12-15T08:00:00Z",
};

export const SELLER = "u-adv";
export const PRICE = 879749;
export function shopRoutes(purchase: (b: Record<string, unknown>) => unknown = () => ({ status: 503, json: { detail: "mocked" } })): Routes {
  return {
    "/legal/compliance/capabilities": CAPS,
    "/regions": REGIONS,
    "/marketplace/lawyers": { items: [{ user_id: SELLER, name: "Test Advokat", seller_type: "advokat", region: "tashkent", rating: 4.8, reviews_count: 12, specializations: ["oila-va-nikoh"], is_verified: true }], count: 1, total: 1 },
    [`/marketplace/lawyers/${SELLER}`]: { user_id: SELLER, name: "Test Advokat", seller_type: "advokat", region: "tashkent", rating: 4.8, reviews_count: 12, is_verified: true },
    [`/marketplace/lawyers/${SELLER}/services`]: { items: [{ service_id: "svc-1", title: "Test xizmat", base_price: PRICE, selected_price: PRICE, effective_price: PRICE, currency: "UZS", category_title: "Oila va nikoh", travel: { consent: true, regions: ["samarkand"] } }] },
    "POST /marketplace/services/svc-1/quote": { base_price: PRICE, total_price: PRICE, currency: "UZS", breakdown: [] },
    [`POST /marketplace/lawyers/${SELLER}/services/svc-1/purchase-request`]: (b: unknown) => purchase(b as Record<string, unknown>),
    "/marketplace/me/orders": { items: [], total: 0 },
    "/payments/providers": { items: [{ provider: "click", enabled: true, label: "Click", status: "configured" }, { provider: "atmos", enabled: true, label: "ATMOS", status: "configured" }], fallback_provider: "click", currency: "UZS" },
  };
}
