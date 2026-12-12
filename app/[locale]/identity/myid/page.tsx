import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import AuthSplit from "@/components/auth/AuthSplit";
import MyIdCallback from "@/components/identity/MyIdCallback";
import "./myid.css";

export const metadata: Metadata = { title: "MyID", robots: { index: false, follow: false }, referrer: "no-referrer" };

// MyID returns here (the provider-registered callback). Same branded split
// as the other account status pages; the site chrome, analytics and remote
// assistance stay off this path (components/ChromeGate.tsx).
export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return (
    <AuthSplit>
      <MyIdCallback />
    </AuthSplit>
  );
}
