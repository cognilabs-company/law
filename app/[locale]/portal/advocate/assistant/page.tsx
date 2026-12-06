"use client";

import AgentApprovals from "@/components/portal/AgentApprovals";
import AiAssistant from "@/components/portal/AiAssistant";

export default function AssistantPage() {
  return (
    <>
      <AgentApprovals role="advocate" />
      <AiAssistant />
    </>
  );
}
