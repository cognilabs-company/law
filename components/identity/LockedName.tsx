"use client";

import "./identity.css";
import { useId } from "react";
import { useTranslations } from "next-intl";
import { Lock } from "lucide-react";

// The official name of a verified person: shown, never edited. The parts are
// the server's own; without them the full name stands as it came.
export default function LockedName({ name, firstName, lastName, middleName }: { name: string; firstName?: string; lastName?: string; middleName?: string }) {
  const t = useTranslations("myid.badge");
  const id = useId();
  const parts = [
    { key: "last_name", value: lastName },
    { key: "first_name", value: firstName },
    { key: "middle_name", value: middleName },
  ].filter((x): x is { key: string; value: string } => !!x.value?.trim());
  const rows = firstName?.trim() && lastName?.trim() ? parts : [{ key: "full_name", value: name }];
  return (
    <div className="idl" role="group" aria-describedby={id} data-ai-private>
      <dl>
        {rows.map((r) => (
          <div key={r.key}>
            <dt>{t(`f.${r.key}`)}</dt>
            <dd>{r.value || "—"}</dd>
          </div>
        ))}
      </dl>
      <p id={id}>
        <Lock aria-hidden />
        {t("locked")}
      </p>
    </div>
  );
}
