"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { http } from "@/lib/http";
import { notify } from "@/lib/toast";
import CheckBox from "@/components/CheckBox";
import { IconExternal, IconRefresh, IconSend, IconSliders } from "@/components/icons";
import { RULES, errKey, profileBody, root, write, type Profile } from "./model";
import { Head } from "./bits";

// The agent's name and capabilities (PUT sends only the four writable
// fields, every returned flag kept), and the private Telegram link. The
// link is opened as returned and never shown, built or logged.
export function Settings({ value, reload }: { value: Profile; reload: () => void }) {
  const t = useTranslations("thAgent.settings");
  const te = useTranslations("thAgent.err");
  const [p, set] = useState<Profile>({ ...value, display_name: value.display_name ?? "" });
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState("");
  const dirty = JSON.stringify(profileBody(p)) !== JSON.stringify(profileBody({ ...value, display_name: value.display_name ?? "" }));

  async function save() {
    setBusy(true);
    try {
      await write(`${root}/profile`, profileBody(p), "PUT");
      notify.success(t("saved"));
      reload();
    } catch (e) {
      notify.error(te(errKey(e)));
      if (errKey(e) === "stale") reload();
      setBusy(false);
    }
  }
  async function getLink() {
    setBusy(true);
    try {
      const r = await write<{ url: string }>(`${root}/telegram/link`, {});
      if (new URL(r.url).origin !== "https://t.me") throw new Error("unexpected link");
      setLink(r.url);
      window.open(r.url, "_blank", "noopener,noreferrer");
    } catch (e) {
      notify.error(te(errKey(e)));
    } finally {
      setBusy(false);
    }
  }
  async function unlink() {
    setBusy(true);
    try {
      await http(`${root}/telegram/link`, { method: "DELETE" });
      notify.success(t("tgUnlinked"));
      reload();
    } catch (e) {
      notify.error(te(errKey(e)));
      setBusy(false);
    }
  }

  return (
    <>
      <section className="lx-card lxp-main tha-settings" aria-labelledby="tha-set-h" data-unsaved={dirty}>
        <Head id="tha-set-h" icon={<IconSliders />} title={t("title")} lead={t("lead")} />
        <CheckBox checked={p.enabled} onChange={(enabled) => set({ ...p, enabled })} hint={t("enabledHint")}>
          {t("enabled")}
        </CheckBox>
        <label className="tha-field tha-field--block">
          <span>{t("name")}</span>
          <input className="input" value={p.display_name} placeholder={p.name || t("namePh")} maxLength={90} onChange={(e) => set({ ...p, display_name: e.target.value })} />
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

      <section className="lx-card lxp-main tha-tg" aria-labelledby="tha-tg-h">
        <Head id="tha-tg-h" icon={<IconSend />} title={t("tgTitle")} lead={value.telegram_linked ? t("tgLinked") : t("tgLead")} />
        {value.telegram_linked ? (
          <div className="tha-row">
            <p className="tha-row__grow tha-mute">{t("tgUse")}</p>
            <button type="button" className="btn btn--line btn--sm tha-danger" disabled={busy} onClick={() => void unlink()}>{t("tgUnlink")}</button>
          </div>
        ) : value.telegram_available ? (
          <>
            <ol className="tha-steps">
              <li>{t("tgStep1")}</li>
              <li>{t("tgStep2")}</li>
              <li>{t("tgStep3")}</li>
            </ol>
            <div className="tha-row">
              <button type="button" className="btn btn--pri btn--sm" disabled={busy} onClick={() => void getLink()}>
                <IconExternal aria-hidden="true" />
                {link ? t("tgAgain") : t("tgLink")}
              </button>
              {link ? (
                <button type="button" className="btn btn--line btn--sm" onClick={reload}>
                  <IconRefresh aria-hidden="true" />
                  {t("tgCheck")}
                </button>
              ) : null}
            </div>
          </>
        ) : (
          <p className="tha-mute">{t("tgOff")}</p>
        )}
      </section>
    </>
  );
}
