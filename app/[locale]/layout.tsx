import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Inter, Onest, Poppins } from "next/font/google";
import { NextIntlClientProvider, hasLocale } from "next-intl";
import IntlProvider from "@/components/IntlProvider";
import VersionWatch from "@/components/VersionWatch";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { routing } from "@/i18n/routing";
import "../globals.css";

import { AuthProvider } from "@/lib/auth";
import PhoneDesk from "@/components/crm/PhoneDesk";
import SessionExpiryWatcher from "@/components/auth/SessionExpiryWatcher";
import IncomingCallWatcher from "@/components/portal/IncomingCallWatcher";
import AgentCallHost from "@/components/portal/agent/AgentCallHost";
import PaymentReturnWatcher from "@/components/portal/PaymentReturnWatcher";
import ClickPaymentPrompt from "@/components/payments/ClickPaymentPrompt";
import RecordingOfferWatcher from "@/components/lawyerAi/RecordingOfferWatcher";
import RemoteAssistHost from "@/components/remoteAssist/RemoteAssistHost";
import ConsentGate from "@/components/legal/ConsentGate";
import CookieConsent from "@/components/legal/CookieConsent";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import MobileTabBar from "@/components/MobileTabBar";
import AIChatDock from "@/components/AIChatDock";
import ScrollProgress from "@/components/ScrollProgress";
import NavProgress from "@/components/NavProgress";
import RevealOnScroll from "@/components/RevealOnScroll";
import ThemeSync from "@/components/ThemeSync";
import ChromeGate from "@/components/ChromeGate";
import LiveOfficeHeartbeat from "@/components/live/LiveOfficeHeartbeat";
import ReferralCapture from "@/components/ReferralCapture";
import ProductAnalytics from "@/components/ProductAnalytics";
import Toaster from "@/components/Toaster";
import RoleNavHost, { RoleRouteGuard } from "@/components/RoleNavHost";
import DeletionPendingHost from "@/components/account/DeletionPendingHost";
import ConfirmHost from "@/components/ui/ConfirmDialog";
import FileViewerHost from "@/components/files/FileViewerHost";
import StepUpHost from "@/components/auth/StepUpHost";
import GuideHost from "@/components/guide/GuideHost";
import OnboardingHost from "@/components/onboarding/OnboardingHost";
import AiRuntimeHost from "@/components/guide/AiRuntimeHost";
import CopilotHost from "@/components/copilot/CopilotHost";
import { THEME_SCRIPT } from "@/lib/themeScript";
import { APP, SPACE_HOSTS } from "@/lib/spaces";

const inter = Inter({
  subsets: ["latin", "cyrillic"],
  variable: "--font-inter",
  display: "swap",
});
const onest = Onest({
  subsets: ["latin", "cyrillic"],
  variable: "--font-onest",
  display: "swap",
});
// The HRM workspace wears MedControl's headings; only its pages use it, so
// it is not preloaded everywhere else.
const poppins = Poppins({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-poppins",
  display: "swap",
  preload: false,
});

type Props = {
  children: ReactNode;
  params: Promise<{ locale: string }>;
};

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "meta" });
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  // A section's own project is a work tool: its own name, and no search engine.
  if (APP) {
    const name = `${APP === "pro" ? (await getTranslations({ locale, namespace: "ws.space" }))("pro") : (await getTranslations({ locale, namespace: "ws.reports.spaces" }))(APP)} · Tezkor Himoya`;
    const own = SPACE_HOSTS.at[APP] || (host ? `https://${host}` : SPACE_HOSTS.main);
    return { ...(own ? { metadataBase: new URL(own) } : {}), title: { default: name, template: `%s · ${name}` }, robots: { index: false, follow: false } };
  }
  return {
    metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || (host ? `https://${host}` : "https://www.tezkorhimoya.uz")),
    title: { default: t("title"), template: t("titleTemplate") },
    description: t("description"),
    openGraph: { type: "website", siteName: "Tezkor Himoya", locale, title: t("title"), description: t("description") },
    twitter: { card: "summary_large_image", title: t("title"), description: t("description") },
  };
}

export const viewport: Viewport = {
  themeColor: "#0B1F45",
  width: "device-width",
  initialScale: 1,
};

export default async function LocaleLayout({ children, params }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const tCommon = await getTranslations({ locale, namespace: "common" });

  return (
    // The theme script sets data-theme / color-scheme on <html> before React
    // hydrates, so the attribute difference is expected.
    <html lang={locale} className={`${inter.variable} ${onest.variable} ${poppins.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        {/* messages={null}: IntlProvider loads them as a cached chunk instead
            of every page carrying them in its HTML and RSC payload. */}
        <NextIntlClientProvider locale={locale} messages={null}>
        <IntlProvider>
          <ThemeSync />
          <ChromeGate>
            {/* First in the page, so the cookie choice is the first stop for the keyboard. */}
            <CookieConsent />
            <VersionWatch labels={{ newVersion: tCommon("newVersion"), reload: tCommon("reload") }} />
            <ReferralCapture />
            <ProductAnalytics />
          </ChromeGate>
          <AuthProvider>
            <RoleNavHost />
            <DeletionPendingHost />
            <ChromeGate>
              <SessionExpiryWatcher />
              <IncomingCallWatcher />
              <PhoneDesk />
              <AgentCallHost />
              <RemoteAssistHost />
              <LiveOfficeHeartbeat />
              <PaymentReturnWatcher />
              <ClickPaymentPrompt />
              <RecordingOfferWatcher />
              <ConsentGate />
              <ScrollProgress />
              <Navbar />
            </ChromeGate>
            <main>
              <RoleRouteGuard>{children}</RoleRouteGuard>
            </main>
            <ChromeGate>
              <Footer />
              <MobileTabBar />
              <AIChatDock />
            </ChromeGate>
            <RevealOnScroll />
            <NavProgress />
            <Toaster />
            <ConfirmHost />
            <FileViewerHost />
            <StepUpHost />
            <ChromeGate>
              <GuideHost />
              <OnboardingHost />
              <AiRuntimeHost />
              <CopilotHost />
            </ChromeGate>
          </AuthProvider>
        </IntlProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
