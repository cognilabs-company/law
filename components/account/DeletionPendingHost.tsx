"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "@/i18n/navigation";
import { setDeletionPendingHandler } from "@/lib/http";

// An account waiting for deletion gets account_deletion_pending from every
// route but its status (contract 2026-12-01 §5): wherever that happens, open
// the status screen, where the user can cancel the request.
export default function DeletionPendingHost() {
  const router = useRouter();
  const pathname = usePathname();
  const at = useRef(pathname);
  useEffect(() => {
    at.current = pathname;
  }, [pathname]);
  useEffect(() => {
    setDeletionPendingHandler(() => {
      if (!/\/account\/deletion\/?$/.test(at.current)) router.replace("/account/deletion");
    });
    return () => setDeletionPendingHandler(null);
  }, [router]);
  return null;
}
