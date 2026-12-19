"use client";

import { useEffect, useMemo, useRef } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  BadgeCheck,
  ClipboardCheck,
  Code,
  FileSpreadsheet,
  FileText,
  Globe,
  Headphones,
  Inbox,
  Landmark,
  LayoutDashboard,
  ListChecks,
  Megaphone,
  MessageSquarePlus,
  Scale,
  ScrollText,
  Shield,
  Siren,
  Users,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react";
import { Link } from "@/i18n/navigation";
import { SPACE_LABEL, type QuickLink, type Space } from "./wsCore";

export type RailView = "panel" | "reports" | "requests" | "queue";

export const SPACE_ICON: Record<Space, LucideIcon> = {
  admin: Landmark,
  crm: Headphones,
  marketing: Megaphone,
  hrm: Users,
  pro: Scale,
  web: Globe,
  legal: FileText,
  developer: Code,
};

export function linkIcon(href: string): LucideIcon {
  if (href.endsWith("/urgent-documents")) return ScrollText;
  if (href.endsWith("/sos")) return Siren;
  if (href.endsWith("/inbox")) return href.includes("/developer/") ? ClipboardCheck : Inbox;
  if (href.endsWith("/practice")) return BadgeCheck;
  if (href.endsWith("/documents")) return FileText;
  if (href.endsWith("/expenses")) return Wallet;
  return ArrowUpRight;
}

export const VIEW_META: { id: RailView; label: string; Icon: LucideIcon }[] = [
  { id: "panel", label: "Ko'rsatkichlar", Icon: LayoutDashboard },
  { id: "reports", label: "Hisobotlar", Icon: FileSpreadsheet },
  { id: "requests", label: "So'rovlar", Icon: MessageSquarePlus },
  { id: "queue", label: "Dasturchi navbati", Icon: ListChecks },
];

type Props = {
  space: Space;
  spaces: Space[];
  links: QuickLink[];
  view: RailView;
  developer: boolean;
  freshCount: number;
  openQueue: number;
  name: string;
  roleLine: string;
  open: boolean;
  onView: (v: RailView) => void;
  onClose: () => void;
};

export default function WsRail({
  space,
  spaces,
  links,
  view,
  developer,
  freshCount,
  openQueue,
  name,
  roleLine,
  open,
  onView,
  onClose,
}: Props) {
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const groups = useMemo(() => {
    const map = new Map<Space, QuickLink[]>();
    for (const l of links) map.set(l.space, [...(map.get(l.space) ?? []), l]);
    return [...map.entries()];
  }, [links]);

  const badges: Record<RailView, number> = { panel: 0, reports: 0, requests: freshCount, queue: openQueue };
  const items = VIEW_META.filter((v) => v.id !== "queue" || developer);

  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase())
      .join("") || "";

  return (
    <>
      <button type="button" className="wsr-scrim" data-open={open || undefined} aria-label="Menyuni yopish" tabIndex={-1} onClick={onClose} />
      <aside id="wsr-rail" className="wsr" data-open={open || undefined} aria-label="Ish maydoni menyusi">
        <div className="wsr__brand">
          <span className="wsr__logo" aria-hidden="true">
            <Shield size={18} strokeWidth={2} />
          </span>
          <span className="wsr__name">
            <b>Tezkor Himoya</b>
            <small>Ish maydoni</small>
          </span>
          <button ref={closeRef} type="button" className="wsr__x" onClick={onClose} aria-label="Menyuni yopish">
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="wsr__scroll">
          <div className="wsr__grp" role="group" aria-label={`${SPACE_LABEL[space]} bo'limlari`}>
            <p className="wsr__h">{SPACE_LABEL[space]}</p>
            <ul>
              {items.map(({ id, label, Icon }) => (
                <li key={id}>
                  <button
                    type="button"
                    aria-current={view === id ? "page" : undefined}
                    onClick={() => {
                      onView(id);
                      onClose();
                    }}
                  >
                    <Icon size={20} aria-hidden="true" />
                    <span>{label}</span>
                    {badges[id] > 0 && (
                      <em className="wsr__badge">
                        {badges[id]}
                        <span className="sr-only"> ta</span>
                      </em>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <nav aria-label="Ish maydonlari" className="wsr__grp">
            <p className="wsr__h">Maydonlar</p>
            <ul>
              {spaces.map((s) => {
                const Icon = SPACE_ICON[s];
                return (
                  <li key={s}>
                    <Link href={`/workspace/${s}`} aria-current={s === space ? "page" : undefined} onClick={onClose}>
                      <Icon size={20} aria-hidden="true" />
                      <span>{SPACE_LABEL[s]}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>

          {groups.length > 0 && (
            <nav aria-label="Vositalar">
              {groups.map(([s, list]) => (
                <div key={s} className="wsr__grp">
                  <p className="wsr__h">{`Vositalar · ${SPACE_LABEL[s]}`}</p>
                  <ul>
                    {list.map((l) => {
                      const Icon = linkIcon(l.href);
                      return (
                        <li key={l.href}>
                          <Link href={l.href} title={l.hint} onClick={onClose}>
                            <Icon size={20} aria-hidden="true" />
                            <span>{l.label}</span>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </nav>
          )}
        </div>

        <div className="wsr__foot">
          <div className="wsr__me">
            <span className="wsr__av" aria-hidden="true">
              {initials || <Users size={16} />}
            </span>
            <span className="wsr__who">
              <b>{name || "Profil"}</b>
              {roleLine && <small>{roleLine}</small>}
            </span>
          </div>
          <Link href="/" className="wsr__back" onClick={onClose}>
            <ArrowLeft size={18} aria-hidden="true" />
            <span>Saytga qaytish</span>
          </Link>
        </div>
      </aside>
    </>
  );
}
