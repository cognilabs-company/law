// Writes apps/<name>: one Next.js project for each section that has a domain
// of its own (lib/spaces.ts APPS, docs/SECTION_PROJECTS.md). A project holds
// no code: each of its route files points at the page in app/, so a change is
// made once and every site gets it.
//   node scripts/gen-apps.mjs          write them (after adding a page)
//   node scripts/gen-apps.mjs --check  fail when they are out of date
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const { outputText } = ts.transpileModule(readFileSync(join(ROOT, "lib/spaces.ts"), "utf8"), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
const { APPS, hasPage } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);

const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
const read = (file) => readFileSync(join(ROOT, file), "utf8");
const source = walk(join(ROOT, "app")).map((f) => relative(ROOT, f)).filter((f) => /\.tsx?$/.test(f)).sort();
const NOTE = "// Written by scripts/gen-apps.mjs. Change the page it points at.\n";

// Next reads a route's settings (revalidate, runtime…) from the file itself,
// so they are repeated; everything else is passed on.
const SETTINGS = /^export const (?:dynamic|dynamicParams|revalidate|runtime|maxDuration|fetchCache|preferredRegion) = .*$/gm;
const PASSED = ["generateMetadata", "generateStaticParams", "metadata", "viewport", "generateViewport", "GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"];
function stub(file) {
  const code = read(file);
  const names = PASSED.filter((n) => new RegExp(`^export (?:async )?(?:function|const) ${n}\\b|^\\s*\\w+ as ${n},?$`, "m").test(code));
  if (/^export default /m.test(code)) names.unshift("default");
  const settings = code.match(SETTINGS) ?? [];
  return `${NOTE}${settings.map((l) => `${l}\n`).join("")}export { ${names.join(", ")} } from "@/${file.replace(/\.tsx?$/, "")}";\n`;
}

function filesOf(name) {
  const pages = source.filter((f) => f.endsWith("/page.tsx") && f.startsWith("app/[locale]/") && hasPage(f.slice("app/[locale]".length, -"/page.tsx".length), name));
  const dirs = new Set(["app", "app/[locale]"]);
  for (const p of pages) for (let d = dirname(p); d !== "app"; d = dirname(d)) dirs.add(d);
  const around = source.filter((f) => /\/(?:layout|loading|not-found|error|template)\.tsx$/.test(f) && dirs.has(dirname(f)));
  const routes = [...pages, ...around, ...source.filter((f) => f.startsWith("app/api/"))];
  const next = JSON.parse(read("package.json")).dependencies;
  return {
    ...Object.fromEntries(routes.map((f) => [f, stub(f)])),
    "middleware.ts": `${NOTE}import type { NextRequest } from "next/server";\nimport shared from "../../middleware";\n\n// Next looks for a function in this very file.\nexport default function middleware(request: NextRequest) {\n  return shared(request);\n}\n\n${read("middleware.ts").match(/^export const config = \{[\s\S]*?^\};$/m)[0]}\n`,
    "next.config.ts": `${NOTE}import createNextIntlPlugin from "next-intl/plugin";\nimport { sectionConfig } from "../../next.shared";\n\nexport default createNextIntlPlugin("../../i18n/request.ts")(sectionConfig("${name}"));\n`,
    "tsconfig.json": `${JSON.stringify({ extends: "../../tsconfig.json", include: ["next-env.d.ts", "**/*.ts", "**/*.tsx", ".next/types/**/*.ts", ".next/dev/types/**/*.ts"], exclude: ["node_modules"] }, null, 2)}\n`,
    // The packages are the repository's own (one install, one lock file): the
    // three here only tell the host which framework this is.
    "package.json": `${JSON.stringify({ name: `law-${name}`, version: "0.1.0", private: true, scripts: { predev: `node ../../scripts/prepare-app.mjs ${name}`, dev: "next dev", prebuild: `node ../../scripts/prepare-app.mjs ${name}`, build: "next build", start: "next start" }, dependencies: { next: next.next, react: next.react, "react-dom": next["react-dom"] } }, null, 2)}\n`,
    "vercel.json": `${JSON.stringify({ $schema: "https://openapi.vercel.sh/vercel.json", framework: "nextjs", installCommand: "cd ../.. && npm ci", buildCommand: "npm run build" }, null, 2)}\n`,
  };
}

// Files the build, the host or prepare-app.mjs put there; git ignores them.
const OTHERS = /^(?:\.next|\.vercel|public|node_modules)\/|^next-env\.d\.ts$|\.tsbuildinfo$|^app\/(?:favicon\.ico|(?:apple-)?icon\.png)$/;
const check = process.argv.includes("--check");
const wrong = [];
for (const name of Object.keys(APPS)) {
  const dir = join(ROOT, "apps", name);
  const want = filesOf(name);
  for (const [file, text] of Object.entries(want)) {
    const at = join(dir, file);
    if (existsSync(at) && readFileSync(at, "utf8") === text) continue;
    wrong.push(`apps/${name}/${file}`);
    if (check) continue;
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, text);
  }
  for (const f of existsSync(join(dir, "app")) ? walk(join(dir, "app")).map((x) => relative(dir, x)) : []) {
    if (want[f] || OTHERS.test(f)) continue;
    wrong.push(`apps/${name}/${f} (no longer needed)`);
    if (!check) rmSync(join(dir, f));
  }
  if (!check) console.log(`apps/${name}: ${Object.keys(want).filter((f) => f.endsWith("/page.tsx")).length} pages`);
}
if (check && wrong.length) {
  console.error(`Out of date, run "npm run apps":\n${wrong.join("\n")}`);
  process.exit(1);
}
