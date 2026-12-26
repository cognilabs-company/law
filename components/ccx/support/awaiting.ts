import { isAborted, logApiError } from "@/lib/http";
import { isActiveTicket, listSupportQueue, SUPPORT_PAGE_MAX, type SupportTicket } from "@/lib/services/support";
import { getInbox, type InboxThread } from "@/lib/services/workspaceInbox";

// "Waiting for a reply" (guide 7.1): open tickets where the client wrote
// last. The ticket list does not say who wrote last, so it is read from the
// conversations of the inbox. A ticket the inbox leaves out (it carries the
// 100 newest) or an operator without the inbox falls back to unread messages.
const PAGES_MAX = 5;

export function markAwaiting(items: SupportTicket[], threads: InboxThread[]): SupportTicket[] {
  const last = new Map(threads.filter((x) => x.messages.length).map((x) => [x.id, x.messages[x.messages.length - 1].from]));
  return items.map((tk) => {
    const from = last.get(tk.id);
    return { ...tk, awaiting: isActiveTicket(tk) && (from ? from === "client" : tk.unreadCount > 0) };
  });
}

// `team`: every operator's taken tickets, for whoever supervises the desk.
export async function loadAwaiting(signal?: AbortSignal, team = false): Promise<SupportTicket[]> {
  const own = async () => {
    const out: SupportTicket[] = [];
    for (let i = 0; i < PAGES_MAX; i++) {
      const page = await listSupportQueue({ status: "active", assignedToMe: !team, offset: i * SUPPORT_PAGE_MAX, limit: SUPPORT_PAGE_MAX }, signal);
      out.push(...page.items);
      if (!page.hasMore || !page.items.length) break;
    }
    return out;
  };
  const threads = getInbox("crm", signal).then(
    (x) => x.threads,
    (e: unknown) => {
      if (!isAborted(e)) logApiError("workspace.inbox", e);
      return [] as InboxThread[];
    },
  );
  const [items, talks] = await Promise.all([own(), threads]);
  return markAwaiting(items, talks).filter((x) => x.awaiting && x.operatorUserId);
}
