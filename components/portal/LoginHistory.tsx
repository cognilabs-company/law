"use client";

import "./profile1920.css";
import "./accountSettings.css";
import { useState, type ReactElement } from "react";
import { useLocale, useTranslations } from "next-intl";
import { isFailedLogin, listLoginHistory, type LoginEvent } from "@/lib/services/accountActivity";
import { useResource } from "@/lib/useResource";
import { dateTimeFull } from "@/lib/date";
import { EmptyState, ErrorState, Skeleton } from "@/components/portal/DataState";
import { IconAlert, IconHistory, IconShieldCheck } from "@/components/icons";

const FIRST = 10;

// Login history (TEZKOR_HIMOYA_ACCOUNT_SETTINGS 2026-11-28 §3), in place of
// the old "security events": GET /auth/login-history (or the compatible
// /auth/security-events), newest first. A row is what happened (the type /
// status in the reader's language), the device and the local time; nothing
// raw from the server's security records, and no "IP changed" alarm — people
// switch networks. A sign-in whose session later ended is still a sign-in.
export default function LoginHistory(): ReactElement {
  const t = useTranslations("accountSettings.loginHistory");
  const td = useTranslations("accountSettings.devices");
  const locale = useLocale();
  const [key, setKey] = useState(0);
  const [all, setAll] = useState(false);
  const events = useResource(() => listLoginHistory(), [key]);
  const rows = all ? events.data : events.data.slice(0, FIRST);

  const title = (e: LoginEvent) => {
    const failed = isFailedLogin(e);
    if (t.has(`types.${e.type}`)) return t(`types.${e.type}`);
    // An unknown kind: the server's own (Uzbek) words in Uzbek, else the plain outcome.
    if (locale === "uz" && e.title) return e.title;
    return failed ? t("types.login_failed") : e.title || t("types.login");
  };
  const method = (m: string) => {
    const k = m.toLowerCase();
    return t.has(`methods.${k}`) ? t(`methods.${k}`) : "";
  };

  return (
    <div className="ppanel acs" data-ai-target="profile:security-events" data-ai-id="profile.login-history" data-ai-type="section">
      <div className="ppanel__h">
        <b className="ppanel__t">
          <span className="pico">
            <IconHistory />
          </span>
          {t("title")}
          {events.status === "ready" && events.data.length ? <span className="cx-count">{events.data.length}</span> : null}
        </b>
      </div>
      <p className="ppanel__note">{t("lead")}</p>
      {events.status === "loading" ? (
        <Skeleton rows={3} />
      ) : events.status === "error" ? (
        <ErrorState error={events.error} onRetry={() => setKey((k) => k + 1)} compact />
      ) : !events.data.length ? (
        <EmptyState size="sm" icon={<IconHistory />} title={t("empty")} />
      ) : (
        <>
          <ul className="alist pf-list acs-list" data-ai-private>
            {rows.map((e, i) => {
              const failed = isFailedLogin(e);
              return (
                <li className={`creq pf-row acs-login${failed ? " is-failed" : ""}`} key={e.id || `${e.createdAt}-${i}`}>
                  <span className="pf-row__ic" aria-hidden="true">
                    {failed ? <IconAlert /> : <IconShieldCheck />}
                  </span>
                  <div className="creq__m">
                    <b>{title(e)}</b>
                    <span>{[e.deviceName || td("unknown"), method(e.method), e.createdAt ? dateTimeFull(e.createdAt, locale) : ""].filter(Boolean).join(" · ")}</span>
                    {e.ip ? <small className="acs-dev__ip">{td("ip", { ip: e.ip })}</small> : null}
                  </div>
                  <div className="pf-row__end">
                    <em className={`acs-st acs-st--${failed ? "err" : "ok"}`}>{failed ? t("status.failed") : t("status.success")}</em>
                  </div>
                </li>
              );
            })}
          </ul>
          {events.data.length > FIRST ? (
            <button type="button" className="btn btn--line btn--sm acs-more" onClick={() => setAll((v) => !v)} aria-expanded={all}>
              {all ? t("showLess") : t("showAll", { n: events.data.length })}
            </button>
          ) : null}
        </>
      )}
    </div>
  );
}
