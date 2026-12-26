"use client";

import SosDesk from "@/components/workspace/SosDesk";

// The operator's SOS desk (2026-12-21 web guide §4 A). Operators have it
// inside their own console (?view=sos); this address is for administrators.
export default function AdminSosDesk() {
  return <SosDesk />;
}
