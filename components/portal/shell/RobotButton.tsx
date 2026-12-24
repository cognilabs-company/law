"use client";

import { useTranslations } from "next-intl";
import RobotAvatar from "@/components/guide/RobotAvatar";

// The way into the assistant on phones and tablets (900px and below), a
// button of the page's top bar: the AI agent for its pilot, the system
// assistant for everyone else. It used to float in the bottom corner, where
// it lay over the cards and buttons scrolling under it. Wider screens have
// the robot at the edge.
export default function RobotButton({ agent, onClick }: { agent: boolean; onClick: () => void }) {
  const ta = useTranslations("agent.win");
  const tp = useTranslations("portal.aiAssistant.panel");
  return (
    <button type="button" className="lx-robot" onClick={onClick} aria-label={agent ? ta("open") : tp("open")} title={agent ? ta("title") : tp("fullName")} data-ai-id={agent ? "agent.window.open" : "dashboard.ai-instructor.open"}>
      <RobotAvatar size={30} mood="idle" />
    </button>
  );
}
