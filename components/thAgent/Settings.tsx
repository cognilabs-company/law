"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { http } from "@/lib/http";
import { useAuth } from "@/lib/auth";
import { notify } from "@/lib/toast";
import CheckBox from "@/components/CheckBox";
import { IconExternal, IconRefresh, IconSend, IconSliders } from "@/components/icons";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { RULES, errKey, errText, profileBody, root, write, type Profile } from "./model";
import { Head } from "./bits";
import { tk } from "./plan";

export function Settings({ value, reload }: { value: Profile; reload: () => void }) {
  return (
    <>
      <Rights key={value.revision} value={value} reload={reload} />
      <Telegram value={value} reload={reload} />
    </>
  );
}

// The agent's name and capabilities (PUT sends only the four writable
// fields, every returned flag kept).
function Rights({ value, reload }: { value: Profile; reload: () => void }) {
  const t = useTranslations("thAgent.settings");
  const te = useTranslations("thAgent.err");
  const [p, set] = useState<Profile>({ ...value, display_name: value.display_name ?? "" });
  const [busy, setBusy] = useState(false);
  // The name used when the field is left empty (the profile's own `name` is
  // the agent's).
  const own = useAuth().session?.name;
  const dirty = JSON.stringify(profileBody(p)) !== JSON.stringify(profileBody({ ...value, display_name: value.display_name ?? "" }));

  async function save() {
    setBusy(true);
    try {
      await write(`${root}/profile`, profileBody(p), "PUT");
      notify.success(t("saved"));
      reload();
    } catch (e) {
      notify.error(errText(te, e));
      if (errKey(e) === "stale") reload();
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="lx-card lxp-main tha-settings" aria-labelledby="tha-set-h" data-unsaved={dirty}>
      <Head id="tha-set-h" icon={<IconSliders />} title={t("title")} lead={t("lead")} />
      <CheckBox checked={p.enabled} onChange={(enabled) => set({ ...p, enabled })} hint={t("enabledHint")}>
        {t("enabled")}
      </CheckBox>
      <label className="tha-field tha-field--block">
        <span>{t("name")}</span>
        <input className="input" value={p.display_name} placeholder={own || t("namePh")} maxLength={90} onChange={(e) => set({ ...p, display_name: e.target.value })} />
        <small className="tha-mute">{t("nameHint")}</small>
      </label>
      <h3 className="tha-sub">{t("rules")}</h3>
      <div className="tha-rules">
        {RULES.map((k) => (
          <CheckBox key={k} checked={!!p.permissions?.[k]} onChange={(v) => set({ ...p, permissions: { ...p.permissions, [k]: v } })} hint={t(`ruleHint.${k}`)}>
            {t(`rule.${k}`)}
          </CheckBox>
        ))}
      </div>
      <div className="tha-row tha-save">
        {dirty ? <small className="tha-row__grow tha-mute">{t("unsaved")}</small> : <span className="tha-row__grow" />}
        <button type="button" className="btn btn--pri btn--sm" disabled={busy || !dirty} onClick={() => void save()}>{t("save")}</button>
      </div>
    </section>
  );
}

const COMMANDS = ["yordam", "bugun", "ertaga", "nazorat", "vazifalar", "tasdiqlar", "hisobot", "kechki hisobot", "ruxsatlarim", "yangi"] as const;

// The private Telegram link. It lives in memory until it expires, is never
// logged, stored or sent to analytics, and opens only from the person's own
// click on it. Coming back to the page reads the link's status again (focus
// is watched by the page's own profile read).
function Telegram({ value, reload }: { value: Profile; reload: () => void }) {
  const t = useTranslations("thAgent.settings");
  const te = useTranslations("thAgent.err");
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<{ url: string; until: number; at: string }>();
  const linked = value.telegram_linked;

  useEffect(() => {
    if (!link || linked) return;
    const back = () => document.visibilityState === "visible" && reload();
    const timer = setTimeout(() => setLink(undefined), Math.max(0, link.until - Date.now()));
    document.addEventListener("visibilitychange", back);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", back);
    };
  }, [link, linked, reload]);

  async function getLink() {
    setBusy(true);
    try {
      const r = await write<{ url: string; expires_at?: string }>(`${root}/telegram/link`, {});
      if (new URL(r.url).origin !== "https://t.me") throw new Error("unexpected link");
      const end = tk(r.expires_at);
      setLink({ url: r.url, until: end?.ms ?? Date.now() + 5 * 60_000, at: end?.hm ?? "" });
    } catch (e) {
      notify.error(errText(te, e));
    } finally {
      setBusy(false);
    }
  }
  async function unlink() {
    const ok = await confirmDialog({ title: t("tgUnlinkTitle"), text: t("tgUnlinkText"), confirmLabel: t("tgUnlink"), cancelLabel: t("cancel"), tone: "danger" });
    if (!ok) return;
    setBusy(true);
    try {
      await http(`${root}/telegram/link`, { method: "DELETE" });
      setLink(undefined);
      notify.success(t("tgUnlinked"));
      reload();
    } catch (e) {
      notify.error(errText(te, e));
      reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="lx-card lxp-main tha-tg" aria-labelledby="tha-tg-h">
      <Head id="tha-tg-h" icon={<IconSend />} title={t("tgTitle")} lead={linked ? t("tgLinked") : t("tgLead")} />
      {linked ? (
        <>
          <p className="tha-mute">{t("tgUse")}</p>
          <dl className="tha-cmds">
            {COMMANDS.map((c) => (
              <div key={c}>
                <dt>/agent {c}</dt>
                <dd>{t(`cmd.${c.replace(" ", "_")}`)}</dd>
              </div>
            ))}
          </dl>
          <p className="tha-mute">{t("tgInApp")}</p>
          <div className="tha-row">
            <button type="button" className="btn btn--line btn--sm tha-danger" disabled={busy} onClick={() => void unlink()}>{t("tgUnlink")}</button>
          </div>
        </>
      ) : value.telegram_available ? (
        <>
          <ol className="tha-steps">
            <li>{t("tgStep1")}</li>
            <li>{t("tgStep2")}</li>
            <li>{t("tgStep3")}</li>
          </ol>
          <div className="tha-row">
            {link ? (
              <>
                <a className="btn btn--pri btn--sm" href={link.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
                  <IconExternal aria-hidden="true" />
                  {t("tgOpen")}
                </a>
                <button type="button" className="btn btn--line btn--sm" onClick={reload}>
                  <IconRefresh aria-hidden="true" />
                  {t("tgCheck")}
                </button>
              </>
            ) : (
              <button type="button" className="btn btn--pri btn--sm" disabled={busy} onClick={() => void getLink()}>
                <IconSend aria-hidden="true" />
                {t("tgLink")}
              </button>
            )}
          </div>
          {link?.at ? <p className="tha-mute" role="status">{t("tgUntil", { at: link.at })}</p> : null}
        </>
      ) : (
        <p className="tha-mute">{t("tgOff")}</p>
      )}
    </section>
  );
}
