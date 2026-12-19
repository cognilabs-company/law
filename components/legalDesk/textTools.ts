import { saveBlob } from "@/lib/download";

export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.cssText = "position:fixed;top:0;left:0;opacity:0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

export function fileSlug(title: string): string {
  const s = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return s || "hujjat";
}

export function downloadText(title: string, body: string): void {
  const blob = new Blob([`${title}\n\n${body}\n`], { type: "text/plain;charset=utf-8" });
  saveBlob(blob, `${fileSlug(title)}.txt`);
}

export function printText(title: string, meta: string, body: string): void {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
body{font:14px/1.7 Georgia,"Times New Roman",serif;color:#111;margin:0;padding:24mm 20mm}
h1{font:700 20px/1.3 Arial,sans-serif;margin:0 0 4px}
p.m{font:12px Arial,sans-serif;color:#555;margin:0 0 20px}
div.b{white-space:pre-wrap;word-break:break-word}
</style></head><body><h1>${esc(title)}</h1><p class="m">${esc(meta)}</p><div class="b">${esc(body)}</div></body></html>`;
  frame.onload = () => {
    const w = frame.contentWindow;
    if (!w) {
      frame.remove();
      return;
    }
    w.focus();
    w.print();
    setTimeout(() => frame.remove(), 2000);
  };
  document.body.appendChild(frame);
}

export function isTextFile(file: File): boolean {
  return /\.(txt|md|markdown|text)$/i.test(file.name) || file.type.startsWith("text/");
}
