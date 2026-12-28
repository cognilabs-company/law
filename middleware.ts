import { NextResponse, type NextRequest } from "next/server";
import createMiddleware from "next-intl/middleware";
import { routing } from "./i18n/routing";
import { APP, APPS, otherOrigin, spaceOfHost, SPACE_BASE, toAddress, toPage } from "./lib/spaces";

const intl = createMiddleware(routing);

export default function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? "";
  // A department's own host, or its own project, opens on the department.
  const own = APP ? APPS[APP].spaces[0] : spaceOfHost(host);
  const home = own && /^\/(?:uz|ru|en)?\/?$/.test(pathname) ? `/${pathname.replace(/\//g, "") || routing.defaultLocale}${SPACE_BASE[own]}` : "";
  const address = home || toAddress(pathname);
  const origin = otherOrigin(address, host);
  if (origin) return NextResponse.redirect(new URL(address + search, origin));
  if (address !== pathname) {
    const to = request.nextUrl.clone();
    to.pathname = address;
    return NextResponse.redirect(to);
  }

  const answer = intl(request);
  const page = toPage(pathname);
  // The address stays, the page behind it is drawn (the answer's headers
  // carry the language on to it). Without a language it first gets one.
  if (page === pathname || !answer.ok || answer.headers.has("location")) return answer;
  const to = request.nextUrl.clone();
  to.pathname = page;
  return NextResponse.rewrite(to, { headers: answer.headers });
}

export const config = {
  // Match everything except API routes, Next internals and static files.
  matcher: "/((?!api|_next|_vercel|.*\\..*).*)",
};
