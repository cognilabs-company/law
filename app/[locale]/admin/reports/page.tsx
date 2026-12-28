"use client";

import WorkspaceReports from "@/components/workspace/WorkspaceReports";
import { useAddress } from "@/i18n/navigation";
import { useAuth } from "@/lib/auth";
import { accessKey } from "@/lib/permissions";
import { departmentOf } from "@/lib/spaces";

// Reports by department (2026-12-21 web guide §10–11): GET /workspace/overview.
// Each department has its own (/crm/reports, …); /admin/reports holds all the
// account may see, side by side for the management.
export default function AdminReports() {
  const at = departmentOf(useAddress());
  const { session } = useAuth();
  return <WorkspaceReports key={`${at}|${accessKey(session)}`} only={at === "admin" ? "" : at} />;
}
