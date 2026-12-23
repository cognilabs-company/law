import { leadHref } from "@/components/ccx/crm/nav";
import { isCallCenterUser, sessionRoles, type Session } from "@/lib/auth";

// The customer's card, from the phone: in the operator's workspace its own
// lead view; from any other page the CRM's lead page (an operator is led
// back into the workspace from there), for those who may open it.
export function leadCardHref(id: string | null | undefined, inWorkspace: boolean, session: Session | null): string | null {
  if (!id) return null;
  if (inWorkspace) return leadHref(id);
  const may = sessionRoles(session).includes("superadmin") || isCallCenterUser(session) || !!session?.permissions?.includes("crm.leads.view");
  return may ? `/admin/crm/leads/${encodeURIComponent(id)}` : null;
}
