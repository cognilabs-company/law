import { Suspense } from "react";
import ClientHelp from "@/components/support/ClientHelp";

type Props = { params: Promise<{ locale: string; ticketId: string }> };

export default async function Page({ params }: Props) {
  const { ticketId } = await params;
  return (
    <Suspense fallback={null}>
      <ClientHelp ticketId={decodeURIComponent(ticketId)} />
    </Suspense>
  );
}
