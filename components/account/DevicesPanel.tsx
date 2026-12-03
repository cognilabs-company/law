"use client";

import "@/components/portal/profile1920.css";
import "@/components/portal/accountAudit.css";
import "./security.css";
import { useEffect, useId, useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Skeleton, EmptyState, ErrorState } from "@/components/portal/DataState";
import CheckBox from "@/components/CheckBox";
import Menu, { type MenuEntry } from "@/components/ui/Menu";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { IconEdit, IconLock, IconLogout, IconMonitor, IconShieldCheck, IconSmartphone, IconTablet, IconAlert } from "@/components/icons";
import PasswordChangeModal from "./PasswordChangeModal";
import { useAuth } from "@/lib/auth";
import { useResourceOne } from "@/lib/useResource";
import { dateTimeFull } from "@/lib/date";
import { errDetail, errorCode } from "@/lib/http";
import { notify } from "@/lib/toast";
import { listDevices, renameDevice, reportNotMe, signOutDevice, type AccountDevice, type DeviceType } from "@/lib/services/security";

export const DEVICES_CHANGED = "lexgo:devices-changed";
type T = ReturnType<typeof useTranslations>;

export function DeviceTypeIcon({ type }: { type: DeviceType }) {
  if (type === "tablet") return <IconTablet />;
  if (type === "phone") return <IconSmartphone />;
  return <IconMonitor />;
}

// "Hozir faol" is the server's Uzbek; other languages say it from the time.
const ACTIVE_NOW_MS = 2 * 60_000;
export function deviceActivity(d: AccountDevice, t: T, locale: string, now = Date.now()): string {
  if (locale === "uz" && d.lastActivityLabel) return d.lastActivityLabel;
  const at = Date.parse(d.lastSeenAt);
  if (Number.isNaN(at)) return d.lastActivityLabel && locale === "uz" ? d.lastActivityLabel : "";
  if (d.status === "active" && now - at < ACTIVE_NOW_MS) return t("activeNow");
  return t("lastActive", { time: dateTimeFull(d.lastSeenAt, locale) });
}

/** "Telefon · iOS 18.1 · Ilova 2.4.0" — the type in the reader's language, never an IP. */
export function deviceMetaLine(d: AccountDevice, t: T): string {
  const kind = d.type !== "unknown" || !d.typeLabel ? t(`type.${d.type}`) : d.typeLabel;
  const parts = [kind, d.customName && d.autoName && d.autoName !== d.customName ? d.autoName : "", d.browser, d.os, d.appVersion ? t("app", { v: d.appVersion }) : ""];
  return [...new Set(parts.filter(Boolean))].join(" · ");
}

// Active devices (contract 2026-12-03 §1): one row per device, current one
// first; rename, sign out, and "Bu men emasman" which signs the device out
// and opens the password change. Shared by every profile's security tab.
export default function DevicesPanel() {
  const t = useTranslations("accountSecurity.devices");
  const locale = useLocale();
  const { logout } = useAuth();
  const uid = useId();
  const [key, setKey] = useState(0);
  const [all, setAll] = useState(false);
  const res = useResourceOne(() => listDevices(all), [key, all]);
  const [renaming, setRenaming] = useState<{ id: string; value: string } | null>(null);
  const [busy, setBusy] = useState("");
  const [pw, setPw] = useState<"" | "plain" | "notMe">("");
  const reload = () => setKey((k) => k + 1);
  const list = res.data;
  const items = list?.items ?? [];

  // Another tab or the realtime host signed a device out: read again.
  useEffect(() => {
    const on = () => setKey((k) => k + 1);
    window.addEventListener(DEVICES_CHANGED, on);
    return () => window.removeEventListener(DEVICES_CHANGED, on);
  }, []);

  async function saveName(e: FormEvent) {
    e.preventDefault();
    if (!renaming || busy) return;
    setBusy(renaming.id);
    try {
      await renameDevice(renaming.id, renaming.value);
      notify.success(t("renamed"), { id: `device-${renaming.id}` });
      setRenaming(null);
      reload();
    } catch (x) {
      notify.error(t("renameFailed"), { id: `device-${renaming.id}`, error: x });
    } finally {
      setBusy("");
    }
  }

  async function signOut(d: AccountDevice) {
    const ok = await confirmDialog({ title: t("signOutTitle", { name: d.name || t("unnamed") }), text: d.current ? t("signOutCurrentText") : t("signOutText"), confirmLabel: t("signOut"), tone: "danger" });
    if (!ok) return;
    setBusy(d.id);
    try {
      const r = await signOutDevice(d.id, list?.legacy);
      if (r.isCurrent || d.current) {
        logout();
        return;
      }
      notify.success(t("signedOut"), { id: `device-${d.id}`, body: r.sessionsRevoked > 1 ? t("signedOutN", { n: r.sessionsRevoked }) : undefined });
      reload();
    } catch (x) {
      notify.error(t("signOutFailed"), { id: `device-${d.id}`, error: x });
    } finally {
      setBusy("");
    }
  }

  async function notMe(d: AccountDevice) {
    const ok = await confirmDialog({ title: t("notMeTitle"), text: t("notMeText", { name: d.name || t("unnamed") }), confirmLabel: t("notMeConfirm"), tone: "danger" });
    if (!ok) return;
    setBusy(d.id);
    try {
      await reportNotMe(d.id);
      notify.warning(t("notMeDone"), { id: `device-${d.id}` });
      reload();
      setPw("notMe");
    } catch (x) {
      const msg = errorCode(x) === "current_device_not_me" ? t("notMeCurrent") : errDetail(x) || t("signOutFailed");
      notify.error(msg, { id: `device-${d.id}` });
    } finally {
      setBusy("");
    }
  }

  const count = all ? list?.activeCount ?? 0 : items.length;
  return (
    <div className="ppanel secx-devs" data-ai-target="profile:sessions" data-ai-id="profile.sessions" data-ai-type="section">
      <div className="ppanel__h">
        <b className="ppanel__t">
          <span className="pico">
            <IconMonitor />
          </span>
          {t("title")}
          {res.status === "ready" && count ? <span className="cx-count">{count}</span> : null}
        </b>
        <button type="button" className="btn btn--line btn--sm" onClick={() => setPw("plain")} data-ai-id="profile.password.open">
          <IconLock />
          {t("changePassword")}
        </button>
      </div>
      <p className="ppanel__note">{t("lead")}</p>
      {list && !list.legacy ? (
        <CheckBox className="secx-devs__all" checked={all} onChange={setAll}>
          {t("showInactive")}
        </CheckBox>
      ) : null}
      {res.status === "loading" ? (
        <Skeleton rows={2} />
      ) : res.status === "error" ? (
        <ErrorState onRetry={reload} compact />
      ) : !items.length ? (
        <EmptyState size="sm" icon={<IconMonitor />} title={t("empty")} />
      ) : (
        <div className="alist pf-list" data-ai-private>
          {items.map((d) => {
            const active = d.status === "active";
            const entries: MenuEntry[] = [
              { key: "rename", label: t("rename"), icon: <IconEdit />, onSelect: () => setRenaming({ id: d.id, value: d.customName || d.name }), disabled: !!list?.legacy },
              ...(active && !d.current ? [{ key: "notMe", label: t("notMe"), icon: <IconAlert />, danger: true, onSelect: () => void notMe(d), disabled: !!list?.legacy } as MenuEntry] : []),
            ];
            const activity = deviceActivity(d, t, locale);
            return (
              <div className={`creq pf-row secx-dev${d.current ? " is-current" : ""}${active ? "" : " is-off"}`} key={d.id} data-device={d.id}>
                <span className="pf-row__ic" aria-hidden="true">
                  <DeviceTypeIcon type={d.type} />
                </span>
                <div className="creq__m">
                  <b>
                    <span className="secx-dev__name">{d.name || t("unnamed")}</span>
                    {d.current ? <em className="csess__now">{t("thisDevice")}</em> : null}
                    {d.trusted && active ? (
                      <em className="aud-tag aud-tag--ok" title={t("trustedHint")}>
                        <IconShieldCheck aria-hidden="true" />
                        {t("trusted")}
                      </em>
                    ) : null}
                    {!active ? <em className="aud-tag">{t.has(`status.${d.status}`) ? t(`status.${d.status}`) : t("status.signed_out")}</em> : null}
                    {d.identityQuality === "fallback" ? (
                      <em className="aud-tag" title={t("fallbackHint")}>
                        {t("fallback")}
                      </em>
                    ) : null}
                  </b>
                  {deviceMetaLine(d, t) ? <span>{deviceMetaLine(d, t)}</span> : null}
                  {activity || d.activeSessions > 1 ? <span className="secx-dev__when">{[activity, d.activeSessions > 1 ? t("sessions", { n: d.activeSessions }) : ""].filter(Boolean).join(" · ")}</span> : null}
                  {renaming?.id === d.id ? (
                    <form className="secx-ren" onSubmit={saveName}>
                      <label htmlFor={`${uid}-${d.id}`} className="sr-only">
                        {t("renameLabel")}
                      </label>
                      <input id={`${uid}-${d.id}`} value={renaming.value} maxLength={60} autoFocus placeholder={t("renamePh")} onChange={(e) => setRenaming({ id: d.id, value: e.target.value })} onKeyDown={(e) => e.key === "Escape" && setRenaming(null)} />
                      <button type="submit" className="btn btn--pri btn--sm" disabled={busy === d.id}>
                        {t("save")}
                      </button>
                      <button type="button" className="btn btn--line btn--sm" onClick={() => setRenaming(null)}>
                        {t("cancel")}
                      </button>
                      {d.autoName ? <small>{t("renameHint", { name: d.autoName })}</small> : null}
                    </form>
                  ) : null}
                </div>
                <div className="pf-row__end">
                  {active ? (
                    <button className="btn btn--line btn--sm" type="button" onClick={() => void signOut(d)} disabled={busy === d.id} data-ai-id="profile.sessions.sign-out">
                      <IconLogout />
                      {t("signOut")}
                    </button>
                  ) : null}
                  {list?.legacy ? null : <Menu items={entries} label={t("more")} triggerLabel={`${t("more")}: ${d.name}`} tip={t("more")} size="sm" variant="line" align="end" tipAlign="end" tipSide="bottom" busy={busy === d.id} reveal={false} />}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {pw ? <PasswordChangeModal afterNotMe={pw === "notMe"} onClose={() => setPw("")} /> : null}
    </div>
  );
}
