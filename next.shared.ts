import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";
import { APPS, type AppName } from "./lib/spaces";

// The settings of the main site (next.config.ts) and of every section's own
// project (apps/<name>/next.config.ts, docs/SECTION_PROJECTS.md).
const ROOT = path.dirname(fileURLToPath(import.meta.url));

// Client dashboard hero pictures: every public/img/hero-img-<n>.<ext>, in number
// order (so hero-img-10 follows hero-img-9). Read when the app is built or
// started — dropping in hero-img-6.png and rebuilding is all it takes.
function heroImages(): string {
  try {
    return readdirSync(path.join(ROOT, "public", "img"))
      .map((file) => ({ file, n: Number(/^hero-img-(\d+)\.(?:png|jpe?g|webp|avif)$/i.exec(file)?.[1]) }))
      .filter((x) => x.n > 0)
      .sort((a, b) => a.n - b.n)
      .map((x) => `/img/${x.file}`)
      .join(",");
  } catch {
    return "";
  }
}

function copiedMediapipe(): string[] {
  try {
    return readdirSync(path.join(ROOT, "public", "mediapipe", "wasm")).filter((dir) => /^\d+\.\d+\.\d+/.test(dir));
  } catch {
    return [];
  }
}

function mediapipeVersion(): string {
  const copied = copiedMediapipe();
  if (copied.length === 1) return copied[0];
  try {
    const pkg = JSON.parse(readFileSync(path.join(ROOT, "node_modules", "@mediapipe", "tasks-vision", "package.json"), "utf8"));
    return String(pkg.version ?? "");
  } catch {
    return "";
  }
}

// The browser talks to /api/backend on the same origin; the route handler at
// app/api/backend/[...path]/route.ts proxies to BACKEND_ORIGIN server-side, so
// there are no cross-origin CORS/private-network problems with the LAN backend.
export const siteConfig: NextConfig = {
  // NEXT_PUBLIC_E2E always has a value here, so a build without it drops the
  // browser tests' stand-ins (lib/phone/media.ts) instead of carrying them.
  env: { HERO_IMAGES: heroImages(), MEDIAPIPE_VERSION: mediapipeVersion(), NEXT_PUBLIC_E2E: process.env.NEXT_PUBLIC_E2E === "1" ? "1" : "" },
  // 75 stays the default for every existing image; the landing's large photos
  // ask for 90, because smooth blue gradients band at lower qualities.
  images: { qualities: [75, 90] },
  // Type checking this project takes over half an hour on a local machine.
  // LEXGO_FAST_BUILD=1 skips it for a quick local build; CI still runs typecheck.
  typescript: { ignoreBuildErrors: process.env.LEXGO_FAST_BUILD === "1" },
  // Dev server defaults to allowing only "localhost" as the request origin
  // (Next.js 16 cross-origin dev-asset protection); local CDP-driven testing
  // hits 127.0.0.1 directly, which otherwise gets a silent 403 on every
  // _next/static chunk and looks like "nothing on the page works".
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  async headers() {
    return [
      { source: "/:locale(uz|ru|en)/identity/myid", headers: [{ key: "Cache-Control", value: "no-store, private" }, { key: "Referrer-Policy", value: "no-referrer" }, { key: "X-Robots-Tag", value: "noindex, nofollow" }, { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'" }] },
      { source: "/mediapipe/wasm/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
      { source: "/pdfjs/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
      { source: "/mediapipe/models/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=2592000" }] },
      { source: "/meeting-bg/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=604800" }] },
      // The portal robot's model: a returning visitor reuses it instead of revalidating ~2 MB.
      { source: "/models/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=604800, stale-while-revalidate=86400" }] },
    ];
  },
  // Backend/plan docs call the seller cabinets /portal/advokat and
  // /portal/yurist; send those links to the real routes instead of a 404.
  async redirects() {
    return [
      { source: "/:locale(uz|ru|en)/admin/studio/j/:key", destination: "/:locale/admin/studio", permanent: false },
      { source: "/:locale(uz|ru|en)/portal/advokat/:path*", destination: "/:locale/portal/advocate/:path*", permanent: false },
      { source: "/:locale(uz|ru|en)/portal/yurist/:path*", destination: "/:locale/portal/lawyer/:path*", permanent: false },
      { source: "/:locale(uz|ru|en)/marketplace/lawyers", destination: "/:locale/lawyers", permanent: false },
      { source: "/:locale(uz|ru|en)/marketplace/lawyers/:id", destination: "/:locale/lawyers/:id", permanent: false },
      // Promotion CTA links are written by the backend as
      // /portal/client/marketplace/lawyers/{id}; the profile page is /portal/client/lawyers/{id}.
      { source: "/:locale(uz|ru|en)/portal/client/marketplace/lawyers/:id", destination: "/:locale/portal/client/lawyers/:id", permanent: false },
      // The TH AI Agent guide names the usage report /workspace/admin/agent; the
      // professional's /workspace/pro/agent picks the cabinet by role in its page.
      { source: "/:locale(uz|ru|en)/workspace/admin/agent", destination: "/:locale/admin/ceo/agent", permanent: false },
    ];
  },
};

// A section alone. The two addresses may be set on the project; the main site's
// is known, so links out of the section work before any domain is bought.
export function sectionConfig(app: AppName): NextConfig {
  if (!Object.hasOwn(APPS, app)) throw new Error(`unknown section: ${app}`);
  return {
    ...siteConfig,
    env: {
      ...siteConfig.env,
      NEXT_PUBLIC_APP_SPACE: app,
      NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL || "https://www.tezkorhimoya.uz",
      NEXT_PUBLIC_SPACE_HOSTS: process.env.NEXT_PUBLIC_SPACE_HOSTS || "",
    },
    // The code lives beside the project, at the root of the repository.
    turbopack: { root: ROOT },
    outputFileTracingRoot: ROOT,
    // CI checks the types of the whole repository, these files included.
    typescript: { ignoreBuildErrors: true },
  };
}
