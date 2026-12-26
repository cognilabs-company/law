import { setRequestLocale } from "next-intl/server";
import ClientCasePage from "@/components/sos/ClientCasePage";

type Props = { params: Promise<{ locale: string; id: string }> };

// One SOS case of the client (2026-12-21 web contract §2): a call for help,
// an urgent document or a consultation with a visit.
export default async function Page({ params }: Props) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const caseId = decodeURIComponent(id);
  return <ClientCasePage key={caseId} id={caseId} />;
}
