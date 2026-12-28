"use client";

import { useRef } from "react";
import { useTranslations } from "next-intl";
import { Copy, Download, FileUp, Printer } from "lucide-react";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { logApiError } from "@/lib/http";
import { BODY_MAX } from "@/lib/services/workspaceDocuments";
import { isTextFile, printText, saveText, TEXT_ACCEPT, TEXT_FILE_MAX } from "@/lib/textFile";
import { notify } from "@/lib/toast";

// A text from the person's computer goes into the field, never straight to
// the server: it is saved with the draft's own button.
export function LoadText({ filled, disabled, onText }: { filled: boolean; disabled?: boolean; onText: (text: string) => void }) {
  const t = useTranslations("ws.docs.tools");
  const pick = useRef<HTMLInputElement>(null);
  async function load(f: File | undefined) {
    if (!f) return;
    if (!isTextFile(f)) return void notify.error(t("notText"));
    if (f.size > TEXT_FILE_MAX) return void notify.error(t("tooBig"));
    const text = (await f.text().catch(() => "")).replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
    if (!text) return void notify.error(t("noText"));
    if (text.length > BODY_MAX) return void notify.error(t("tooBig"));
    if (filled && !(await confirmDialog({ title: t("replaceTitle"), text: t("replaceText"), confirmLabel: t("replace"), cancelLabel: t("keep") }))) return;
    onText(text);
  }
  return (
    <>
      <button type="button" className="btn btn--line btn--sm" disabled={disabled} onClick={() => pick.current?.click()} data-ai-id="admin.documents.load"><FileUp aria-hidden /><span>{t("load")}</span></button>
      <input
        ref={pick}
        type="file"
        hidden
        accept={TEXT_ACCEPT}
        onChange={(e) => {
          void load(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
    </>
  );
}

// What is on screen, unsaved words included, taken elsewhere.
export default function DocumentTools({ title, note, body }: { title: string; note: string; body: string }) {
  const t = useTranslations("ws.docs.tools");
  const off = !body;
  async function copy() {
    try {
      await navigator.clipboard.writeText(body);
      notify.success(t("copied"));
    } catch (e) {
      logApiError("workspace.document.copy", e);
      notify.error(t("copyFailed"));
    }
  }
  return (
    <>
      <button type="button" className="btn btn--line btn--sm" disabled={off} title={t("copy")} onClick={() => void copy()}><Copy aria-hidden /><span>{t("copy")}</span></button>
      <button type="button" className="btn btn--line btn--sm" disabled={off} title={t("save")} onClick={() => saveText(title, body)}><Download aria-hidden /><span>{t("save")}</span></button>
      <button type="button" className="btn btn--line btn--sm" disabled={off} title={t("print")} onClick={() => printText(title, note, body)}><Printer aria-hidden /><span>{t("print")}</span></button>
    </>
  );
}
