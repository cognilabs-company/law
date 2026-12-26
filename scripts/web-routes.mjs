// Lists every page address of the web app by the people it is for, into
// docs/WEB_ROUTES_AND_INTEGRATIONS_2026_12_26.md (between its two markers;
// the rest of that file is written by hand).
//   node scripts/web-routes.mjs          write the list
//   node scripts/web-routes.mjs --check  fail when the list is out of date
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const DOC = join(ROOT, "docs/WEB_ROUTES_AND_INTEGRATIONS_2026_12_26.md");
const START = "<!-- routes:start -->";
const END = "<!-- routes:end -->";

// The addresses people see are the app's own list (lib/spaces.ts).
const { outputText } = ts.transpileModule(readFileSync(join(ROOT, "lib/spaces.ts"), "utf8"), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
const { toAddress } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);

// First match wins.
const AREAS = [
  ["Administrators and staff", /^\/admin(\/|$)/],
  ["Staff HRM", /^\/internal(\/|$)/],
  ["Client cabinet", /^\/portal\/client(\/|$)/],
  ["Advocate cabinet", /^\/portal\/advocate(\/|$)/],
  ["Lawyer cabinet", /^\/portal\/lawyer(\/|$)/],
  ["Law organization", /^\/portal\/organization(\/|$)/],
  ["Other cabinet pages", /^\/(portal|workspace)(\/|$)/],
  ["Sign-in and registration", /^\/(login|register|forgot|reset|auth|verify|2fa|signup|signin|password)([/-]|$)/],
  ["Public pages", /./],
];

function pages(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const at = join(dir, e.name);
    return e.isDirectory() ? pages(at) : /^page\.(tsx|ts|jsx|js|mdx)$/.test(e.name) ? [at] : [];
  });
}
// app/[locale]/(group)/admin/crm/page.tsx → /admin/crm
function address(file) {
  const parts = relative(join(ROOT, "app"), file).split("/").slice(0, -1).filter((p) => !/^\(.*\)$/.test(p) && !p.startsWith("@"));
  if (parts[0] === "[locale]") parts.shift();
  return `/${parts.join("/")}`;
}
// A page whose whole job is to send people on.
const sendsOn = (src) => src.length < 1500 && /\b(permanentRedirect|redirect)\(/.test(src);

const list = pages(join(ROOT, "app"))
  .map((file) => ({ path: address(file), file: relative(ROOT, file), on: sendsOn(readFileSync(file, "utf8")) }))
  .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
const groups = AREAS.map(([name]) => ({ name, rows: list.filter((r) => AREAS.find(([, re]) => re.test(r.path))[0] === name) })).filter((g) => g.rows.length);
const text = [
  START,
  `Pages: ${list.length}. Every address also starts with its language: /uz, /ru or /en.`,
  ...groups.flatMap((g) => ["", `### ${g.name} (${g.rows.length})`, "", ...g.rows.map((r) => `- \`${r.path}\`${toAddress(r.path) === r.path ? "" : ` → shown at \`${toAddress(r.path)}\``}${r.on ? " (sends on to another page)" : ""}`)]),
  END,
].join("\n");

const doc = readFileSync(DOC, "utf8");
const a = doc.indexOf(START);
const b = doc.indexOf(END);
if (a < 0 || b < a) throw new Error("The document has lost its route markers");
const next = doc.slice(0, a) + text + doc.slice(b + END.length);
if (process.argv.includes("--check")) {
  if (next !== doc) {
    console.error("The route list is out of date: node scripts/web-routes.mjs");
    process.exit(1);
  }
} else if (next !== doc) writeFileSync(DOC, next);
console.log(`${list.length} pages in ${groups.length} areas`);
