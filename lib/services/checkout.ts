// Checkout helpers shared by the purchase screens. Every paid action goes
// through its own domain endpoint (plans, marketplace purchases, documents,
// promotions, call extensions — 2026-11-21 contract §1.3), which answers with
// the payment and its provider page. The generic POST /payments is staff-only
// (403 provider_payment_requires_domain_checkout for a client) and is no
// longer used from here. The demo flows stay behind isDemoCheckout().
import { isDemoCheckout, type PaymentIntent } from "./backend";

export { isDemoCheckout };
export type { PaymentIntent };
