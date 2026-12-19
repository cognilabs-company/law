"use client";

import { use, type ReactElement } from "react";
import { notFound } from "next/navigation";
import SocialDesk from "@/components/socialDesk/SocialDesk";
import { isSpace } from "@/components/socialDesk/copy";

export default function WorkspaceInboxPage({ params }: { params: Promise<{ space: string }> }): ReactElement {
  const { space } = use(params);
  if (!isSpace(space)) notFound();
  return <SocialDesk key={space} space={space} />;
}
