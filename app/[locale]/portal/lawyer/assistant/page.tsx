"use client";

import AiAssistant from "@/components/portal/AiAssistant";
import AgentControls from "@/components/portal/agent/AgentControls";

// The AI workspace, then the agent's own controls (workflows, scoped
// authority, document packages) — shown only while the agent pilot answers.
export default function AssistantPage() {
  return (
    <>
      <AiAssistant />
      <AgentControls />
    </>
  );
}
