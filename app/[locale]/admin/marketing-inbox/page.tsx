"use client";

import MarketingInbox from "@/components/workspace/MarketingInbox";
import { useAddress } from "@/i18n/navigation";
import { departmentOf } from "@/lib/spaces";

// 2026-12-21 web guide §8: GET /workspace/inbox?space=marketing|developer.
// Marketing opens it at /marketing, a developer at /developer/ai-rules.
export default function AdminMarketingInbox() {
  const at = departmentOf(useAddress());
  return <MarketingInbox key={at} only={at} />;
}
