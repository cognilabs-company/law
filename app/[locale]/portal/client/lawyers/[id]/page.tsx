import DirectoryGate from "@/components/services/DirectoryGate";
import SellerProfile from "@/components/marketplace/SellerProfile";

type Props = { params: Promise<{ locale: string; id: string }> };

export default async function Page({ params }: Props) {
  const { id } = await params;
  const person = decodeURIComponent(id);
  return (
    <DirectoryGate inPortal person={person}>
      <SellerProfile userId={person} variant="portal" />
    </DirectoryGate>
  );
}
