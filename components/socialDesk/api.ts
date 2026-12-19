import { asArr, asDict, asNum, asStr, http, parseServerTime } from "@/lib/http";
import type { Space } from "./copy";

export type DeskMessage = { sender: string; text: string; at: string };
export type DeskThread = {
  id: string;
  channel: string;
  title: string;
  status: string;
  pausedUntil: string | null;
  messages: DeskMessage[];
};
export type DeskPolicy = { id: string; text: string; status: string; channel: string };
export type DeskChannel = { channel: string; connected: boolean };
export type Inbox = { threads: DeskThread[]; policies: DeskPolicy[]; channels: DeskChannel[] };

export type InboxAction =
  | { action: "reply"; text: string }
  | { action: "pause"; minutes: number | null }
  | { action: "resume" };

export function normalizeInbox(raw: unknown): Inbox {
  const d = asDict(raw);
  const threads = asArr(d.threads).map((x): DeskThread => {
    const t = asDict(x);
    const pu = t.paused_until;
    return {
      id: asStr(t.id),
      channel: asStr(t.channel),
      title: asStr(t.title),
      status: asStr(t.status).toLowerCase(),
      pausedUntil: typeof pu === "string" && pu.trim() ? pu : null,
      messages: asArr(t.messages).map((m) => {
        const mm = asDict(m);
        return { sender: asStr(mm.sender).toLowerCase(), text: asStr(mm.text), at: asStr(mm.at) };
      }),
    };
  });
  const policies = asArr(d.policies).map((x): DeskPolicy => {
    const p = asDict(x);
    return { id: asStr(p.id), text: asStr(p.text), status: asStr(p.status).toLowerCase(), channel: asStr(p.channel) };
  });
  const channels = asArr(d.channels).map((x): DeskChannel => {
    const c = asDict(x);
    return { channel: asStr(c.channel), connected: c.connected === true };
  });
  return { threads: threads.filter((t) => t.id), policies: policies.filter((p) => p.id), channels: channels.filter((c) => c.channel) };
}

export async function getInbox(space: Space, signal?: AbortSignal): Promise<Inbox> {
  const raw = await http<unknown>(`/workspace/inbox?space=${encodeURIComponent(space)}`, { signal });
  return normalizeInbox(raw);
}

export async function postInboxAction(id: string, body: InboxAction): Promise<void> {
  const payload =
    body.action === "reply"
      ? { action: "reply", text: body.text }
      : body.action === "pause"
        ? { action: "pause", minutes: body.minutes }
        : { action: "resume" };
  await http(`/workspace/inbox/${encodeURIComponent(id)}`, { method: "POST", body: JSON.stringify(payload) });
}

export async function submitPolicy(channel: string, text: string): Promise<void> {
  await http("/workspace/policies", { method: "POST", body: JSON.stringify({ channel, text }) });
}

export async function decidePolicy(id: string, status: "approved" | "rejected"): Promise<void> {
  await http(`/workspace/policies/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ status }) });
}

export type PauseState = { kind: "active" } | { kind: "until"; at: number } | { kind: "forever" };

export function pauseOf(t: DeskThread, now: number): PauseState {
  if (t.pausedUntil) {
    const at = parseServerTime(t.pausedUntil);
    if (Number.isFinite(at)) return at > now ? { kind: "until", at } : { kind: "active" };
  }
  if (t.status === "paused") return { kind: "forever" };
  return { kind: "active" };
}

export type Who = "client" | "ai" | "staff";
export function whoOf(sender: string): Who {
  if (/^(ai|bot|assistant|system)|\bai\b|bot/.test(sender)) return "ai";
  if (/client|customer|user|mijoz|lead|visitor/.test(sender)) return "client";
  return "staff";
}

const PHONE = /(\+?\d[\d\s().-]{6,}\d)/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
export function maskText(s: string): string {
  return s
    .replace(EMAIL, (m) => `${m.slice(0, 1)}•••@•••`)
    .replace(PHONE, (m) => {
      const digits = m.replace(/\D/g, "");
      if (digits.length < 7) return m;
      return `${m.startsWith("+") ? "+" : ""}${digits.slice(0, 3)}••••${digits.slice(-2)}`;
    });
}

export const clampMinutes = (n: number) => Math.min(Math.max(Math.round(asNum(n, 0)), 1), 60 * 24 * 14);
