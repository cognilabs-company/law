"use client";

import "./profile1920.css";
import "./accountAudit.css";
import { useTranslations } from "next-intl";
import type { ActivityChange, LoginEvent, UserSession } from "@/lib/services/backend";
import DevicesPanel from "@/components/account/DevicesPanel";
import SecurityLogPanel from "@/components/account/SecurityLogPanel";
import ActivityJournal from "@/components/account/ActivityJournal";
import { dateTimeFull } from "@/lib/date";

function fmt(s: string, locale: string) {
  if (!s) return "";
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s : dateTimeFull(s, locale);
}
type T = ReturnType<typeof useTranslations>;

/** A Before/After value as plain text: never HTML, never raw JSON. */
export function activityValueText(v: unknown, t: T): string {
  if (v === null || v === undefined || v === "") return t("empty");
  if (typeof v === "boolean") return v ? t("yes") : t("no");
  if (typeof v === "string" || typeof v === "number") return String(v);
  if (Array.isArray(v)) return v.length ? v.map((x) => activityValueText(x, t)).join(", ") : t("empty");
  if (typeof v === "object") {
    const parts = Object.entries(v as Record<string, unknown>).map(([k, x]) => `${k}: ${activityValueText(x, t)}`);
    return parts.length ? parts.join("; ") : t("empty");
  }
  return String(v);
}

/** The field changes of one activity row, folded: "3 changes" → Before / After. */
export function ActivityChanges({ changes }: { changes?: ActivityChange[] }) {
  const t = useTranslations("portal.accountAudit");
  if (!changes?.length) return null;
  return (
    <details className="aud-chg">
      <summary>{t("changesN", { n: changes.length })}</summary>
      <div className="aud-chg__list" role="table">
        <div className="aud-chg__row aud-chg__row--h" role="row">
          <span role="columnheader">{t("field")}</span>
          <span role="columnheader">{t("before")}</span>
          <span role="columnheader">{t("after")}</span>
        </div>
        {changes.map((c, i) => (
          <div className="aud-chg__row" role="row" key={`${c.field}-${i}`}>
            <b role="cell">{c.label || c.field}</b>
            <span role="cell" className="aud-chg__old" data-k={t("before")}>{activityValueText(c.before, t)}</span>
            <span role="cell" className="aud-chg__new" data-k={t("after")}>{activityValueText(c.after, t)}</span>
          </div>
        ))}
      </div>
    </details>
  );
}

/** "Last active: … · IP …": the device first, the IP only as a detail. */
export function deviceMeta(s: UserSession, t: T, locale: string): string {
  return [s.lastUsedAt ? t("lastActive", { time: fmt(s.lastUsedAt, locale) }) : "", s.ip ? t("ipShort", { ip: s.ip }) : ""].filter(Boolean).join(" · ");
}

/** One login-history row's wording: title, then device · method · IP · time. */
export function loginRowText(e: LoginEvent, t: T, locale: string): { title: string; meta: string } {
  const title = e.title || (e.failed ? t("loginFailed") : t("loginOk"));
  const method = e.method && t.has(`method.${e.method}`) ? t(`method.${e.method}`) : "";
  return { title, meta: [e.deviceName, method, e.ip ? t("ipShort", { ip: e.ip }) : "", fmt(e.createdAt, locale)].filter(Boolean).join(" · ") };
}

// Account audit, user side: active devices and the sign-in and security log
// (contract 2026-12-03 §1-2), then the user's own activity journal with
// server filters, object history and Excel export (part 2 §4). Shared by
// the client, seller and staff profiles.
export default function AccountAudit({ withSessions = true }: { withSessions?: boolean }) {
  return (
    <>
      {withSessions ? <DevicesPanel /> : null}
      <SecurityLogPanel />
      <ActivityJournal scope={ME} />
    </>
  );
}
const ME = { kind: "me" } as const;
