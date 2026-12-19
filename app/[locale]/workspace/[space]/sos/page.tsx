"use client";

import { use, type ReactElement } from "react";
import { notFound } from "next/navigation";
import SosDesk from "@/components/sosDesk/SosDesk";
import { isSosSpace } from "@/components/sosDesk/api";

export default function WorkspaceSosPage({ params }: { params: Promise<{ space: string }> }): ReactElement {
  const { space } = use(params);
  if (!isSosSpace(space)) notFound();
  return <SosDesk key={space} space={space} />;
}
