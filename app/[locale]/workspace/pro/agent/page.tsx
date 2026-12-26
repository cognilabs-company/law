"use client";

import { useEffect } from "react";
import { useAuth } from "@/lib/auth";
import { useRouter } from "@/i18n/navigation";

// The TH AI Agent guide's address for the professional's agent. The page
// itself lives in each cabinet, so the role decides which one opens; anybody
// else goes to their own cabinet. What the address carried (?order=…&tab=…)
// goes along.
export default function ProAgentIndex() {
  const { session, ready } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (!ready) return;
    const role = session?.role;
    if (!role) router.replace("/login");
    else router.replace(role === "advocate" || role === "lawyer" ? `/portal/${role}/agent${window.location.search}` : `/portal/${role}`);
  }, [ready, session, router]);
  return null;
}
