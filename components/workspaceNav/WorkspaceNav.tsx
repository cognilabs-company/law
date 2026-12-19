"use client";

import { LayoutDashboard } from "lucide-react";
import { usePathname } from "@/i18n/navigation";
import Menu, { menuHeading, menuSeparator, type MenuEntry } from "@/components/ui/Menu";
import { SPACE_LABEL, SPACE_LEAD } from "@/components/workspace/wsCore";
import { navPath } from "@/lib/roleNav";
import { shortcutsFor, useWorkspaceSpaces } from "./spaces";
import "./workspaceNav.css";

export type WorkspaceNavVariant = "pill" | "admin" | "icon" | "ccx" | "hn";

const LABEL = "Ish maydoni";

const CLASS: Record<WorkspaceNavVariant, string> = {
  pill: "lx-pill wsnav wsnav--pill",
  admin: "wsnav wsnav--admin",
  icon: "wsnav wsnav--icon",
  ccx: "opx-ibtn wsnav wsnav--icon",
  hn: "hn-ib wsnav wsnav--icon",
};

export default function WorkspaceNav({ variant = "pill" }: { variant?: WorkspaceNavVariant }) {
  const spaces = useWorkspaceSpaces();
  const pathname = navPath(usePathname());
  if (!spaces.length) return null;

  const here = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  const shortcuts = shortcutsFor(spaces);

  const items: MenuEntry[] = [
    menuHeading("h-spaces", "Ish maydonlari"),
    ...spaces.map(
      (s): MenuEntry => ({
        key: `space-${s}`,
        label: SPACE_LABEL[s],
        description: SPACE_LEAD[s],
        href: `/workspace/${s}`,
        checked: pathname === `/workspace/${s}`,
        aiId: `workspace.nav.${s}`,
      }),
    ),
    ...(shortcuts.length
      ? [
          menuSeparator("sep-shortcuts"),
          menuHeading("h-shortcuts", "Tezkor o'tish"),
          ...shortcuts.map(
            (s): MenuEntry => ({
              key: `go-${s.href}`,
              label: s.label,
              description: s.hint,
              href: s.href,
              checked: here(s.href),
              aiId: `workspace.nav.go.${s.space}`,
            }),
          ),
        ]
      : []),
  ];

  const compact = variant !== "pill" && variant !== "admin";

  return (
    <Menu
      items={items}
      label={LABEL}
      triggerLabel={LABEL}
      triggerClassName={`${CLASS[variant]}${pathname.startsWith("/workspace") ? " is-here" : ""}`}
      caret={false}
      text={
        <>
          <LayoutDashboard aria-hidden="true" />
          {compact ? null : <span className="wsnav__t">{LABEL}</span>}
        </>
      }
      align="end"
      minWidth={288}
      maxWidth={360}
      aiId="workspace.nav"
    />
  );
}
