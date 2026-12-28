"use client";

import "./spaceSwitcher.css";
import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { useAddress, useRouter } from "@/i18n/navigation";
import Select from "@/components/Select";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { useAdminPages } from "@/lib/adminPages";
import { hasAdminAccess, useAuth } from "@/lib/auth";
import { isAborted, logApiError } from "@/lib/http";
import { accessKey } from "@/lib/permissions";
import { spaceOfAddress } from "@/lib/spaces";
import { joinHomes, spaceHomes, type SpaceHome } from "@/lib/workspaceMetrics";
import { getAllSpaces } from "@/lib/services/workspaceReports";

// The departments of an account that works in more than one (2026-12-21 web
// guide §1): each opens the page its work is done on. The server names them
// (GET /workspace/spaces); one department, or none, shows nothing. Moving on
// unmounts the page left behind, so none of its data stays.
// `outside`: drawn where the staff menu is not read (a cabinet, HRM). There
// a department opens on a page everyone in it may see. `own`: the
// departments the menu itself has pages in.
const COMMON = ["/admin", "/internal", "/admin/reports"];
const NONE: readonly SpaceHome[] = [];
const commonPage = (path: string) => COMMON.includes(path);
export default function SpaceSwitcher({ look = "select", outside = false, own = NONE, onGo }: { look?: "select" | "menu"; outside?: boolean; own?: readonly SpaceHome[]; onGo?: () => void }) {
  const t = useTranslations("ws.space");
  const tr = useTranslations("ws.reports");
  const { session } = useAuth();
  const router = useRouter();
  const address = useAddress();
  const inMenu = useAdminPages();
  const opens = outside ? commonPage : inMenu;
  const me = accessKey(session);
  // Kept with the account and the rights it was asked for: another sign-in, or
  // a role given or taken, starts empty and asks again.
  const [got, setGot] = useState<{ me: string; spaces: string[] }>({ me: "", spaces: [] });
  useEffect(() => {
    if (!me) return;
    const ctl = new AbortController();
    getAllSpaces(ctl.signal)
      .then((spaces) => setGot({ me, spaces }))
      .catch((e) => {
        // No list: the departments of the menu are still offered.
        if (!isAborted(e)) logApiError("workspace.spaces", e);
      });
    return () => ctl.abort();
  }, [me]);
  const cabinet = session && session.role !== "client" ? `/portal/${session.role}` : session && !hasAdminAccess(session) ? "/portal/client" : "";
  const homes = useMemo(() => joinHomes(spaceHomes(got.me === me ? got.spaces : [], opens, cabinet), own), [got, me, opens, cabinet, own]);
  if (homes.length < 2) return null;

  const at: string = spaceOfAddress(address);
  const name = (space: string) => (t.has(space) ? t(space) : tr(`spaces.${space}`));
  async function go(space: string) {
    const href = homes.find((h) => h.space === space)?.href;
    if (!href || space === at) return;
    if (document.querySelector('[data-unsaved="true"]') && !(await confirmDialog({ title: tr("leaveTitle"), text: tr("leaveText"), confirmLabel: tr("leaveOk"), cancelLabel: tr("back"), tone: "danger" }))) return;
    onGo?.();
    router.push(href);
  }

  return look === "menu" ? (
    <div role="group" aria-label={t("label")} data-space-switcher>
      {homes.map((h) => (
        <button key={h.space} type="button" role="menuitemradio" aria-checked={h.space === at} className="opx-me__item" onClick={() => void go(h.space)}>
          <span className="opx-me__dot" data-on={h.space === at || undefined} aria-hidden />
          {name(h.space)}
        </button>
      ))}
    </div>
  ) : (
    <div className="ws-space" data-space-switcher>
      <Select value={at} onChange={(v) => void go(v)} ariaLabel={t("label")} options={homes.map((h) => ({ value: h.space, label: name(h.space) }))} />
    </div>
  );
}
