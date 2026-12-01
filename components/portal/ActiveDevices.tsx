"use client";

import "./profile1920.css";
import "./accountSettings.css";
import { useState, type ReactElement } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { apiMe, listSessions, revokeSession, type UserSession } from "@/lib/services/backend";
import { ApiError } from "@/lib/http";
import { useResource } from "@/lib/useResource";
import { hasStoredSession, useAuth } from "@/lib/auth";
import { dateTimeFull } from "@/lib/date";
import { notify } from "@/lib/toast";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState, ErrorState, Skeleton } from "@/components/portal/DataState";
import { IconMonitor, IconSmartphone, IconTablet } from "@/components/icons";

/** The device a session runs on, by its name ("Chrome · macOS", "iPhone 15"). */
export function DeviceIcon({ label }: { label: string }) {
  if (/ipad|tablet/i.test(label)) return <IconTablet />;
  if (/iphone|android|ios|mobile|phone/i.test(label)) return <IconSmartphone />;
  return <IconMonitor />;
}

// Active devices (TEZKOR_HIMOYA_ACCOUNT_SETTINGS 2026-11-28 §2). GET
// /auth/sessions lists one row per device — sign-ins grouped by the device id
// the client sends, so a network change is not a new device. A row is called
// by its device name; the last activity and a "Current device" badge go
// with it, the IP only as small secondary text. "Sign out" revokes the
// device's every session (DELETE /auth/sessions/{representative id}), then
// the list is read again; signing this very device out wipes the local sign-in
// and goes to the sign-in page.
export default function ActiveDevices({ aiId }: { aiId?: string }): ReactElement {
  const t = useTranslations("accountSettings.devices");
  const locale = useLocale();
  const router = useRouter();
  const { endRevokedSession, logout } = useAuth();
  const [key, setKey] = useState(0);
  const [busy, setBusy] = useState("");
  const sessions = useResource(() => listSessions(), [key]);
  const reload = () => setKey((k) => k + 1);
  const nameOf = (s: UserSession) => s.deviceLabel || t("unknown");

  async function revoke(s: UserSession) {
    if (busy) return;
    const ok = await confirmDialog({
      title: s.current ? t("revokeCurrentTitle") : t("revokeTitle", { name: nameOf(s) }),
      text: s.current ? t("revokeCurrentText") : t("revokeText"),
      confirmLabel: t("revokeConfirm"),
      cancelLabel: t("keep"),
      tone: "danger",
    });
    if (!ok) return;
    const flagged = sessions.data.some((x) => x.current !== undefined);
    setBusy(s.id);
    try {
      await revokeSession(s.id);
      if (s.current) {
        // The server already ended this sign-in: wipe it here, send nothing more.
        endRevokedSession();
        router.replace("/login");
        return;
      }
      // No row said which one is this device: if this sign-in is gone, leave.
      if (!flagged) {
        try {
          await apiMe();
        } catch (e) {
          if (e instanceof ApiError && e.status === 401 && !hasStoredSession()) {
            logout();
            return;
          }
        }
      }
      notify.success(t("revoked"), { id: `device-revoke-${s.id}` });
      reload();
    } catch (e) {
      notify.error(t("revokeFailed"), { id: `device-revoke-${s.id}`, error: e });
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="ppanel acs" data-ai-target="profile:sessions" data-ai-id={aiId} data-ai-type={aiId ? "section" : undefined}>
      <div className="ppanel__h">
        <b className="ppanel__t">
          <span className="pico">
            <IconMonitor />
          </span>
          {t("title")}
          {sessions.status === "ready" && sessions.data.length ? <span className="cx-count">{sessions.data.length}</span> : null}
        </b>
      </div>
      <p className="ppanel__note">{t("lead")}</p>
      {sessions.status === "loading" ? (
        <Skeleton rows={2} />
      ) : sessions.status === "error" ? (
        <ErrorState error={sessions.error} onRetry={reload} compact />
      ) : !sessions.data.length ? (
        <EmptyState size="sm" icon={<IconMonitor />} title={t("empty")} />
      ) : (
        <div className="alist pf-list" data-ai-private>
          {sessions.data.map((s) => (
            <div className={`creq pf-row acs-dev${s.current ? " is-current" : ""}`} key={s.id} data-device-id={s.id}>
              <span className="pf-row__ic" aria-hidden="true">
                <DeviceIcon label={s.deviceLabel} />
              </span>
              <div className="creq__m">
                <b>
                  <span className="acs-dev__name">{nameOf(s)}</span>
                  {s.current ? <em className="csess__now">{t("current")}</em> : null}
                </b>
                <span>{s.lastUsedAt ? t("lastActive", { date: dateTimeFull(s.lastUsedAt, locale) }) : null}</span>
                {s.ip ? <small className="acs-dev__ip">{t("ip", { ip: s.ip })}</small> : null}
              </div>
              <div className="pf-row__end">
                <button className="btn btn--line btn--sm" type="button" onClick={() => void revoke(s)} disabled={!!busy} aria-busy={busy === s.id || undefined}>
                  {t("revoke")}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
