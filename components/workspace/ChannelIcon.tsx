import type { ReactNode } from "react";
import { Globe, MessageCircle, Send, Smartphone } from "lucide-react";
import { Tile, type Tone } from "@/components/ui/fresh";

const line = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" } as const;
// House line icons for the networks (no brand assets).
const LOOK: Record<string, { tone: Tone; icon: ReactNode }> = {
  web: { tone: "blue", icon: <Globe /> },
  mobile: { tone: "violet", icon: <Smartphone /> },
  telegram: { tone: "teal", icon: <Send /> },
  instagram: { tone: "rose", icon: <svg {...line}><rect x="3" y="3" width="18" height="18" rx="5.5" /><circle cx="12" cy="12" r="4" /><path d="M17 7h.01" /></svg> },
  facebook: { tone: "blue", icon: <svg {...line}><path d="M17 3h-2.5A4.5 4.5 0 0 0 10 7.5V21M6.5 12.5H15" /></svg> },
  whatsapp: { tone: "green", icon: <svg {...line}><path d="M3 21l1.7-4.8A9 9 0 1 1 8 19.6z" /><path d="M9 8.6c0 3.6 2.8 6.4 6.4 6.4l.6-1.9-2.2-1-1 1a5 5 0 0 1-2-2l1-1-1-2.2z" /></svg> },
};

/** Where a conversation or a rule lives. */
export default function ChannelIcon({ channel, px, solid }: { channel: string; px?: number; solid?: boolean }) {
  const look = LOOK[channel] ?? { tone: "slate" as const, icon: <MessageCircle /> };
  return <Tile tone={look.tone} px={px} solid={solid}>{look.icon}</Tile>;
}
