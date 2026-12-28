// Written by scripts/gen-apps.mjs. Change the page it points at.
import type { NextRequest } from "next/server";
import shared from "../../middleware";

// Next looks for a function in this very file.
export default function middleware(request: NextRequest) {
  return shared(request);
}

export const config = {
  // Match everything except API routes, Next internals and static files.
  matcher: "/((?!api|_next|_vercel|.*\\..*).*)",
};
