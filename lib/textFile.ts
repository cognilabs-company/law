import { saveBlob } from "@/lib/download";

// Plain texts leave and enter the cabinet as files (internal documents).
export const TEXT_FILE_MAX = 2 * 1024 * 1024;
export const TEXT_ACCEPT = ".txt,.md,text/plain,text/markdown";
export const isTextFile = (f: { name: string; type: string }): boolean => /\.(txt|md)$/i.test(f.name) || f.type === "text/plain" || f.type === "text/markdown";

// A name every system accepts, still readable: "Ommaviy oferta" → "ommaviy-oferta".
export function fileSlug(title: string): string {
  const s = title.toLowerCase().normalize("NFC").replace(/[‘’ʻʼ'`]/g, "").replace(/[^\p{L}\p{N}]+/gu, "-").slice(0, 60).replace(/^-+|-+$/g, "");
  return s || "document";
}
export const saveText = (title: string, body: string): void => saveBlob(new Blob([`${title}\n\n${body}\n`], { type: "text/plain;charset=utf-8" }), `${fileSlug(title)}.txt`);

// The text alone on paper, without the cabinet around it.
export function printText(title: string, note: string, body: string): void {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;inset-inline-end:0;bottom:0;width:0;height:0;border:0";
  frame.onload = () => {
    const w = frame.contentWindow;
    if (!w) return frame.remove();
    const d = w.document;
    d.title = title;
    const css = d.createElement("style");
    css.textContent = "body{margin:0;padding:18mm;font:14px/1.6 Georgia,'Times New Roman',serif;color:#111}h1{margin:0 0 4px;font:700 20px/1.3 Arial,sans-serif}p{margin:0 0 20px;font:12px Arial,sans-serif;color:#555}div{white-space:pre-wrap;overflow-wrap:anywhere}";
    d.head.append(css);
    for (const [tag, text] of [["h1", title], ["p", note], ["div", body]]) {
      const el = d.createElement(tag);
      el.textContent = text;
      d.body.append(el);
    }
    w.addEventListener("afterprint", () => frame.remove());
    w.focus();
    w.print();
  };
  frame.srcdoc = "<!doctype html><html><head></head><body></body></html>";
  document.body.append(frame);
}
