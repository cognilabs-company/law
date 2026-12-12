import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import MyIdCallback from "@/components/identity/MyIdCallback";
import "./myid.css";

export const metadata: Metadata = { title: "MyID", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <MyIdCallback />;
}
