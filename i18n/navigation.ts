import { createElement, useMemo, useSyncExternalStore, type ComponentProps } from "react";
import { useLocale } from "next-intl";
import { createNavigation } from "next-intl/navigation";
import NavPendingSignal from "@/components/NavPendingSignal";
import { isSamePage, startNavPending } from "@/lib/navProgress";
import { otherOrigin, SPACE_HOSTS, toAddress, toPage } from "@/lib/spaces";
import { routing } from "./routing";

// Locale-aware navigation helpers. Always import Link/useRouter/usePathname
// from here (not from next/link) so the active locale prefix is preserved.
// They also stand between a page's own path, which the code uses, and the
// address of its department, which people see (lib/spaces.ts).
const nav = createNavigation(routing);

const addressed = <T extends string | { pathname?: string | null }>(href: T): T => {
  if (typeof href === "string") return toAddress(href) as T;
  const { pathname } = href as { pathname?: string | null };
  return pathname ? { ...(href as object), pathname: toAddress(pathname) } as T : href;
};

export const redirect: typeof nav.redirect = (args, ...rest) => nav.redirect({ ...args, href: addressed(args.href) }, ...rest);
export const getPathname: typeof nav.getPathname = (args) => nav.getPathname({ ...args, href: addressed(args.href) });
export const usePathname = (): string => toPage(nav.usePathname());
// The address as people see it: tells apart the pages two departments share.
export const useAddress = (): string => nav.usePathname();

// Another space's page once that space has a host of its own: the full URL.
const HOSTED = Object.keys(SPACE_HOSTS.at).length > 0;
const elsewhere = (href: unknown, locale: string): string => {
  if (!HOSTED || typeof window === "undefined" || typeof href !== "string" || !href.startsWith("/")) return "";
  const origin = otherOrigin(href, window.location.host);
  return origin ? origin + getPathname({ href, locale }) : "";
};
const never = () => () => {};

// Link and router.push/replace also switch on the navigation pending state
// (lib/navProgress) at the click, so a page that takes a moment to arrive
// still answers the click at once (top bar) instead of looking ignored.
export function Link({ children, href, ...props }: ComponentProps<typeof nav.Link>) {
  const current = useLocale();
  const away = useSyncExternalStore(never, () => elsewhere(href, props.locale || current), () => "");
  return createElement(nav.Link, { ...props, href: away || addressed(href) }, children, createElement(NavPendingSignal));
}

type Router = ReturnType<typeof nav.useRouter>;
export function useRouter(): Router {
  const router = nav.useRouter();
  const current = useLocale();
  return useMemo(() => {
    const pend = (href: Parameters<Router["push"]>[0], locale?: string) => {
      if (!isSamePage(getPathname({ href, locale: locale ?? current }))) startNavPending();
    };
    return {
      ...router,
      push: (href, options) => {
        pend(href, options?.locale);
        const away = elsewhere(href, options?.locale ?? current);
        if (away) window.location.assign(away);
        else router.push(addressed(href), options);
      },
      replace: (href, options) => {
        pend(href, options?.locale);
        const away = elsewhere(href, options?.locale ?? current);
        if (away) window.location.replace(away);
        else router.replace(addressed(href), options);
      },
      prefetch: (href, options) => {
        if (!elsewhere(href, options?.locale ?? current)) router.prefetch(addressed(href), options);
      },
    };
  }, [router, current]);
}
