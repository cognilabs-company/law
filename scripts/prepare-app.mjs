// Before a section's project is built or started: the shared static files. The
// repository keeps one copy in public/ and app/; the project gets links to
// them (copies where the disk cannot link), and git ignores them.
//   node scripts/prepare-app.mjs crm
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, linkSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const name = process.argv[2] ?? "";
const dir = join(ROOT, "apps", name);
if (!/^[a-z]+$/.test(name) || !existsSync(join(dir, "package.json"))) {
  console.error(`[apps] no such project: ${name}`);
  process.exit(1);
}
execFileSync(process.execPath, [join(ROOT, "scripts/copy-mediapipe.mjs")], { stdio: "inherit" });
execFileSync(process.execPath, [join(ROOT, "scripts/copy-pdfjs.mjs")], { stdio: "inherit" });

function put(from, to) {
  mkdirSync(dirname(to), { recursive: true });
  rmSync(to, { force: true });
  try {
    linkSync(from, to);
  } catch {
    copyFileSync(from, to);
  }
}
function putAll(from, to) {
  for (const e of readdirSync(from, { withFileTypes: true })) (e.isDirectory() ? putAll : put)(join(from, e.name), join(to, e.name));
}
rmSync(join(dir, "public"), { recursive: true, force: true });
putAll(join(ROOT, "public"), join(dir, "public"));
for (const icon of ["favicon.ico", "icon.png", "apple-icon.png"]) put(join(ROOT, "app", icon), join(dir, "app", icon));
console.log(`[apps] ${name}: static files in place`);
