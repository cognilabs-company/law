// What the file viewer's PDF renderer fetches at run time (its worker, the
// standard fonts and the image decoders), served from public/pdfjs/<version>.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const source = join(root, "node_modules", "pdfjs-dist");
if (!existsSync(join(source, "package.json"))) {
  console.warn("[pdfjs] pdfjs-dist is not installed; skipping");
  process.exit(0);
}
const { version } = JSON.parse(readFileSync(join(source, "package.json"), "utf8"));
const home = join(root, "public", "pdfjs");
const target = join(home, version);
const files = [
  ["legacy/build/pdf.worker.min.mjs", "pdf.worker.min.mjs"],
  ...readdirSync(join(source, "standard_fonts")).map((f) => [`standard_fonts/${f}`, `fonts/${f}`]),
  ...["jbig2.wasm", "openjpeg.wasm", "qcms_bg.wasm"].map((f) => [`wasm/${f}`, `wasm/${f}`]),
];
if (existsSync(home)) for (const entry of readdirSync(home)) if (entry !== version) rmSync(join(home, entry), { recursive: true, force: true });
let copied = 0;
for (const [from, to] of files) {
  const a = join(source, from);
  const b = join(target, to);
  if (existsSync(b) && statSync(b).size === statSync(a).size) continue;
  mkdirSync(dirname(b), { recursive: true });
  copyFileSync(a, b);
  copied++;
}
console.log(`[pdfjs] ${version}: ${copied ? `copied ${copied} files` : "already in place"}`);
