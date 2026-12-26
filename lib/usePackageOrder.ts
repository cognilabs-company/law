"use client";

import { useRef, useState } from "react";
import { logApiError } from "@/lib/http";
import { getPackageEligibleSellers, type BackendPackage, type PackageSeller } from "@/lib/services/backend";

// Ordering a package without picking a person (guide 2026-12-26). The
// backend's package purchase still names a performer, so the first one in
// its own ranking takes the order; when that one is gone by the time of
// sending, the next is used. The name is never shown before the order.
export const PACKAGE_TRIES = 3;

export function nextPackageSeller(items: readonly PackageSeller[], refused: ReadonlySet<string>): PackageSeller | null {
  return refused.size >= PACKAGE_TRIES ? null : (items.find((s) => s.userId && s.packagePurchaseUrl && s.eligibility.eligible && !refused.has(s.userId)) ?? null);
}

export type PackageOrder = {
  // The package being prepared (its button waits).
  busy: string;
  buying: { pkg: BackendPackage; seller: PackageSeller } | null;
  // Why the package cannot be ordered now, with the codes when misconfigured.
  problem: { kind: "none" | "error" | "misconfigured"; pkg: BackendPackage } | null;
  order: (pkg: BackendPackage) => Promise<void>;
  stale: () => void;
  close: () => void;
};

export function usePackageOrder(): PackageOrder {
  const [busy, setBusy] = useState("");
  const [buying, setBuying] = useState<PackageOrder["buying"]>(null);
  const [problem, setProblem] = useState<PackageOrder["problem"]>(null);
  const refused = useRef(new Set<string>());
  const seq = useRef(0);

  async function find(pkg: BackendPackage) {
    const my = ++seq.current;
    setBusy(pkg.id);
    setProblem(null);
    try {
      const r = await getPackageEligibleSellers(pkg.id, { limit: 30 });
      if (my !== seq.current) return;
      const seller = r.unresolvedServiceCodes.length ? null : nextPackageSeller(r.items, refused.current);
      setBuying(seller ? { pkg, seller } : null);
      if (!seller) setProblem({ kind: r.unresolvedServiceCodes.length ? "misconfigured" : "none", pkg });
    } catch (e) {
      if (my !== seq.current) return;
      logApiError("package.order", e);
      setBuying(null);
      setProblem({ kind: "error", pkg });
    } finally {
      if (my === seq.current) setBusy("");
    }
  }

  return {
    busy,
    buying,
    problem,
    order: (pkg) => {
      refused.current = new Set();
      setBuying(null);
      return find(pkg);
    },
    stale: () => {
      if (!buying) return;
      refused.current.add(buying.seller.userId);
      void find(buying.pkg);
    },
    close: () => {
      seq.current++;
      setBusy("");
      setBuying(null);
      setProblem(null);
    },
  };
}
