"use client";

import { useEffect } from "react";
import { useAuth } from "@/lib/auth";
import { useRouter } from "@/i18n/navigation";
import { rememberHere } from "@/lib/returnTo";
import { isHere } from "@/lib/spaces";
import AppDoor from "@/components/AppDoor";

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
    } else if (isHere(`/portal/${session.role}`)) router.replace(`/portal/${session.role}`);
  }, [ready, session, router]);
  if (ready && session && !isHere(`/portal/${session.role}`)) return <AppDoor />;
  return <div className="portal portal--redirect" aria-busy="true"><span className="rf__spinner" /></div>;
}
