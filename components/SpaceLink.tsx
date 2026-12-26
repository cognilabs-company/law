"use client";

import { useSyncExternalStore, type ComponentProps } from "react";
import { useLocale } from "next-intl";
import { createNavigation } from "next-intl/navigation";
import { routing } from "@/i18n/routing";
import { toElsewhere } from "@/lib/spaces";

const nav = createNavigation(routing);
const never = () => () => {};

// The Link of a site whose departments have hosts of their own: one that
// leads to another host carries the full address. Which host this is, only
// the browser knows.
export default function SpaceLink({ href, ...props }: ComponentProps<typeof nav.Link>) {
  const current = useLocale();
  const away = useSyncExternalStore(never, () => toElsewhere(href, props.locale || current), () => "");
  return <nav.Link {...props} href={away || href} />;
}
