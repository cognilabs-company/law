"use client";

import "./fileRules.css";
import { useTranslations } from "next-intl";
import { FileArchive, FileImage, FileSpreadsheet, FileText, FileType2, Music4, type LucideIcon } from "lucide-react";

// Beside "Fayl qo'shish": what may be added, how large and how many. The
// kinds are the ones of lib/attachRules.
const KINDS: { key: string; tone: string; icon: LucideIcon }[] = [
  { key: "pdf", tone: "red", icon: FileText },
  { key: "word", tone: "blue", icon: FileType2 },
  { key: "excel", tone: "green", icon: FileSpreadsheet },
  { key: "image", tone: "violet", icon: FileImage },
  { key: "media", tone: "amber", icon: Music4 },
  { key: "zip", tone: "gray", icon: FileArchive },
];

export default function FileRules({ mb, files, voiceMin, note }: { mb: number; files: number; voiceMin?: number; note?: string }) {
  const t = useTranslations("fileRules");
  return (
    <div className="frules">
      <ul aria-label={t("kinds")}>
        {KINDS.map(({ key, tone, icon: Icon }) => (
          <li key={key} className={`frules-${tone}`}>
            <Icon aria-hidden />
            {t(`kind.${key}`)}
          </li>
        ))}
      </ul>
      <p>{[note ?? t("limit", { mb, n: files }), voiceMin ? t("voice", { n: voiceMin }) : ""].filter(Boolean).join(" ")}</p>
    </div>
  );
}
