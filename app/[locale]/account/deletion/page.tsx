import type { Metadata } from "next";
import { setRequestLocale, getTranslations } from "next-intl/server";
import AuthSplit from "@/components/auth/AuthSplit";
import { DeletionStatus } from "@/components/account/AccountDeletion";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "accountDeletion" });
  return { title: t("title"), robots: { index: false, follow: false } };
}

export default async function Page({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  return (
    <AuthSplit>
      <DeletionStatus />
    </AuthSplit>
  );
}
