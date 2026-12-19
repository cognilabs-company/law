import type { Metadata } from "next";
import { notFound } from "next/navigation";
import WorkspaceDashboard from "@/components/workspace/WorkspaceDashboard";
import { SPACES, SPACE_LABEL, isSpace } from "@/components/workspace/wsCore";

type Props = { params: Promise<{ locale: string; space: string }> };

export function generateStaticParams() {
  return SPACES.map((space) => ({ space }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { space } = await params;
  return { title: isSpace(space) ? `Ish maydoni: ${SPACE_LABEL[space]}` : "Ish maydoni" };
}

export default async function WorkspaceSpacePage({ params }: Props) {
  const { space } = await params;
  if (!isSpace(space)) notFound();
  return <WorkspaceDashboard key={space} space={space} />;
}
