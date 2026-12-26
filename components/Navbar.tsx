"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Link, usePathname } from "@/i18n/navigation";
import LanguageSwitcher from "./LanguageSwitcher";
import ThemeToggle from "./ThemeToggle";
import { IconLogo, IconLogoText } from "./icons";
import SupportPhone from "@/components/support/SupportPhone";
import { useAuth } from "@/lib/auth";

const MAIN = [
  { href: "/services", key: "services" },
  { href: "/chat", key: "chat" },
  { href: "/ai", key: "ai" },
  { href: "/subscription", key: "subscription" },
  { href: "/for-lawyers", key: "forLawyers" },
] as const;

const SHEET = [
  ...MAIN,
  { href: "/business", key: "business" },
  { href: "/warranty", key: "warranty" },
  { href: "/app", key: "app" },
  { href: "/faq", key: "faq" },
  { href: "/contact", key: "contact" },
] as const;

// Routes with a dark full-bleed hero: the bar stays transparent until scroll.
const OVER_HERO = new Set<string>(["/"]);
// Routes that are dark from top to bottom (the AI page's sand): the bar keeps
// its light-on-dark look and only gains a dark glass once scrolled.
const ALL_DARK = new Set<string>(["/ai"]);

export default function Navbar() {
  const t = useTranslations("nav");
  const pathname = usePathname();
  const [scrolled, setScrolled] = useState(false);
  // The sheet is open only on the path it was opened on, so navigating closes it.
  const [sheetPath, setSheetPath] = useState<string | null>(null);
  const sheet = sheetPath === pathname;
  // A signed-in visitor gets one way back to their cabinet instead of "Log in"
  // and "Start". /login sends a signed-in account to its own home (role and
  // navigation policy included), so it is the one entry point for every role.
  // `ready` is false while hydrating, so the server HTML always matches.
  const { session, ready } = useAuth();
  const signedIn = ready && !!session;

  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 40);
    window.addEventListener("scroll", on, { passive: true });
    on();
    return () => window.removeEventListener("scroll", on);
  }, []);

  useEffect(() => {
    document.body.style.overflow = sheet ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [sheet]);

  // A window made wider shows the links again and hides the burger (globals.css,
  // 1100px): the menu closes with it, or nothing would be left to close it.
  useEffect(() => {
    const wide = window.matchMedia("(min-width:1100px)");
    const on = () => {
      if (wide.matches) setSheetPath(null);
    };
    wide.addEventListener("change", on);
    return () => wide.removeEventListener("change", on);
  }, []);

  const dark = ALL_DARK.has(pathname);
  // Over the open menu's white panel the light-on-dark look would hide the
  // logo, the language and the button that closes it.
  const solid = sheet || (!dark && (scrolled || !OVER_HERO.has(pathname)));

  return (
    <>
      <header className={`bar${solid ? " on" : ""}${dark && scrolled && !sheet ? " bar--ink" : ""}`}>
        <div className="wrap">
          <div className="bar__in">
            <Link href="/" className="logo">
              <span className="logo__m">
                <IconLogo />
              </span>
              <IconLogoText />
            </Link>
            <nav className="nav">
              {MAIN.map((l) => (
                <Link
                  key={l.href}
                  href={l.href}
                  aria-current={pathname === l.href ? "page" : undefined}
                >
                  {t(l.key)}
                </Link>
              ))}
            </nav>
            <div className="bar__act">
              <SupportPhone className="bar__tel" hours={false} />
              <ThemeToggle />
              <LanguageSwitcher />
              {signedIn ? (
                <Link href="/login" className="btn btn--pri btn--sm">
                  {t("cabinet")}
                </Link>
              ) : (
                <>
                  <Link href="/login" className="btn btn--glass btn--sm">
                    {t("login")}
                  </Link>
                  <Link href="/chat" className="btn btn--pri btn--sm">
                    {t("start")}
                  </Link>
                </>
              )}
              <button
                className="burg"
                aria-expanded={sheet}
                aria-controls="sheet"
                aria-label={t("menu")}
                onClick={() => setSheetPath(sheet ? null : pathname)}
              >
                <i />
              </button>
            </div>
          </div>
        </div>
      </header>

      <div
        className={`sheet${sheet ? " on" : ""}`}
        id="sheet"
        inert={!sheet}
        onClick={(e) => {
          if (e.target === e.currentTarget) setSheetPath(null);
        }}
      >
        <div className="sheet__c">
          {SHEET.map((l) => (
            <Link key={l.href} href={l.href} onClick={() => setSheetPath(null)}>
              {t(l.key)}
            </Link>
          ))}
          <div className="sheet__b">
            {signedIn ? (
              <Link href="/login" className="btn btn--grad btn--full" onClick={() => setSheetPath(null)}>
                {t("cabinet")}
              </Link>
            ) : (
              <>
                <Link href="/login" className="btn btn--line btn--full" onClick={() => setSheetPath(null)}>
                  {t("login")}
                </Link>
                <Link href="/register" className="btn btn--grad btn--full" onClick={() => setSheetPath(null)}>
                  {t("register")}
                </Link>
              </>
            )}
            <SupportPhone className="sheet__tel" aiId="support.phone.menu" />
            <ThemeToggle variant="segmented" />
            <div style={{ marginTop: 6 }}>
              <LanguageSwitcher />
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
