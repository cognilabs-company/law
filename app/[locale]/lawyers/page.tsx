import type { Metadata } from "next";
import { setRequestLocale, getTranslations } from "next-intl/server";
import DirectoryGate from "@/components/services/DirectoryGate";
import MarketDirectory from "@/components/marketplace/MarketDirectory";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ area?: string; mode?: string; radius?: string; service?: string }>;
};

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "lawyers" });
  return { title: t("metaTitle"), robots: { index: false, follow: true } };
}

export default async function Page({ params, searchParams }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { area, mode, radius, service } = await searchParams;
  return (
    <section className="sec mk-sec">
      <div className="wrap">
        <DirectoryGate inPortal={false}>
          <MarketDirectory variant="public" initialArea={area || ""} initialMode={mode} initialRadius={radius} initialNearbyService={service} />
        </DirectoryGate>
      </div>
    </section>
  );
}
