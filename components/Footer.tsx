import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { IconLogo, IconLogoText } from "./icons";
import SupportPhone from "./support/SupportPhone";
import CookieSettingsButton from "./legal/CookieSettingsButton";

export default function Footer() {
  const t = useTranslations("footer");
  const tn = useTranslations("nav");

  return (
    <footer className="ftr">
      <div className="wrap">
        <div className="ftr__g">
          <div>
            <Link href="/" className="logo">
              <span className="logo__m">
                <IconLogo />
              </span>
              <IconLogoText />
            </Link>
            <p style={{ maxWidth: "32ch", margin: "16px 0 0" }}>{t("about")}</p>
            <SupportPhone className="ftr__p" hours icon={false} aiId="footer.phone" />
          </div>

          <div>
            <h4>{t("servicesTitle")}</h4>
            <ul>
              <li>
                <Link href="/ai">{tn("ai")}</Link>
              </li>
              <li>
                <Link href="/services">{t("links.onlineConsultation")}</Link>
              </li>
              <li>
                <Link href="/services?tab=docPrep#xizmatlar">{t("links.docPrep")}</Link>
              </li>
              <li>
                <Link href="/services?tab=docReview#xizmatlar">{t("links.docReview")}</Link>
              </li>
              <li>
                <Link href="/subscription">{t("links.personalSub")}</Link>
              </li>
              <li>
                <Link href="/subscription">{t("links.giftSub")}</Link>
              </li>
            </ul>
          </div>

          <div>
            <h4>{t("directionsTitle")}</h4>
            <ul>
              <li>
                <Link href="/services?area=criminal">{t("links.criminal")}</Link>
              </li>
              <li>
                <Link href="/services?area=family">{t("links.family")}</Link>
              </li>
              <li>
                <Link href="/services?area=business">{t("links.businessTax")}</Link>
              </li>
              <li>
                <Link href="/business">{tn("business")}</Link>
              </li>
              <li>
                <Link href="/services">{t("links.allServices")}</Link>
              </li>
            </ul>
          </div>

          <div>
            <h4>{t("companyTitle")}</h4>
            <ul>
              <li>
                <Link href="/for-lawyers">{tn("forLawyers")}</Link>
              </li>
              <li>
                <Link href="/academy">{t("links.courses")}</Link>
              </li>
              <li>
                <Link href="/legal-aid">{t("links.legalAid")}</Link>
              </li>
              <li>
                <Link href="/warranty">{tn("warranty")}</Link>
              </li>
              <li>
                <Link href="/faq">{tn("faq")}</Link>
              </li>
              <li>
                <Link href="/support">{t("links.support")}</Link>
              </li>
              <li>
                <Link href="/app">{tn("app")}</Link>
              </li>
            </ul>
          </div>
        </div>

        <div className="ftr__b">
          <span>{t("rights")}</span>
          <nav>
            {/* What a client and an advocate accept at sign-up, in the current text. */}
            <Link href="/legal/registration-client-offer">{t("clientOffer")}</Link>
            <Link href="/legal/registration-advocate-agreement">{t("advocateAgreement")}</Link>
            <Link href="/legal/registration-advocate-standards">{t("standards")}</Link>
            <Link href="/legal/registration-privacy">{t("privacy")}</Link>
            <Link href="/legal/disclaimer">{t("disclaimer")}</Link>
            <Link href="/legal/account-deletion">{t("accountDeletion")}</Link>
            {/* The backend's refund rules (slug payment_refund_warranty) and Cookie policy. */}
            <Link href="/legal/payment-refund-warranty">{t("refund")}</Link>
            <Link href="/legal/cookie">{t("cookiePolicy")}</Link>
            <Link href="/legal/licenses">{t("licenses")}</Link>
            <CookieSettingsButton className="ftr__lnkbtn" aiId="footer.cookie-settings">
              {t("cookieSettings")}
            </CookieSettingsButton>
          </nav>
        </div>
      </div>
    </footer>
  );
}
