"use client";

import { useEffect } from "react";
import { useAuth } from "@/lib/auth";
import { useRouter } from "@/i18n/navigation";
import { rememberHere } from "@/lib/returnTo";

// The professionals' entry (web guide §1): the role decides which cabinet
// opens. Its own host, once connected, opens here too.
export default function ProIndex() {
  const { session, ready } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (!ready) return;
    if (!session) {
      rememberHere(false);
      router.replace("/login");
    } else router.replace(`/portal/${session.role}`);
  }, [ready, session, router]);
  return <div className="portal portal--redirect" aria-busy="true"><span className="rf__spinner" /></div>;
}
