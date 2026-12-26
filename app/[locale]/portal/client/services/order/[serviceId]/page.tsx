import ServiceCheckout from "@/components/checkout/ServiceCheckout";

type Props = { params: Promise<{ locale: string; serviceId: string }> };

export default async function Page({ params }: Props) {
  const { serviceId } = await params;
  return <ServiceCheckout serviceId={decodeURIComponent(serviceId)} />;
}
