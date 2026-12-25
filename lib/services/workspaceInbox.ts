// Conversations the AI and people share (2026-12-21 web guide §7–8): who is
// answering a client now, the masked conversations marketing may read, and
// the communication policies a developer approves.
import { asArr, asDict, asStr, http } from "@/lib/http";

export const CHANNELS = ["web", "mobile", "telegram", "instagram", "facebook", "whatsapp"] as const;
export type InboxMessage = { from: "client" | "operator" | "ai"; text: string; at: string };
export type InboxThread = { id: string; channel: string; messages: InboxMessage[]; paused: boolean; until: string };
export type Policy = { id: string; channel: string; text: string; status: "pending" | "approved" | "rejected" };
export type Inbox = { threads: InboxThread[]; policies: Policy[]; channels: { channel: string; connected: boolean }[] };

export function inboxOf(raw: unknown): Inbox {
  const d = asDict(raw);
  return {
    threads: asArr(d.threads).map((v) => {
      const x = asDict(v);
      return {
        id: asStr(x.id),
        channel: asStr(x.channel) || "web",
        paused: asStr(x.status) === "paused",
        until: asStr(x.paused_until),
        messages: asArr(x.messages).map((m) => {
          const from = asStr(asDict(m).sender);
          return { from: from === "client" || from === "operator" ? from : ("ai" as const), text: asStr(asDict(m).text), at: asStr(asDict(m).at) };
        }),
      };
    }),
    policies: asArr(d.policies).map((v) => {
      const x = asDict(v);
      const s = asStr(x.status);
      return { id: asStr(x.id), channel: asStr(x.channel), text: asStr(x.text), status: s === "approved" || s === "rejected" ? s : "pending" };
    }),
    channels: asArr(d.channels).map((v) => ({ channel: asStr(asDict(v).channel), connected: asDict(v).connected === true })),
  };
}
export async function getInbox(space: "crm" | "marketing" | "developer", signal?: AbortSignal): Promise<Inbox> {
  return inboxOf(await http(`/workspace/inbox?space=${space}`, { signal }));
}
// minutes null: until an operator gives the conversation back.
export async function pauseAi(ticketId: string, minutes: number | null): Promise<void> {
  await http(`/workspace/inbox/${encodeURIComponent(ticketId)}`, { method: "POST", body: JSON.stringify({ action: "pause", minutes }) });
}
export async function resumeAi(ticketId: string): Promise<void> {
  await http(`/workspace/inbox/${encodeURIComponent(ticketId)}`, { method: "POST", body: JSON.stringify({ action: "resume" }) });
}
export const POLICY_MAX = 12_000;
export async function submitPolicy(channel: string, text: string): Promise<void> {
  await http("/workspace/policies", { method: "POST", body: JSON.stringify({ channel, text }) });
}
export async function decidePolicy(id: string, status: "approved" | "rejected"): Promise<void> {
  await http(`/workspace/policies/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ status }) });
}
// The text in force on a channel: the newest approved one (newest first).
export const inForce = (list: Policy[], channel: string): Policy | null => list.find((p) => p.channel === channel && p.status === "approved") ?? null;
