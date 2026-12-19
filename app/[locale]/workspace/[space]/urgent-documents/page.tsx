"use client";

import { use, type ReactElement } from "react";
import { notFound } from "next/navigation";
import UrgentDocs from "@/components/urgentDocs/UrgentDocs";
import { isDocSpace } from "@/components/urgentDocs/api";

export default function UrgentDocumentsPage({ params }: { params: Promise<{ space: string }> }): ReactElement {
  const { space } = use(params);
  if (!isDocSpace(space)) notFound();
  return <UrgentDocs key={space} space={space} />;
}
