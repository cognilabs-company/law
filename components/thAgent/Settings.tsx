"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { http } from "@/lib/http";
import { useAuth } from "@/lib/auth";
import { notify } from "@/lib/toast";
import { IconExternal, IconRefresh, IconSend } from "@/components/icons";
import { AudioLines, BellRing, Bot, BrainCircuit, ChevronDown, ClipboardPen, Headphones, MonitorPlay, PhoneOutgoing, Unplug, type LucideIcon } from "lucide-react";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { RULES, errKey, errText, profileBody, root, write, type Profile, type RuleKey } from "./model";
import { Head, Rule } from "./bits";
import { tk } from "./plan";

export function Settings({ value, reload }: { value: Profile; reload: () => void }) {
  return (
    <>
      <Rights key={value.revision} value={value} reload={reload} />
      <Telegram value={value} reload={reload} />
    </>
  );
}

const ICON: Record<RuleKey, LucideIcon> = { intake: ClipboardPen, client_calls: PhoneOutgoing, screen_guidance: MonitorPlay, auto_memory: BrainCircuit, voice_approvals: AudioLines, copilot: Headphones, reminders: BellRing };
// Said only where the switch reaches somebody else or needs one more step.
const HINTED: readonly RuleKey[] = ["client_calls", "copilot", "voice_approvals"];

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
      <h2 id="tha-set-h" className="sr-only">{t("title")}</h2>
      <Rule big on={p.enabled} onChange={(enabled) => set({ ...p, enabled })} icon={<Bot />}>{t("enabled")}</Rule>
      <label className="tha-field tha-field--block">
        <span>{t("name")}</span>
        <input className="input" value={p.display_name} placeholder={own || t("namePh")} maxLength={90} onChange={(e) => set({ ...p, display_name: e.target.value })} />
      </label>
      <h3 className="tha-sub">{t("rules")}</h3>
      <div className="tha-rules">
        {RULES.map((k) => (
          <Rule key={k} on={!!p.permissions?.[k]} onChange={(v) => set({ ...p, permissions: { ...p.permissions, [k]: v } })} icon={<RuleIcon k={k} />} hint={HINTED.includes(k) ? t(`ruleHint.${k}`) : undefined}>
            {t(`rule.${k}`)}
          </Rule>
        ))}
      </div>
      <div className={`tha-save${dirty ? " is-dirty" : ""}`}>
        <small>{dirty ? t("unsaved") : ""}</small>
        <button type="button" className="btn btn--pri" disabled={busy || !dirty} onClick={() => void save()}>{t("save")}</button>
      </div>
    </section>
  );
}

function RuleIcon({ k }: { k: RuleKey }) {
  const Icon = ICON[k];
  return <Icon />;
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
      <Head id="tha-tg-h" icon={<IconSend />} title={t("tgTitle")} lead={linked ? t("tgLinked") : undefined}>
        {linked ? <button type="button" className="tha-ico tha-ico--quiet" aria-label={t("tgUnlink")} title={t("tgUnlink")} disabled={busy} onClick={() => void unlink()}><Unplug aria-hidden="true" /></button> : null}
      </Head>
      {linked ? (
        <>
          <p className="tha-mute">{t("tgUse")}</p>
          <details className="tha-more">
            <summary>{t("cmd.yordam")}<ChevronDown aria-hidden="true" /></summary>
            <dl className="tha-cmds">
              {COMMANDS.map((c) => (
                <div key={c}>
                  <dt>/agent {c}</dt>
                  <dd>{t(`cmd.${c.replace(" ", "_")}`)}</dd>
                </div>
              ))}
            </dl>
          </details>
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
