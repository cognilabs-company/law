"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from "react";
import dynamic from "next/dynamic";
import { useLocale, useTranslations } from "next-intl";
import { usePathname, useRouter } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { setThemePref, useThemePref, type ThemePref } from "@/lib/theme";
import { initials } from "@/lib/lawyers";
import { fmtDate, localDay } from "@/lib/date";
import type { Role } from "@/lib/auth";
import { asDict, asStr } from "@/lib/http";
import {
  IconArrowRight,
  IconBell,
  IconBriefcase,
  IconClipboardList,
  IconStar,
  IconChevronLeft,
  IconClose,
  IconExpand,
  IconExternal,
  IconPip,
  IconPlus,
  IconFolder,
  IconGrid,
  IconInfo,
  IconLanguage,
  IconList,
  IconLock,
  IconLogo,
  IconLogout,
  IconMoon,
  IconPower,
  IconRefresh,
  IconSearch,
  IconShield,
  IconSparkle,
  IconSun,
  IconTag,
} from "@/components/icons";
import MarketWatcher from "@/components/marketplace/MarketWatcher";
import SosOfferWatcher from "@/components/sos/SosOfferWatcher";
import ThAgentCallWatcher from "@/components/thAgent/CallWatcher";
import ContextMenu, { type MenuItem } from "./ContextMenu";
import DeskWindow, { MIN_H, MIN_W, boxOf, type Area, type Box, type Snap, type Win } from "./DeskWindow";
import Wallpaper, { wallpapersOf, type WallpaperId } from "./Wallpaper";
import { AppTile, FolderTile } from "./AppIcon";
import { FOLDERS, RELATED, folderOf, navOfReg, regOf, type DeskApp, type FolderId } from "./apps";
import { useDeskBackend } from "./useDeskBackend";
import Palette, { type PaletteApp } from "./Palette";
import ActivityPanel from "./ActivityPanel";
import DeskWidgets from "./DeskWidgets";
import CopilotApp from "./apps/CopilotApp";
import WorkApp, { SHORTCUT_DRAG, workShortcut } from "./apps/WorkApp";
import type { CopilotEntity } from "@/lib/services/aiCopilot";
import { safeRoute, type DeskLink, type SearchHit, type Shortcut, type ShortcutInput, type WindowInput } from "@/lib/services/lawyerDesktop";
import { DESK_FRAME, setDeskMode, setDeskOs, type DeskOs } from "./deskMode";
import { nativeAppsFor, type NativeProps } from "./native";
import { KitMenu, KitOs } from "./kit/kit";
import type { FromDesk, ToDesk } from "@/lib/deskBridge";

const AiSystemAssistant = dynamic(() => import("../AiSystemAssistant"), { ssr: false });
const AgentHost = dynamic(() => import("@/components/agent/AgentHost"), { ssr: false });

type IconSize = "lg" | "md" | "sm";
// A word this long does not fit an icon's width at the usual text size.
const longWord = (s: string) => s.split(/\s+/).some((w) => w.length > 10);
// …and with three words or more, which took a third line at the smallest size.
const wideName = (s: string) => s.trim().split(/\s+/).length > 2 && s.length > 16;
type Sort = "default" | "name" | "type";
type Saved = { wallpaper: WallpaperId; icons: IconSize; sort: Sort; pinned: string[]; wins: Omit<Win, "id" | "z" | "tick">[] };
type Item = { kind: "app"; id: string; app: DeskApp } | { kind: "folder"; id: FolderId; apps: DeskApp[] } | { kind: "link"; id: string; sc: Shortcut; app: DeskApp };
type Menu = { at: { x: number; y: number; up?: boolean }; items: MenuItem[]; label: string };
type Note = { title: string; rows: [string, string][]; icon: ReactNode };

// Each computer style keeps its own desk: wallpaper, pins, open windows.
const storeOf = (os: DeskOs) => (os === "mac" ? "lexgo_desk_state_mac" : "lexgo_desk_state");
const DEFAULT_PINNED = ["dashboard", "cases", "calendar", "chat", "messages", "files"];
const FIRST = ["dashboard", "work", "copilot", "cases", "works", "tasks", "calendar", "clients", "chat", "messages", "ai", "assistant"];
// The desktop's own apps, drawn here rather than opened as a page.
const NATIVE = new Set(["snippets", "copilot", "work"]);
const PHONE = 760;
let seq = 0;
// The time, for how recent a click is (read in handlers, never in render).
const clockMs = () => Date.now();
const newId = () => `w${Date.now().toString(36)}${(seq++).toString(36)}`;
const without = <T,>(rec: Record<string, T>, key: string): Record<string, T> => Object.fromEntries(Object.entries(rec).filter(([k]) => k !== key));
// Where a call floats as picture-in-picture: where it was last left, kept
// on the desk, else the bottom-right corner; a video call a little larger.
// A native app in its window, with a `tell` that stays the same function
// for the window's life — apps announce a call from an effect that depends
// on it, and a new one on every desktop render would end and restart the
// call's announcement each time.
function NativeWindow({ app: App, id, pageRef, ...rest }: Omit<NativeProps, "tell"> & { app: ComponentType<NativeProps>; id: string; pageRef: RefObject<(id: string, d: ToDesk) => void> }) {
  const tell = useCallback((m: ToDesk) => pageRef.current(id, m), [id, pageRef]);
  return <App {...rest} tell={tell} />;
}

function pipBoxFor(area: Area, last: Box | null, video: boolean): Box {
  const w = last?.w ?? (video ? 360 : 320);
  const h = last?.h ?? (video ? 240 : 180);
  const x = last ? last.x : area.w - w - 16;
  const y = last ? last.y : area.h - h - 16;
  return { x: Math.max(0, Math.min(area.w - w, x)), y: Math.max(0, Math.min(area.h - h, y)), w, h };
}

// The cabinet as a computer desktop: the sections are apps and
// folders on a wallpaper, opened (double-click, Enter, or from the taskbar
// and the Start menu) as windows that hold the real pages — several at once,
// each movable, resizable, snapped to a half of the screen or filling it,
// minimised to the taskbar. Right-click everywhere: the desktop (icon size,
// sorting, wallpaper, show the desktop), an icon (open, the apps used with
// it, pin, properties), a window's title bar and a taskbar button.
export default function DesktopShell({ os, role, apps: navApps, name, isAdmin, onLogout }: { os: DeskOs; role: Role; apps: DeskApp[]; name: string; isAdmin: boolean; onLogout: () => void }) {
  const NATIVE_APPS = nativeAppsFor(role);
  const t = useTranslations("portal.desk");
  const locale = useLocale();
  const pathname = usePathname();
  const router = useRouter();
  const theme = useThemePref();
  const deskRef = useRef<HTMLDivElement>(null);
  const frames = useRef(new Map<string, HTMLIFrameElement>());
  const [area, setArea] = useState<Area>({ w: 1200, h: 700 });
  const [wins, setWins] = useState<Win[]>([]);
  const [active, setActive] = useState("");
  const [loaded, setLoaded] = useState<Record<string, boolean>>({});
  const mac = os === "mac";
  const STORE = storeOf(os);
  const walls = wallpapersOf(os);
  const [wallpaper, setWallpaper] = useState<WallpaperId>(walls[0]);
  // macOS: the Spotlight search box and the open menu bar menu.
  const [spot, setSpot] = useState(false);
  const [barMenu, setBarMenu] = useState("");
  // The Dock's magnification, written straight onto the icons once a frame
  // (no re-render): the pointer's x against the icons' resting centres,
  // measured when the pointer comes in, before anything has grown.
  const dockRef = useRef<HTMLElement>(null);
  const mag = useRef<{ c: number[]; x: number; frame: number } | null>(null);
  const [icons, setIcons] = useState<IconSize>("md");
  const [sort, setSort] = useState<Sort>("default");
  const [pinned, setPinned] = useState<string[]>(DEFAULT_PINNED);
  const [restored, setRestored] = useState(false);
  const [selected, setSelected] = useState("");
  const [menu, setMenu] = useState<Menu | null>(null);
  const [start, setStart] = useState(false);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [hint, setHint] = useState<Snap>("");
  const [note, setNote] = useState<Note | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [now, setNow] = useState(0);
  const phone = area.w < PHONE;
  // The Activity Center panel; focus mode while the backend is not there.
  const [actOpen, setActOpen] = useState(false);
  const [localFocus, setLocalFocus] = useState(false);
  // The windows with a call on, and whether it carries video.
  const [calls, setCalls] = useState<Record<string, boolean>>({});
  // Where the last picture-in-picture stood, for the next one.
  const pipLast = useRef<Box | null>(null);

  // The backend's desktop feed (bootstrap, widgets, activity, presence…).
  const backend = useDeskBackend(role, () => {
    const w = wins.find((x) => x.id === active && !x.min);
    return { appId: w && w.kind === "app" ? regOf(w.key) : "", busy: Object.keys(calls).length > 0 || w?.key === "meetings" };
  });
  const registry = useMemo(() => new Set(backend.boot?.apps.map((a) => a.id) ?? []), [backend.boot]);
  const shortcuts = backend.shortcuts;
  const ready = backend.status === "ready";
  // The snippets app lives in the desktop itself, when the backend has it.
  const snippetsOn = ready && (!registry.size || registry.has("snippets"));
  // The copilot when the backend names a mode for this role; the work feed
  // when the role has a work app (marketplace work, or a client's works).
  const aiMode = backend.boot?.ai.mode === "client_copilot" || backend.boot?.ai.mode === "lawyer_copilot" ? backend.boot.ai.mode : "";
  const workOn = ready && (!registry.size || registry.has("marketplace-work") || registry.has("my-works"));
  const apps = useMemo<DeskApp[]>(
    () => [
      ...navApps,
      ...(aiMode ? [{ key: "copilot", href: "", label: t("copilot.title"), Icon: IconSparkle, locked: false }] : []),
      ...(workOn ? [{ key: "work", href: "", label: t("work.title"), Icon: IconBriefcase, locked: false }] : []),
      ...(snippetsOn ? [{ key: "snippets", href: "", label: t("snippets.title"), Icon: IconClipboardList, locked: false }] : []),
    ],
    [navApps, aiMode, workOn, snippetsOn, t],
  );
  // What the copilot is focused on (a piece of work), set from the Work app.
  const [copilotFocus, setCopilotFocus] = useState<CopilotEntity | null>(null);
  const focusMode = backend.prefs ? backend.prefs.focusMode : localFocus;

  const byKey = useMemo(() => new Map(apps.map((a) => [a.key, a])), [apps]);
  const folderApps = useCallback((id: FolderId) => (FOLDERS.find((f) => f.id === id)?.keys ?? []).map((k) => byKey.get(k)).filter((a): a is DeskApp => !!a), [byKey]);
  const folderName = (id: string) => t(`folder.${id}`);
  // The app a path inside a window belongs to: the longest href it starts with.
  // The desktop's own apps have no page, so they never own one.
  // A query on the path (?q=, ?join=) never changes its owner.
  const appAt = useCallback(
    (raw: string) => {
      const path = raw.split(/[?#]/)[0];
      return path ? [...apps].filter((a) => a.href).sort((a, b) => b.href.length - a.href.length).find((a) => path === a.href || path.startsWith(`${a.href}/`)) : undefined;
    },
    [apps],
  );

  // ── the clock, the desk's size ────────────────────────────────────────────
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const h = setInterval(tick, 15_000);
    return () => {
      clearTimeout(first);
      clearInterval(h);
    };
  }, []);
  useEffect(() => {
    const el = deskRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setArea({ w: Math.round(e.contentRect.width), h: Math.round(e.contentRect.height) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // ── what this browser remembers ───────────────────────────────────────────
  const localEmpty = useRef(false);
  useEffect(() => {
    const h = setTimeout(() => {
      let saved: Partial<Saved> = {};
      try {
        saved = JSON.parse(localStorage.getItem(STORE) || "{}") as Partial<Saved>;
      } catch {
        /* nothing kept, or storage blocked */
      }
      if (saved.wallpaper && walls.includes(saved.wallpaper)) setWallpaper(saved.wallpaper);
      if (saved.icons === "lg" || saved.icons === "md" || saved.icons === "sm") setIcons(saved.icons);
      if (saved.sort === "name" || saved.sort === "type" || saved.sort === "default") setSort(saved.sort);
      if (Array.isArray(saved.pinned)) setPinned(saved.pinned.filter((k) => typeof k === "string"));
      const keep = (Array.isArray(saved.wins) ? saved.wins : []).filter((w) => w && (w.kind === "folder" ? FOLDERS.some((f) => f.id === w.key) : byKey.has(w.key)));
      let opened = keep.map((w, i) => ({ ...w, id: newId(), z: i + 1, tick: 0, href: w.kind === "app" ? w.path || w.href : w.href }) as Win);
      // A page asked for by its address opens in its own window.
      const here = appAt(pathname);
      if (here && here.key !== "dashboard" && !opened.some((w) => w.key === here.key)) {
        opened = [...opened, { id: newId(), kind: "app", key: here.key, href: pathname, path: pathname, x: 80, y: 30, w: 1000, h: 680, z: opened.length + 1, min: false, snap: "max", tick: 0 }];
      }
      localEmpty.current = !keep.length;
      setWins(opened);
      const top = opened.filter((w) => !w.min).at(-1);
      if (top) setActive(top.id);
      setRestored(true);
    }, 0);
    return () => clearTimeout(h);
    // Read once, when the desktop first opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!restored) return;
    const data: Saved = { wallpaper, icons, sort, pinned, wins: wins.filter((w) => !w.closing).map(({ kind, key, href, path, x, y, w, h, min, snap }) => ({ kind, key, href, path, x, y, w, h, min, snap })) };
    try {
      localStorage.setItem(STORE, JSON.stringify(data));
    } catch {
      /* storage blocked: the desk lasts for this visit */
    }
  }, [restored, STORE, wallpaper, icons, sort, pinned, wins]);

  // Ctrl/Cmd+K: the command palette (Spotlight on the Mac-style desk).
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setStart(false);
        setSpot(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // A page inside a window tells where it has gone (so the title follows),
  // that a call has started or ended in it, or that it wants the copilot
  // on something it shows (a secure chat).
  const onPage = useRef<(id: string, d: ToDesk) => void>(() => undefined);
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return;
      const d = e.data as ToDesk | null;
      if (!d || typeof d.type !== "string" || !d.type.startsWith("lexgo-desk:")) return;
      for (const [id, frame] of frames.current) if (frame.contentWindow === e.source) onPage.current(id, d);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  // ── windows ───────────────────────────────────────────────────────────────
  const topZ = () => wins.reduce((m, w) => Math.max(m, w.z), 0) + 1;
  const focus = (id: string) => {
    setActive(id);
    setWins((ws) => {
      const z = ws.reduce((m, w) => Math.max(m, w.z), 0) + 1;
      return ws.map((w) => (w.id === id ? { ...w, z: w.z === z - 1 ? w.z : z, min: false } : w));
    });
  };
  // Where a window comes from and goes to. Opening, the thing that was
  // just clicked (a desktop icon, a Dock or taskbar button, a Launchpad or
  // search entry); later, its button on the Dock or taskbar, else its desktop
  // icon, else wherever it was opened from. Kept as desk coordinates.
  const lastPress = useRef<{ rect: { x: number; y: number; w: number; h: number }; at: number } | null>(null);
  const rectOf = (el: Element | null) => {
    const desk = deskRef.current?.getBoundingClientRect();
    if (!desk || !el) return null;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    // An icon's tile, not the whole button with its label.
    const tile = el.querySelector(".wd-tile, .wd-folder, .wd-dock__finder, .wd-dock__launch")?.getBoundingClientRect();
    const b = tile && tile.width ? tile : r;
    return { x: b.left - desk.left, y: b.top - desk.top, w: b.width, h: b.height };
  };
  const anchorOf = (w: Win, opening: boolean) => {
    const pressed = lastPress.current;
    if (opening && pressed && clockMs() - pressed.at < 2000) return pressed.rect;
    return rectOf(document.querySelector(`[data-slot="${w.kind}-${w.key}"]`)) ?? rectOf(document.querySelector(`[data-item="${w.key}"]`)) ?? w.src ?? null;
  };
  // The transform that puts the window, standing where it stands, onto that
  // place: the offset between the two centres and the ratio of their sizes.
  const toAnchor = (w: Win, opening = false): Partial<Win> => {
    const a = anchorOf(w, opening);
    if (!a) return {};
    const b = phone ? { x: 0, y: 0, w: area.w, h: area.h } : boxOf(w, area);
    return {
      ox: Math.round(a.x + a.w / 2 - (b.x + b.w / 2)),
      oy: Math.round(a.y + a.h / 2 - (b.y + b.h / 2)),
      sx: Math.max(0.02, a.w / b.w),
      sy: Math.max(0.02, a.h / b.h),
      ...(opening ? { src: a } : {}),
    };
  };
  const patch = (id: string, p: Partial<Win>) => {
    const w = wins.find((x) => x.id === id);
    // A call is never hidden: minimising it floats it instead (§21).
    const toPip = !!p.min && id in calls && !phone;
    if (toPip) p = { ...p, min: false, pip: w?.pip ?? pipBoxFor(area, pipLast.current, calls[id]) };
    if (p.pip) pipLast.current = p.pip;
    // Minimised: it shrinks into its button, from wherever it stands now.
    const into = p.min && w ? toAnchor({ ...w, ...p }) : {};
    setWins((ws) => ws.map((x) => (x.id === id ? { ...x, ...p, ...into } : x)));
    if (p.min || toPip) setActive((a) => (a === id ? "" : a));
  };
  // Closed: it shrinks back into its button (or where it came from) and is
  // gone once the animation is over.
  const close = (id: string) => {
    const w = wins.find((x) => x.id === id);
    const into = w && mac ? toAnchor(w) : {};
    setWins((ws) => ws.map((x) => (x.id === id ? { ...x, ...into, closing: true } : x)));
    setActive((a) => (a === id ? "" : a));
    setCalls((c) => (id in c ? without(c, id) : c));
    setTimeout(
      () => {
        frames.current.delete(id);
        setWins((ws) => ws.filter((x) => x.id !== id));
      },
      mac ? 380 : 240,
    );
  };
  const place = (n: number) => {
    const w = Math.max(MIN_W, Math.min(1120, area.w - 120));
    const h = Math.max(MIN_H, Math.min(760, area.h - 60));
    const off = (n % 6) * 28;
    // Beside the desktop's icons when there is room for both.
    const left = area.w - w > 420 ? 220 : Math.round((area.w - w) / 2);
    return { x: Math.max(0, Math.min(area.w - w, left + off)), y: 16 + off, w, h };
  };
  const locked = (app: DeskApp) =>
    setNote({ title: app.label, icon: <AppTile app={app} size="sm" />, rows: [[t("props.status"), t("props.locked")]] });
  // An app, at its own page or at a route inside it (a deep link).
  const openApp = (key: string, fresh = false, route = "") => {
    const app = byKey.get(key);
    if (!app) return;
    if (app.locked) return locked(app);
    const have = wins.find((w) => w.kind === "app" && w.key === key);
    if (have && !fresh) {
      if (route && route !== have.path) patch(have.id, { href: route, path: route, tick: have.tick + 1 });
      return focus(have.id);
    }
    const id = newId();
    const at = route || app.href;
    const nw: Win = { id, kind: "app", key, href: at, path: at, ...place(wins.length), z: topZ(), min: false, snap: phone ? "max" : "", tick: 0 };
    setWins((ws) => [...ws, { ...nw, ...toAnchor(nw, true) }]);
    setActive(id);
    setStart(false);
  };
  const openFolder = (id: FolderId, inWin?: string) => {
    if (inWin) return patch(inWin, { key: id });
    const have = wins.find((w) => w.kind === "folder" && w.key === id);
    if (have) return focus(have.id);
    const wid = newId();
    const p = place(wins.length);
    const nw: Win = { id: wid, kind: "folder", key: id, href: "", path: "", ...p, w: Math.min(p.w, 860), h: Math.min(p.h, 540), z: topZ(), min: false, snap: phone ? "max" : "", tick: 0 };
    setWins((ws) => [...ws, { ...nw, ...toAnchor(nw, true) }]);
    setActive(wid);
    setStart(false);
  };
  const openItem = (it: Item) => (it.kind === "app" ? openApp(it.app.key) : it.kind === "link" ? openLink({ appId: it.sc.appId, route: it.sc.route }) : openFolder(it.id));
  const showDesktop = () => {
    const into = Object.fromEntries(wins.map((w) => [w.id, toAnchor(w)]));
    setWins((ws) => ws.map((w) => ({ ...w, min: true, ...into[w.id] })));
    setActive("");
  };
  const reload = (w: Win) => patch(w.id, { href: w.path || w.href, tick: w.tick + 1 });
  // A deep link from the backend (§10, §23): a route of this cabinet opens
  // in the app it belongs to; otherwise the app the link names; with
  // neither, the Activity Center. Nothing outside the site is ever opened.
  const openLink = (link: DeskLink) => {
    if (link.appId === "snippets") return openApp("snippets");
    if ((link.appId === "lexgo-ai" || link.appId === "copilot") && byKey.has("copilot")) return openApp("copilot");
    const route = safeRoute(link.route);
    // The query a cabinet link carries (?q=, ?service=, ?join=, ?buy=) goes
    // with it to the window; which app owns it is read from the path alone.
    const full = route ? route + (/^[^?#]*(\?[^#]*)/.exec(String(link.route))?.[1] ?? "") : "";
    // A chat room's own page is the Messages app's.
    if (route && /^\/portal\/chat\/[^/?#]+/.test(route) && NATIVE_APPS.messages && byKey.has("messages")) return openApp("messages", false, full);
    const owner = route ? appAt(route) : undefined;
    if (owner && !NATIVE.has(owner.key)) return openApp(owner.key, false, full);
    const key = navOfReg(link.appId, (k) => byKey.has(k));
    if (key && link.appId !== "activity-center") return openApp(key);
    setActOpen(true);
  };
  const openHit = (h: SearchHit) => {
    openLink(h.link);
    if (h.link.route && h.entityId) backend.opened({ entity_type: h.entityType || h.type, entity_id: h.entityId, app_id: h.link.appId, title: h.title, subtitle: h.subtitle, route: h.link.route });
  };
  const hitMenu = (e: MouseEvent, h: SearchHit) =>
    openMenu(e, h.title, [
      { id: "open", label: t("menu.open"), icon: <IconArrowRight />, onSelect: () => openHit(h) },
      ...(h.entityId && h.link.route ? ([{ id: "pin", label: t("palette.pin"), icon: <IconStar />, onSelect: () => backend.pin({ entity_type: h.entityType || h.type, entity_id: h.entityId, app_id: h.link.appId, title: h.title, subtitle: h.subtitle, route: h.link.route }) }] as MenuItem[]) : []),
      ...(ready && h.link.route ? ([{ id: "desk", label: t("shortcut.add"), icon: <IconPlus />, onSelect: () => addShortcut({ shortcut_key: `${h.type || "item"}-${h.entityId || h.id}`, app_id: h.link.appId, label: h.title, entity_type: h.entityType || h.type, entity_id: h.entityId, route: h.link.route }) }] as MenuItem[]) : []),
    ]);
  // ── what the pages in the windows say ───────────────────────────────────
  const fromPage = (id: string, d: ToDesk) => {
    if (d.type === "lexgo-desk:path") {
      if (typeof d.path === "string") setWins((ws) => ws.map((w) => (w.id === id ? { ...w, path: d.path } : w)));
      return;
    }
    if (d.type === "lexgo-desk:call") {
      if (d.on) {
        // A call has started here: its window comes to the front (§21).
        const w = wins.find((x) => x.id === id);
        if (!(id in calls) && w && !w.pip && (w.min || active !== id)) focus(id);
        setCalls((c) => (c[id] === !!d.video ? c : { ...c, [id]: !!d.video }));
        return;
      }
      if (!(id in calls)) return;
      // Over: the window takes its own place back, presence and the feeds
      // catch up.
      setCalls((c) => without(c, id));
      setWins((ws) => ws.map((w) => (w.id === id && w.pip ? { ...w, pip: undefined } : w)));
      backend.refreshFeeds();
      return;
    }
    if (d.type === "lexgo-desk:copilot" && aiMode && d.entity && typeof d.entity.id === "string" && d.entity.id) {
      setCopilotFocus({ type: String(d.entity.type || "secure_chat"), id: d.entity.id, title: typeof d.entity.title === "string" ? d.entity.title : "" });
      openApp("copilot");
    }
  };
  useEffect(() => {
    onPage.current = fromPage;
  });
  // A call whose window is not in front floats as picture-in-picture, so
  // its controls stay at hand while another app is used (§21).
  useEffect(() => {
    if (phone) return;
    const ids = wins.filter((w) => w.id in calls && w.id !== active && !w.pip && !w.closing).map((w) => w.id);
    if (!ids.length) return;
    const h = setTimeout(() => {
      setWins((ws) =>
        ws.map((w) => {
          if (!ids.includes(w.id)) return w;
          const pip = pipBoxFor(area, pipLast.current, calls[w.id]);
          pipLast.current = pip;
          return { ...w, min: false, pip };
        }),
      );
    }, 0);
    return () => clearTimeout(h);
  }, [wins, calls, active, phone, area]);
  // Presence follows at once when a call starts or ends (in_call, online).
  const inCall = Object.keys(calls).length > 0;
  const wasInCall = useRef(false);
  const { pulse } = backend;
  useEffect(() => {
    if (wasInCall.current === inCall) return;
    wasInCall.current = inCall;
    pulse();
  }, [inCall, pulse]);
  // …and the page in it is told, so it shows only the call.
  const pipSent = useRef(new Map<string, boolean>());
  useEffect(() => {
    for (const w of wins) {
      const on = !!w.pip;
      if ((pipSent.current.get(`${w.id}-${w.tick}`) ?? false) === on) continue;
      pipSent.current.set(`${w.id}-${w.tick}`, on);
      const msg: FromDesk = { type: "lexgo-desk:pip", on };
      frames.current.get(w.id)?.contentWindow?.postMessage(msg, window.location.origin);
    }
  }, [wins]);
  const unpip = (id: string) => {
    patch(id, { pip: undefined });
    focus(id);
  };
  const setFocus = (on: boolean) => (ready ? void backend.updatePrefs({ focus_mode: on }, t("layoutUpdated")) : setLocalFocus(on));
  const signOut = () => {
    backend.signOut();
    onLogout();
  };
  // Badges from the backend's counts (§4): unread chats and notifications,
  // active orders, pending document requests. Focus mode keeps only the
  // work ones.
  const counts = backend.boot?.counts;
  const unreadMsg = Number(backend.widgets.find((w) => w.id === "unread_messages")?.value);
  const badgeOf = (key: string): number => {
    if (!counts) return 0;
    if (key === "chat" || key === "messages") return focusMode ? 0 : Number.isFinite(unreadMsg) ? unreadMsg : counts.unreadMessages;
    if (key === "notifications") return focusMode ? 0 : counts.unreadNotifications;
    if (key === "marketplaceOrders") return counts.activeOrders;
    if (key === "documentRequests") return counts.pendingRequests;
    return 0;
  };
  const folderBadge = (id: FolderId) => folderApps(id).reduce((n, a) => n + badgeOf(a.key), 0);
  const badge = (n: number) => (n > 0 ? <i className="wd-badge">{n > 99 ? "99+" : n}</i> : null);
  const bellCount = focusMode ? backend.activity.filter((a) => a.priority === "high").length : backend.activity.filter((a) => a.unread).length || (counts?.unreadNotifications ?? 0);
  const newTab = (path: string) => window.open(`/${locale}${path}`, "_blank", "noopener");
  const togglePin = (key: string) => setPinned((p) => (p.includes(key) ? p.filter((k) => k !== key) : [...p, key]));

  // ── kept on the backend (§6, §7, §25) ─────────────────────────────────────
  // Once the account's preferences arrive: its theme, and this computer
  // style's own desk (wallpaper, icons, sorting, pins) from settings, so the
  // desk looks the same on another device. Changes go back, debounced.
  const deskKey = `desk_${os}`;
  const applied = useRef(false);
  const prefs = backend.prefs;
  useEffect(() => {
    if (!prefs || !restored || applied.current) return;
    applied.current = true;
    const h = setTimeout(() => {
      if (prefs.theme === "light" || prefs.theme === "dark" || prefs.theme === "system") setThemePref(prefs.theme);
      const d = asDict(prefs.settings[deskKey]);
      if (typeof d.wallpaper === "string" && walls.includes(d.wallpaper as WallpaperId)) setWallpaper(d.wallpaper as WallpaperId);
      if (d.icons === "lg" || d.icons === "md" || d.icons === "sm") setIcons(d.icons);
      if (d.sort === "name" || d.sort === "type" || d.sort === "default") setSort(d.sort);
      if (Array.isArray(d.pinned)) setPinned(d.pinned.filter((k): k is string => typeof k === "string"));
    }, 0);
    return () => clearTimeout(h);
  }, [prefs, restored, deskKey, walls]);
  const { updatePrefs, syncWindows } = backend;
  // The last desk sent, so an answer that comes back in another key order is
  // not taken for a change and sent again.
  const pushed = useRef("");
  useEffect(() => {
    if (!prefs || !applied.current) return;
    const mine = { wallpaper, icons, sort, pinned };
    const json = JSON.stringify(mine);
    const kept = asDict(prefs.settings[deskKey]);
    if (json === pushed.current || json === JSON.stringify({ wallpaper: kept.wallpaper, icons: kept.icons, sort: kept.sort, pinned: kept.pinned })) return;
    const h = setTimeout(() => {
      pushed.current = json;
      void updatePrefs({ settings: { ...prefs.settings, [deskKey]: mine } }, t("layoutUpdated"));
    }, 900);
    return () => clearTimeout(h);
  }, [prefs, deskKey, wallpaper, icons, sort, pinned, updatePrefs, t]);

  // Windows of apps the backend knows, saved for this device: a move or a
  // resize after a pause, a state change (minimise, maximise, close) at once.
  const sent = useRef(new Map<string, Omit<WindowInput, "revision">>());
  useEffect(() => {
    if (!ready || !restored) return;
    const first = new Map<string, string>();
    const recs: Omit<WindowInput, "revision">[] = [];
    for (const w of [...wins].filter((x) => !x.closing && x.kind === "app").sort((a, b) => a.z - b.z)) {
      const reg = regOf(w.key);
      if (!reg || (registry.size && !registry.has(reg))) continue;
      const key = first.has(reg) ? `${reg}-${w.id}` : reg;
      if (!first.has(reg)) first.set(reg, w.id);
      const b = boxOf(w, area);
      recs.push({
        window_key: key,
        app_id: reg,
        state: w.min ? "minimized" : w.snap === "max" && !w.pip ? "maximized" : "normal",
        x: Math.round(b.x),
        y: Math.round(b.y),
        width: Math.round(b.w),
        height: Math.round(b.h),
        z_index: w.z,
        monitor_key: "primary",
        route: safeRoute(w.path || w.href),
        context: { mode: w.pip ? "pip" : w.snap === "l" ? "split-left" : w.snap === "r" ? "split-right" : "floating" },
      });
    }
    const next = new Map(recs.map((r) => [r.window_key, r]));
    const gone = [...sent.current.values()].filter((r) => !next.has(r.window_key)).map((r) => ({ ...r, state: "closed" as const }));
    const changed = recs.filter((r) => JSON.stringify(sent.current.get(r.window_key)) !== JSON.stringify(r));
    if (!changed.length && !gone.length) return;
    const urgent = gone.length > 0 || changed.some((r) => sent.current.get(r.window_key)?.state !== r.state);
    const h = setTimeout(
      () => {
        sent.current = next;
        void syncWindows([...changed, ...gone]);
      },
      urgent ? 0 : 600,
    );
    return () => clearTimeout(h);
  }, [wins, area, ready, restored, registry, syncWindows]);

  // A first visit on this browser: the windows the backend kept for this
  // device come back — closed ones never, unknown apps never, each clamped
  // to this screen, in their order, the top one in front.
  const fromServer = backend.boot?.windows;
  useEffect(() => {
    if (!fromServer || !restored || !localEmpty.current) return;
    localEmpty.current = false;
    const list = fromServer
      .filter((s) => s.state !== "closed" && (!registry.size || registry.has(s.appId)))
      .sort((a, b) => a.z - b.z)
      .flatMap((s, i): Win[] => {
        const owner = s.route ? appAt(s.route) : undefined;
        const key = owner?.key ?? navOfReg(s.appId, (k) => byKey.has(k));
        const app = byKey.get(key);
        if (!app || app.locked) return [];
        const route = owner ? s.route : app.href;
        const w = Math.max(MIN_W, Math.min(s.w || 960, area.w));
        const h = Math.max(MIN_H, Math.min(s.h || 640, area.h));
        const mode = asStr(s.context.mode);
        return [{ id: newId(), kind: "app", key, href: route, path: route, x: Math.max(0, Math.min(s.x, area.w - w)), y: Math.max(0, Math.min(s.y, area.h - h)), w, h, z: i + 1, min: s.state === "minimized", snap: s.state === "maximized" || s.state === "fullscreen" ? "max" : mode === "split-left" ? "l" : mode === "split-right" ? "r" : "", tick: 0 }];
      });
    if (!list.length) return;
    const h = setTimeout(() => {
      setWins((ws) => (ws.length ? ws : list));
      const top = list.filter((w) => !w.min).at(-1);
      if (top) setActive(top.id);
    }, 0);
    return () => clearTimeout(h);
  }, [fromServer, restored, registry, appAt, byKey, area]);

  // "Layout updated on another device" goes away by itself.
  const { notice, clearNotice } = backend;
  useEffect(() => {
    if (!notice) return;
    const h = setTimeout(clearNotice, 5000);
    return () => clearTimeout(h);
  }, [notice, clearNotice]);

  // ── the desktop's items ───────────────────────────────────────────────────
  const items = useMemo<Item[]>(() => {
    const loose = apps.filter((a) => !folderOf(a.key)).sort((a, b) => (FIRST.indexOf(a.key) + 99) % 99 - (FIRST.indexOf(b.key) + 99) % 99);
    // Saved shortcuts (§8) after the apps: a piece of work, or a page deeper
    // than an app's own; the role's defaults are the app icons themselves.
    const links = shortcuts
      .filter((sc) => sc.id && (sc.entityId || appAt(sc.route)?.href !== sc.route))
      .sort((a, b) => a.order - b.order)
      .map((sc): Item => {
        const owner = appAt(sc.route) ?? byKey.get(navOfReg(sc.appId, (k) => byKey.has(k)));
        return { kind: "link", id: `sc-${sc.key}`, sc, app: { ...(owner ?? { key: sc.appId, href: sc.route, Icon: IconBriefcase }), label: sc.label, locked: false } };
      });
    const list: Item[] = [...loose.map((app) => ({ kind: "app" as const, id: app.key, app })), ...links, ...FOLDERS.map((f) => ({ kind: "folder" as const, id: f.id, apps: folderApps(f.id) })).filter((f) => f.apps.length)];
    const label = (it: Item) => (it.kind === "folder" ? t(`folder.${it.id}`) : it.app.label);
    if (sort === "name") return [...list].sort((a, b) => label(a).localeCompare(label(b)));
    if (sort === "type") return [...list].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "folder" ? -1 : 1));
    return list;
  }, [apps, folderApps, sort, t, shortcuts, appAt, byKey]);

  // ── menus ─────────────────────────────────────────────────────────────────
  const openMenu = (e: MouseEvent | { clientX: number; clientY: number; up?: boolean }, label: string, list: MenuItem[]) => {
    if ("preventDefault" in e) {
      e.preventDefault();
      e.stopPropagation();
    }
    setStart(false);
    setMenu({ at: { x: e.clientX, y: e.clientY, up: "up" in e && e.up }, items: list, label });
  };
  const relatedItems = (key: string): MenuItem[] => {
    const rel = (RELATED[key] ?? []).map((k) => byKey.get(k)).filter((a): a is DeskApp => !!a);
    if (!rel.length) return [];
    return [
      { sep: true, id: "s-rel" },
      { heading: t("menu.related"), id: "h-rel" },
      ...rel.map((a) => ({ id: `rel-${a.key}`, label: a.label, icon: <AppTile app={a} size="sm" />, disabled: a.locked, onSelect: () => openApp(a.key) })),
    ];
  };
  const appProps = (app: DeskApp) =>
    setNote({
      title: app.label,
      icon: <AppTile app={app} size="sm" />,
      rows: [
        [t("props.type"), t("props.app")],
        [t("props.where"), folderOf(app.key) ? `${t("desktop")} › ${folderName(folderOf(app.key)!)}` : t("desktop")],
        [t("props.address"), `tezkorhimoya.uz/${locale}${app.href}`],
        [t("props.related"), (RELATED[app.key] ?? []).map((k) => byKey.get(k)?.label).filter(Boolean).join(", ") || "—"],
        [t("props.status"), app.locked ? t("props.locked") : t("props.ready")],
      ],
    });
  const appMenu = (app: DeskApp): MenuItem[] => [
    { id: "open", label: t("menu.open"), icon: <IconArrowRight />, hint: "Enter", disabled: app.locked, onSelect: () => openApp(app.key) },
    { id: "new", label: t("menu.newWindow"), icon: <IconGrid />, disabled: app.locked, onSelect: () => openApp(app.key, true) },
    { id: "tab", label: t("menu.newTab"), icon: <IconExternal />, disabled: app.locked, onSelect: () => newTab(app.href) },
    ...relatedItems(app.key),
    { sep: true, id: "s-pin" },
    { id: "pin", label: pinned.includes(app.key) ? t("menu.unpin") : t("menu.pin"), icon: <IconTag />, onSelect: () => togglePin(app.key) },
    { id: "props", label: t("menu.properties"), icon: <IconInfo />, onSelect: () => appProps(app) },
  ];
  const folderMenu = (id: FolderId): MenuItem[] => [
    { id: "open", label: t("menu.open"), icon: <IconFolder />, hint: "Enter", onSelect: () => openFolder(id) },
    { sep: true, id: "s1" },
    { heading: t("menu.inside"), id: "h1" },
    ...folderApps(id).map((a) => ({ id: `in-${a.key}`, label: a.label, icon: <AppTile app={a} size="sm" />, disabled: a.locked, onSelect: () => openApp(a.key) })),
    { sep: true, id: "s2" },
    {
      id: "props",
      label: t("menu.properties"),
      icon: <IconInfo />,
      onSelect: () =>
        setNote({
          title: folderName(id),
          icon: <FolderTile apps={folderApps(id)} size="sm" />,
          rows: [
            [t("props.type"), t("props.folder")],
            [t("props.where"), t("desktop")],
            [t("props.contains"), t("props.items", { n: folderApps(id).length })],
          ],
        }),
    },
  ];
  const linkMenu = (sc: Shortcut): MenuItem[] => {
    const owner = appAt(sc.route);
    return [
      { id: "open", label: t("menu.open"), icon: <IconArrowRight />, hint: "Enter", onSelect: () => openLink({ appId: sc.appId, route: sc.route }) },
      ...(owner && !NATIVE.has(owner.key) ? ([{ id: "new", label: t("menu.newWindow"), icon: <IconGrid />, onSelect: () => openApp(owner.key, true, sc.route) }] as MenuItem[]) : []),
      ...(sc.entityId ? ([{ id: "pin", label: t("palette.pin"), icon: <IconStar />, onSelect: () => backend.pin({ entity_type: sc.entityType, entity_id: sc.entityId, app_id: sc.appId, title: sc.label, route: sc.route }) }] as MenuItem[]) : []),
      { sep: true, id: "s-rm" },
      { id: "rm", label: t("shortcut.remove"), icon: <IconClose />, danger: true, onSelect: () => void backend.dropShortcut(sc.id).then((ok) => !ok && backend.say(t("shortcut.failed"))) },
    ];
  };
  const itemMenu = (it: Item) => (it.kind === "app" ? appMenu(it.app) : it.kind === "link" ? linkMenu(it.sc) : folderMenu(it.id));
  // A shortcut on the desk, from a piece of work or a search result; put
  // where it was dropped, else after the others.
  const addShortcut = (sc: Omit<ShortcutInput, "x" | "y" | "sort_order">, at?: { x: number; y: number }) => {
    if (!safeRoute(sc.route)) return;
    const order = shortcuts.reduce((m, x) => Math.max(m, x.order), 0) + 1;
    void backend.addShortcut({ ...sc, x: Math.round(at?.x ?? 0), y: Math.round(at?.y ?? 0), sort_order: order }).then((ok) => backend.say(ok ? t("shortcut.added", { name: sc.label }) : t("shortcut.failed")));
  };
  const deskMenu = (): MenuItem[] => [
    { heading: t("menu.view"), id: "h-view" },
    ...(["lg", "md", "sm"] as IconSize[]).map((s) => ({ id: `i-${s}`, label: t(`menu.icons.${s}`), checked: icons === s, onSelect: () => setIcons(s) })),
    { sep: true, id: "s1" },
    { heading: t("menu.sortBy"), id: "h-sort" },
    ...(["default", "name", "type"] as Sort[]).map((s) => ({ id: `o-${s}`, label: t(`menu.sort.${s}`), checked: sort === s, onSelect: () => setSort(s) })),
    { sep: true, id: "s2" },
    { heading: t("menu.wallpaper"), id: "h-wall" },
    ...walls.map((w) => ({ id: `w-${w}`, label: t(`wallpaper.${w}`), checked: wallpaper === w, onSelect: () => setWallpaper(w) })),
    { sep: true, id: "s-os" },
    { heading: t("menu.os"), id: "h-os" },
    ...osItems(),
    { sep: true, id: "s3" },
    { id: "focus", label: t("menu.focus"), checked: focusMode, onSelect: () => setFocus(!focusMode) },
    ...(ready ? ([{ id: "refresh", label: t("menu.refresh"), icon: <IconRefresh />, onSelect: backend.refreshFeeds }] as MenuItem[]) : []),
    { id: "show", label: t("menu.showDesktop"), icon: <IconGrid />, disabled: !wins.some((w) => !w.min), onSelect: showDesktop },
    { id: "closeAll", label: t("menu.closeAll"), icon: <IconClose />, disabled: !wins.length, onSelect: () => setWins([]) },
    { sep: true, id: "s4" },
    { id: "classic", label: t("switchClassic"), icon: <IconList />, onSelect: () => setDeskMode("classic") },
  ];
  const winMenu = (w: Win): MenuItem[] => [
    { id: "max", label: w.snap === "max" ? t("win.restore") : t("win.maximize"), icon: <i className={w.snap === "max" ? "wd-glyph-restore" : "wd-glyph-max"} />, disabled: phone, onSelect: () => patch(w.id, { snap: w.snap === "max" ? "" : "max" }) },
    { id: "l", label: t("win.snapLeft"), icon: <IconChevronLeft />, disabled: phone, onSelect: () => patch(w.id, { snap: "l" }) },
    { id: "r", label: t("win.snapRight"), icon: <IconArrowRight />, disabled: phone, onSelect: () => patch(w.id, { snap: "r" }) },
    { id: "min", label: t("win.minimize"), icon: <i className="wd-glyph-min" />, onSelect: () => patch(w.id, { min: true }) },
    ...(w.kind === "app"
      ? ([
          { sep: true, id: "s1" },
          { id: "reload", label: t("win.reload"), icon: <IconRefresh />, onSelect: () => reload(w) },
          { id: "tab", label: t("menu.newTab"), icon: <IconExternal />, onSelect: () => newTab(w.path || w.href) },
        ] as MenuItem[])
      : []),
    { sep: true, id: "s2" },
    { id: "close", label: t("win.close"), icon: <IconClose />, danger: true, onSelect: () => close(w.id) },
  ];

  const osItems = (): MenuItem[] => (["win", "mac"] as DeskOs[]).map((o) => ({ id: `os-${o}`, label: t(`os.${o}.name`), checked: os === o, onSelect: () => setDeskOs(o) }));
  const langItems = (): MenuItem[] => routing.locales.map((l) => ({ id: `l-${l}`, label: t(`lang.${l}`), checked: l === locale, onSelect: () => l !== locale && router.replace(pathname, { locale: l }) }));
  const themeItems = (): MenuItem[] =>
    (["light", "dark", "system"] as ThemePref[]).map((p) => ({
      id: `t-${p}`,
      label: t(`theme.${p}`),
      checked: theme === p,
      onSelect: () => {
        setThemePref(p);
        if (ready) void backend.updatePrefs({ theme: p }, t("layoutUpdated"));
      },
    }));

  // ── taskbar ───────────────────────────────────────────────────────────────
  type Slot = { key: string; kind: "app" | "folder"; wins: Win[] };
  const slots: Slot[] = [
    ...pinned.filter((k) => byKey.has(k)).map((k) => ({ key: k, kind: "app" as const, wins: wins.filter((w) => w.kind === "app" && w.key === k) })),
    ...[...new Set(wins.filter((w) => !(w.kind === "app" && pinned.includes(w.key))).map((w) => `${w.kind}:${w.key}`))].map((s) => {
      const [kind, key] = s.split(":") as ["app" | "folder", string];
      return { key, kind, wins: wins.filter((w) => w.kind === kind && w.key === key) };
    }),
  ];
  const slotLabel = (s: Slot) => (s.kind === "folder" ? folderName(s.key) : (byKey.get(s.key)?.label ?? s.key));
  const pressSlot = (s: Slot) => {
    if (!s.wins.length) return s.kind === "app" ? openApp(s.key) : openFolder(s.key as FolderId);
    const top = [...s.wins].sort((a, b) => b.z - a.z)[0];
    if (top.id === active && !top.min) patch(top.id, { min: true });
    else focus(top.id);
  };
  const slotMenu = (s: Slot): MenuItem[] => {
    const app = s.kind === "app" ? byKey.get(s.key) : undefined;
    return [
      { heading: slotLabel(s), id: "h" },
      ...(app ? ([{ id: "new", label: t("menu.newWindow"), icon: <IconGrid />, disabled: app.locked, onSelect: () => openApp(app.key, true) }, ...relatedItems(app.key)] as MenuItem[]) : []),
      { sep: true, id: "s1" },
      ...(app ? ([{ id: "pin", label: pinned.includes(app.key) ? t("menu.unpin") : t("menu.pin"), icon: <IconTag />, onSelect: () => togglePin(app.key) }] as MenuItem[]) : []),
      ...(s.wins.length ? ([{ id: "close", label: s.wins.length > 1 ? t("menu.closeN", { n: s.wins.length }) : t("win.close"), icon: <IconClose />, danger: true, onSelect: () => s.wins.forEach((w) => close(w.id)) }] as MenuItem[]) : []),
    ];
  };

  // ── start menu ────────────────────────────────────────────────────────────
  const needle = query.trim().toLocaleLowerCase();
  const found = needle ? apps.filter((a) => a.label.toLocaleLowerCase().includes(needle)) : apps;
  const foundFolders = needle ? FOLDERS.filter((f) => folderName(f.id).toLocaleLowerCase().includes(needle)) : [];

  // ── keyboard on the desktop icons ─────────────────────────────────────────
  const onIconsKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = items.findIndex((i) => i.id === selected);
    const it = items[at];
    if ((e.key === "Enter" || e.key === " ") && it) {
      e.preventDefault();
      openItem(it);
      return;
    }
    if ((e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) && it) {
      e.preventDefault();
      const r = (document.activeElement as HTMLElement | null)?.getBoundingClientRect();
      openMenu({ clientX: (r?.left ?? 0) + 40, clientY: (r?.top ?? 0) + 40 }, it.kind === "folder" ? folderName(it.id) : it.app.label, itemMenu(it));
      return;
    }
    const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = items[(Math.max(0, at) + step + items.length) % items.length];
    setSelected(next.id);
    (e.currentTarget.querySelector(`[data-item="${next.id}"]`) as HTMLElement | null)?.focus();
  };

  const clock = now ? new Date(now) : null;
  const pad = (n: number) => String(n).padStart(2, "0");
  const time = clock ? `${pad(clock.getHours())}:${pad(clock.getMinutes())}` : "";
  const date = clock ? `${pad(clock.getDate())}.${pad(clock.getMonth() + 1)}.${clock.getFullYear()}` : "";
  const longDate = clock ? fmtDate(localDay(clock), locale) : "";
  const hour = clock?.getHours() ?? 12;
  const greet = hour < 5 ? "night" : hour < 12 ? "morning" : hour < 18 ? "day" : "evening";
  const labels = { minimize: t("win.minimize"), maximize: t("win.maximize"), restore: t("win.restore"), close: t("win.close") };
  const appIcon = (w: Win) => {
    if (w.kind === "folder") return <FolderTile apps={folderApps(w.key as FolderId)} size="sm" />;
    const app = appAt(w.path) ?? byKey.get(w.key);
    return app ? <AppTile app={app} size="sm" /> : null;
  };
  // How much a Dock icon grows: most under the pointer, easing off over
  // about two icons on either side, so the neighbours swell too.
  const REACH = 230;
  const paintDock = () => {
    const m = mag.current;
    if (!m) return;
    m.frame = 0;
    const els = dockRef.current?.querySelectorAll<HTMLElement>("[data-dock]") ?? [];
    els.forEach((el, i) => {
      const c = m.c[i];
      const d = c === undefined ? Infinity : Math.abs(m.x - c);
      const k = d < REACH ? 1 + 0.72 * Math.pow((Math.cos((Math.PI * d) / REACH) + 1) / 2, 1.15) : 1;
      el.style.setProperty("--dk", k.toFixed(3));
    });
  };
  const dockEnter = (e: { clientX: number; pointerType: string }) => {
    if (e.pointerType !== "mouse" || !dockRef.current) return;
    const c = [...dockRef.current.querySelectorAll<HTMLElement>("[data-dock]")].map((el) => {
      const r = el.getBoundingClientRect();
      return r.left + r.width / 2;
    });
    dockRef.current.classList.add("is-mag");
    mag.current = { c, x: e.clientX, frame: requestAnimationFrame(paintDock) };
  };
  const dockMove = (e: { clientX: number; pointerType: string }) => {
    const m = mag.current;
    if (e.pointerType !== "mouse" || !m) return;
    m.x = e.clientX;
    if (!m.frame) m.frame = requestAnimationFrame(paintDock);
  };
  const dockLeave = () => {
    const m = mag.current;
    if (m?.frame) cancelAnimationFrame(m.frame);
    mag.current = null;
    dockRef.current?.classList.remove("is-mag");
    dockRef.current?.querySelectorAll<HTMLElement>("[data-dock]").forEach((el) => el.style.setProperty("--dk", "1"));
  };

  // ── macOS: the menu bar's menus, Spotlight's keys ─────────────────────────
  const activeWin = wins.find((w) => w.id === active && !w.min) ?? null;
  const openBar = (e: MouseEvent<HTMLElement>, id: string, list: MenuItem[]) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (barMenu === id) {
      setMenu(null);
      setBarMenu("");
      return;
    }
    openMenu({ clientX: r.left, clientY: r.bottom + 4 }, e.currentTarget.textContent || id, list);
    setBarMenu(id);
  };
  const logoMenu = (): MenuItem[] => [
    { id: "settings", label: t("mac.settings"), onSelect: () => openApp("profile") },
    { sep: true, id: "s1" },
    { heading: t("menu.os"), id: "h-os" },
    ...osItems(),
    { sep: true, id: "s2" },
    { id: "classic", label: t("switchClassic"), onSelect: () => setDeskMode("classic") },
    ...(isAdmin ? ([{ id: "admin", label: t("admin"), onSelect: () => router.push("/admin") }] as MenuItem[]) : []),
    { id: "out", label: t("logout"), danger: true, onSelect: signOut },
  ];
  const barItems = (m: "file" | "view" | "window" | "help"): MenuItem[] => {
    const w = activeWin;
    if (m === "file")
      return [
        { id: "new", label: t("menu.newWindow"), hint: "", disabled: !w || w.kind !== "app", onSelect: () => w && openApp(w.key, true) },
        { sep: true, id: "s1" },
        { heading: t("folders"), id: "h-f" },
        ...FOLDERS.filter((f) => folderApps(f.id).length).map((f) => ({ id: `f-${f.id}`, label: folderName(f.id), onSelect: () => openFolder(f.id) })),
        { sep: true, id: "s2" },
        { id: "close", label: t("win.close"), disabled: !w, onSelect: () => w && close(w.id) },
      ];
    if (m === "view") return deskMenu();
    if (m === "window")
      return [
        ...(w ? winMenu(w).filter((it) => !("id" in it && it.id === "close")) : []),
        ...(wins.length ? ([{ sep: true, id: "s-w" }, { heading: t("mac.openWindows"), id: "h-w" }, ...wins.map((x) => ({ id: `w-${x.id}`, label: winTitle(x), checked: x.id === active && !x.min, onSelect: () => focus(x.id) }))] as MenuItem[]) : []),
        { sep: true, id: "s-d" },
        { id: "show", label: t("menu.showDesktop"), onSelect: showDesktop },
      ];
    return [
      { id: "ai", label: t("tray.ai"), onSelect: () => setAiOpen(true) },
      {
        id: "spot",
        label: t("mac.spotlight"),
        hint: "Ctrl K",
        onSelect: () => setSpot(true),
      },
      { id: "act", label: t("activity.title"), onSelect: () => setActOpen(true) },
      ...(w && w.kind === "app" && byKey.get(w.key) ? ([{ id: "props", label: t("menu.properties"), onSelect: () => appProps(byKey.get(w.key)!) }] as MenuItem[]) : []),
    ];
  };
  const paletteApps: PaletteApp[] = [
    ...FOLDERS.filter((f) => folderApps(f.id).length).map((f) => ({ id: f.id, label: folderName(f.id), icon: <FolderTile apps={folderApps(f.id)} size="sm" />, folder: true })),
    ...apps.map((a) => ({ id: a.key, label: a.label, icon: <AppTile app={a} size="sm" /> })),
  ];
  const winTitle = (w: Win) => (w.kind === "folder" ? folderName(w.key) : (appAt(w.path)?.label ?? byKey.get(w.key)?.label ?? ""));

  return (
    <KitMenu value={openMenu}>
    <div
      className={`wd wd--${os} wd--${wallpaper}${busy ? " is-busy" : ""}`}
      onContextMenu={(e) => e.preventDefault()}
      onPointerDownCapture={(e) => {
        const el = e.target instanceof Element ? e.target.closest("[data-item], [data-slot], [data-dock], .wd-launch__grid > button, .wd-start__grid > button, .wd-ex__grid > button, .wd-pal__row, .wd-wg button, .wd-act__item") : null;
        const rect = rectOf(el);
        if (rect) lastPress.current = { rect, at: clockMs() };
      }}
    >
      <MarketWatcher role={role} />
      {/* An SOS offer waits about a minute: it reaches the advocate over any window. */}
      {role === "advocate" ? <SosOfferWatcher onOpen={() => openApp("urgent", false, "/portal/advocate/urgent?part=sos")} /> : null}
      {/* An open agent window tells its own news; one already there keeps its typed text. */}
      <ThAgentCallWatcher
        quiet={wins.some((w) => w.kind === "app" && w.key === "thAgent" && !w.min)}
        openAt={(href) => openApp("thAgent", false, wins.some((w) => w.kind === "app" && w.key === "thAgent") ? "" : href)}
      />
      <AiSystemAssistant open={aiOpen} onOpen={() => setAiOpen(true)} onClose={() => setAiOpen(false)} role={role} launcher="none" />
      {/* The desk has no corner robot: the agent pilot gets its own button. */}
      {role === "client" ? null : <AgentHost role={role} launcher="always" onOpen={() => setAiOpen(false)} onGuide={() => setAiOpen(true)} />}
      <Wallpaper id={wallpaper} />

      <div
        ref={deskRef}
        className="wd-desk"
        onPointerDown={(e) => {
          if (e.target === e.currentTarget) setSelected("");
        }}
        onContextMenu={(e) => {
          if (e.target === e.currentTarget || (e.target as HTMLElement).closest(".wd-icons") === e.target) openMenu(e, t("desktop"), deskMenu());
        }}
        onDragOver={(e) => {
          if (ready && e.dataTransfer.types.includes(SHORTCUT_DRAG) && !(e.target as HTMLElement).closest(".wd-win")) {
            e.preventDefault();
            e.dataTransfer.dropEffect = "link";
          }
        }}
        onDrop={(e) => {
          const raw = e.dataTransfer.getData(SHORTCUT_DRAG);
          if (!raw || (e.target as HTMLElement).closest(".wd-win")) return;
          e.preventDefault();
          let sc: Record<string, unknown>;
          try {
            sc = JSON.parse(raw) as Record<string, unknown>;
          } catch {
            return;
          }
          const str = (v: unknown) => (typeof v === "string" ? v : "");
          const r = e.currentTarget.getBoundingClientRect();
          addShortcut({ shortcut_key: str(sc.shortcut_key), app_id: str(sc.app_id), label: str(sc.label), entity_type: str(sc.entity_type), entity_id: str(sc.entity_id), route: str(sc.route) }, { x: e.clientX - r.left, y: e.clientY - r.top });
        }}
      >
        <div className={`wd-icons wd-icons--${icons}`} role="listbox" aria-label={t("desktop")} aria-orientation="vertical" onKeyDown={onIconsKey} onContextMenu={(e) => e.target === e.currentTarget && openMenu(e, t("desktop"), deskMenu())}>
          {items.map((it, i) => {
            const label = it.kind === "folder" ? folderName(it.id) : it.app.label;
            const on = selected === it.id;
            return (
              <button
                key={`${it.kind}-${it.id}`}
                type="button"
                role="option"
                aria-selected={on}
                data-item={it.id}
                tabIndex={on || (!selected && i === 0) ? 0 : -1}
                className={`wd-icon${on ? " is-on" : ""}${it.kind === "app" && it.app.locked ? " is-locked" : ""}${it.kind === "link" ? " is-link" : ""}`}
                style={{ animationDelay: `${i * 22}ms` }}
                title={it.kind === "app" && it.app.locked ? t("props.locked") : label}
                onPointerDown={(e) => {
                  setSelected(it.id);
                  // A finger has no double-click: one tap opens.
                  if (e.pointerType === "touch") openItem(it);
                }}
                onFocus={() => setSelected(it.id)}
                onDoubleClick={() => openItem(it)}
                onContextMenu={(e) => {
                  setSelected(it.id);
                  openMenu(e, label, itemMenu(it));
                }}
              >
                {it.kind === "folder" ? <FolderTile apps={it.apps} size={icons} /> : <AppTile app={it.app} size={icons} />}
                {it.kind === "link" ? <i className="wd-icon__sc" aria-hidden /> : null}
                {badge(it.kind === "app" ? badgeOf(it.app.key) : it.kind === "folder" ? folderBadge(it.id) : 0)}
                <span className="wd-icon__l" data-long={longWord(label) || undefined} data-wide={wideName(label) || undefined}>
                  <span>{label}</span>
                </span>
              </button>
            );
          })}
        </div>

        {clock && !phone ? (
          <div className="wd-widget" aria-hidden>
            <b>{time}</b>
            <span>{longDate}</span>
            <small>{t(`greet.${greet}`, { name: name.split(/\s+/)[0] || name })}</small>
          </div>
        ) : null}

        {ready && !phone ? <DeskWidgets widgets={backend.widgets} order={backend.prefs?.widgets ?? []} focus={focusMode} onOpen={(l) => openLink(l)} /> : null}

        {hint && !phone ? <div className={`wd-snap wd-snap--${hint}`} aria-hidden /> : null}

        {wins.map((w) => {
          const app = w.kind === "app" ? byKey.get(w.key) : undefined;
          // A section that is a desktop program of its own (native.ts).
          const Native = w.kind === "app" && app && !app.locked ? NATIVE_APPS[w.key] : undefined;
          const frameKey = `${w.id}-${w.tick}`;
          return (
            <DeskWindow
              key={w.id}
              os={os}
              win={w}
              area={area}
              active={active === w.id}
              title={winTitle(w)}
              icon={appIcon(w)}
              labels={labels}
              phone={phone}
              native={!!Native || (w.kind === "app" && NATIVE.has(w.key))}
              onFocus={() => active !== w.id && focus(w.id)}
              onChange={(p) => patch(w.id, p)}
              onClose={() => close(w.id)}
              onMenu={(e) => openMenu(e, winTitle(w), winMenu(w))}
              onBusy={setBusy}
              onSnapHint={setHint}
              tools={
                w.pip ? (
                  <button type="button" onClick={() => unpip(w.id)} aria-label={t("win.unpip")} title={t("win.unpip")}>
                    <IconExpand />
                  </button>
                ) : w.kind === "app" && Native && w.id in calls && !phone ? (
                  <button type="button" onClick={() => patch(w.id, { pip: pipBoxFor(area, pipLast.current, calls[w.id]) })} aria-label={t("win.pip")} title={t("win.pip")}>
                    <IconPip />
                  </button>
                ) : w.kind === "app" && !NATIVE.has(w.key) && !Native ? (
                  <>
                    {w.id in calls && !phone ? (
                      <button type="button" onClick={() => patch(w.id, { pip: pipBoxFor(area, pipLast.current, calls[w.id]) })} aria-label={t("win.pip")} title={t("win.pip")}>
                        <IconPip />
                      </button>
                    ) : null}
                    <button type="button" onClick={() => frames.current.get(w.id)?.contentWindow?.history.back()} aria-label={t("win.back")} title={t("win.back")}>
                      <IconChevronLeft />
                    </button>
                    <button type="button" onClick={() => reload(w)} aria-label={t("win.reload")} title={t("win.reload")}>
                      <IconRefresh />
                    </button>
                    <button type="button" onClick={() => newTab(w.path || w.href)} aria-label={t("menu.newTab")} title={t("menu.newTab")}>
                      <IconExternal />
                    </button>
                  </>
                ) : null
              }
            >
              {w.kind === "app" && w.key === "copilot" && aiMode ? (
                <KitOs value={os}>
                  <CopilotApp mode={aiMode} focus={copilotFocus} onFocus={setCopilotFocus} onOpenRoute={(r) => openLink({ appId: "", route: r })} />
                </KitOs>
              ) : w.kind === "app" && w.key === "work" ? (
                <KitOs value={os}>
                <WorkApp
                  onOpen={(l) => openLink(l)}
                  onChat={(room) => (byKey.has("messages") ? openApp("messages", false, `/portal/chat/${room}`) : openApp("chat"))}
                  onShortcut={ready ? (it) => addShortcut(workShortcut(it)) : undefined}
                  onCopilot={
                    aiMode
                      ? (it) => {
                          setCopilotFocus({ type: it.entityType, id: it.id, title: it.title || it.code });
                          openApp("copilot");
                        }
                      : undefined
                  }
                />
                </KitOs>
              ) : Native ? (
                <KitOs value={os}>
                  <NativeWindow
                    key={frameKey}
                    app={Native}
                    id={w.id}
                    pageRef={onPage}
                    base={`/portal/${role}`}
                    route={w.path || w.href}
                    onRoute={(r) => patch(w.id, { path: r })}
                    openApp={(k, r) => openApp(k, false, r ?? "")}
                    openLink={(l) => openLink(l)}
                    pip={!!w.pip}
                  />
                </KitOs>
              ) : w.kind === "app" && app ? (
                <>
                  <iframe
                    key={frameKey}
                    ref={(el) => {
                      if (el) frames.current.set(w.id, el);
                    }}
                    name={`${DESK_FRAME}${os}:${w.id}`}
                    title={winTitle(w)}
                    src={`/${locale}${w.href}`}
                    onLoad={() => setLoaded((l) => ({ ...l, [frameKey]: true }))}
                  />
                  {loaded[frameKey] ? null : (
                    <div className="wd-win__load" aria-hidden>
                      <AppTile app={app} size="lg" />
                      <i />
                    </div>
                  )}
                </>
              ) : w.kind === "folder" ? (
                <Explorer
                  mac={mac}
                  folder={w.key as FolderId}
                  apps={folderApps(w.key as FolderId)}
                  folders={FOLDERS.map((f) => ({ id: f.id, name: folderName(f.id), apps: folderApps(f.id) })).filter((f) => f.apps.length)}
                  t={t}
                  onFolder={(id) => openFolder(id, w.id)}
                  onOpen={(a) => openApp(a.key)}
                  onMenu={(e, a) => openMenu(e, a.label, appMenu(a))}
                />
              ) : null}
            </DeskWindow>
          );
        })}
      </div>

      {mac ? (
        <>
          <header className="wd-mbar" role="menubar" aria-label={t("mac.menubar")}>
            <button type="button" role="menuitem" className={`wd-mbar__logo${barMenu === "logo" ? " is-on" : ""}`} onClick={(e) => openBar(e, "logo", logoMenu())} aria-haspopup="menu" aria-label={t("mac.lexgo")}>
              <IconLogo />
            </button>
            <b className="wd-mbar__app">{activeWin ? winTitle(activeWin) : t("mac.finder")}</b>
            {(["file", "view", "window", "help"] as const).map((m) => (
              <button key={m} type="button" role="menuitem" className={`wd-mbar__m${barMenu === m ? " is-on" : ""}`} onClick={(e) => openBar(e, m, barItems(m))} aria-haspopup="menu">
                {t(`mac.menu.${m}`)}
              </button>
            ))}
            <span className="wd-mbar__sp" />
            <button type="button" onClick={() => setAiOpen(true)} aria-label={t("tray.ai")} title={t("tray.ai")}>
              <IconSparkle />
            </button>
            <button type="button" className="wd-bell" onClick={() => setActOpen((v) => !v)} aria-label={t("activity.title")} title={t("activity.title")} aria-expanded={actOpen}>
              <IconBell />
              {badge(bellCount)}
            </button>
            <button type="button" className="wd-mbar__wide" onClick={(e) => openBar(e, "lang", langItems())} aria-label={t("tray.language")} title={t("tray.language")}>
              <span className="wd-mbar__lang">{locale.toUpperCase()}</span>
            </button>
            <button type="button" className="wd-mbar__wide" onClick={(e) => openBar(e, "theme", themeItems())} aria-label={t("tray.theme")} title={t("tray.theme")}>
              {theme === "dark" ? <IconMoon /> : <IconSun />}
            </button>
            <button
              type="button"
              onClick={() => setSpot(true)}
              aria-label={t("mac.spotlight")}
              title={t("mac.spotlight")}
            >
              <IconSearch />
            </button>
            <button type="button" className="wd-mbar__clock" onClick={() => openApp("calendar")} title={longDate}>
              {clock ? `${t(`mac.day.${clock.getDay()}`)} ${clock.getDate()}-${t(`mac.month.${clock.getMonth()}`)}  ${time}` : ""}
            </button>
          </header>

          <nav
            className="wd-dock"
            aria-label={t("mac.dock")}
            ref={dockRef}
            onPointerEnter={dockEnter}
            onPointerMove={dockMove}
            onPointerLeave={dockLeave}
            onContextMenu={(e) => e.target === e.currentTarget && openMenu(e, t("mac.dock"), [{ id: "show", label: t("menu.showDesktop"), onSelect: showDesktop }, { id: "classic", label: t("switchClassic"), onSelect: () => setDeskMode("classic") }])}>
            <button type="button" data-dock className="wd-dock__app is-open" onClick={() => openFolder("docs")} aria-label={t("mac.finder")} title={t("mac.finder")}>
              <span className="wd-dock__finder" aria-hidden>
                <i />
              </span>
            </button>
            <button type="button" data-dock className="wd-dock__app" onClick={() => setStart((v) => !v)} aria-label={t("mac.launchpad")} title={t("mac.launchpad")}>
              <span className="wd-dock__launch" aria-hidden>
                {Array.from({ length: 9 }, (_, k) => (
                  <i key={k} />
                ))}
              </span>
            </button>
            {slots.map((s, k) => {
              const open = s.wins.length > 0;
              const on = s.wins.some((w) => w.id === active && !w.min);
              const app = s.kind === "app" ? byKey.get(s.key) : undefined;
              const sep = k === pinned.filter((p) => byKey.has(p)).length && k > 0;
              return (
                <span key={`${s.kind}-${s.key}`} className="wd-dock__slot">
                  {sep ? <i className="wd-dock__sep" aria-hidden /> : null}
                  <button
                    type="button"
                    data-dock
                    data-slot={`${s.kind}-${s.key}`}
                    className={`wd-dock__app${open ? " is-open" : ""}${on ? " is-on" : ""}`}
                    onClick={() => pressSlot(s)}
                    onContextMenu={(e) => openMenu(e, slotLabel(s), slotMenu(s))}
                    aria-label={slotLabel(s)}
                    aria-pressed={on}
                  >
                    {app ? <AppTile app={app} size="lg" /> : <FolderTile apps={folderApps(s.key as FolderId)} size="lg" />}
                    {badge(s.kind === "app" ? badgeOf(s.key) : folderBadge(s.key as FolderId))}
                    <span className="wd-dock__tip" aria-hidden>
                      {slotLabel(s)}
                    </span>
                  </button>
                </span>
              );
            })}
            <i className="wd-dock__sep" aria-hidden />
            <button type="button" data-dock className="wd-dock__app" onClick={() => setDeskMode("classic")} aria-label={t("switchClassic")}>
              <span className="wd-dock__classic" aria-hidden>
                <IconList />
              </span>
              <span className="wd-dock__tip" aria-hidden>
                {t("classic")}
              </span>
            </button>
          </nav>

          {start ? (
            <div className="wd-launch" role="dialog" aria-label={t("mac.launchpad")} onPointerDown={(e) => e.target === e.currentTarget && setStart(false)} onKeyDown={(e) => e.key === "Escape" && setStart(false)}>
              <div className="uf-search wd-launch__q">
                <IconSearch aria-hidden />
                <input autoFocus type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("search")} aria-label={t("search")} />
              </div>
              <div className="wd-launch__grid" onPointerDown={(e) => e.target === e.currentTarget && setStart(false)}>
                {(needle ? foundFolders : FOLDERS).map((f) => (
                  <button key={f.id} type="button" onClick={() => openFolder(f.id)}>
                    <FolderTile apps={folderApps(f.id)} size="lg" />
                    <span>{folderName(f.id)}</span>
                  </button>
                ))}
                {found.map((a) => (
                  <button key={a.key} type="button" onClick={() => openApp(a.key)} onContextMenu={(e) => openMenu(e, a.label, appMenu(a))} title={a.locked ? t("props.locked") : a.label}>
                    <AppTile app={a} size="lg" />
                    <span>{a.label}</span>
                  </button>
                ))}
                {!found.length && !foundFolders.length ? <p className="wd-start__none">{t("noResults")}</p> : null}
              </div>
            </div>
          ) : null}

        </>
      ) : (
        <>
        {start ? (
          <div className="wd-start" role="dialog" aria-label={t("start")} onKeyDown={(e) => e.key === "Escape" && setStart(false)}>
            <div className="uf-search wd-start__q">
              <IconSearch aria-hidden />
              <input autoFocus type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("search")} aria-label={t("search")} />
            </div>
            {!needle && (backend.pinned.length || backend.recent.length) ? (
              <div className="wd-start__items">
                {[
                  { id: "pinned", list: backend.pinned },
                  { id: "recent", list: backend.recent },
                ].map((g) =>
                  g.list.length ? (
                    <section key={g.id}>
                      <h3>{t(`palette.${g.id}`)}</h3>
                      <ul>
                        {g.list.slice(0, 4).map((it) => (
                          <li key={it.id}>
                            <button
                              type="button"
                              onClick={() => {
                                setStart(false);
                                openLink({ appId: it.appId, route: it.route });
                              }}
                              onContextMenu={(e) => g.id === "pinned" && it.id && openMenu(e, it.title, [{ id: "unpin", label: t("palette.unpin"), icon: <IconStar />, onSelect: () => backend.unpin(it.id) }])}
                            >
                              {g.id === "pinned" ? <IconStar aria-hidden /> : <IconArrowRight aria-hidden />}
                              <span>
                                <b>{it.title}</b>
                                {it.subtitle || it.badge ? <small>{it.subtitle || it.badge}</small> : null}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </section>
                  ) : null,
                )}
              </div>
            ) : null}
            <h3>{needle ? t("results") : t("allApps")}</h3>
            <div className="wd-start__grid">
              {foundFolders.map((f) => (
                <button key={f.id} type="button" onClick={() => openFolder(f.id)}>
                  <FolderTile apps={folderApps(f.id)} size="sm" />
                  <span>{folderName(f.id)}</span>
                </button>
              ))}
              {found.map((a) => (
                <button key={a.key} type="button" onClick={() => openApp(a.key)} onContextMenu={(e) => openMenu(e, a.label, appMenu(a))} title={a.locked ? t("props.locked") : a.label}>
                  <AppTile app={a} size="sm" />
                  <span>{a.label}</span>
                </button>
              ))}
              {!found.length && !foundFolders.length ? <p className="wd-start__none">{t("noResults")}</p> : null}
            </div>
            <footer className="wd-start__foot">
              <button type="button" className="wd-start__me" onClick={() => openApp("profile")}>
                <span>{initials(name || "U")}</span>
                <b>{name}</b>
              </button>
              <span className="wd-start__acts">
                {isAdmin ? (
                  <button type="button" onClick={() => router.push("/admin")} title={t("admin")} aria-label={t("admin")}>
                    <IconShield />
                  </button>
                ) : null}
                <button type="button" onClick={() => setDeskMode("classic")} title={t("switchClassic")} aria-label={t("switchClassic")}>
                  <IconList />
                </button>
                <button
                  type="button"
                  onClick={(e) =>
                    openMenu(e, t("power"), [
                      // On a phone the tray has no room for these; they live here.
                      ...(phone
                        ? ([
                            { heading: t("tray.language"), id: "h-lang" },
                            ...langItems(),
                            { heading: t("tray.theme"), id: "h-theme" },
                            ...themeItems(),
                            { sep: true, id: "s-p" },
                          ] as MenuItem[])
                        : []),
                      { id: "classic", label: t("switchClassic"), icon: <IconList />, onSelect: () => setDeskMode("classic") },
                      { id: "out", label: t("logout"), icon: <IconLogout />, danger: true, onSelect: signOut },
                    ])
                  }
                  title={t("power")}
                  aria-label={t("power")}
                >
                  <IconPower />
                </button>
              </span>
            </footer>
          </div>
        ) : null}

        <nav
          className="wd-bar"
          aria-label={t("taskbar")}
          onContextMenu={(e) => {
            if (e.target !== e.currentTarget && !(e.target as HTMLElement).classList.contains("wd-bar__mid")) return;
            openMenu(e, t("taskbar"), [
              { id: "show", label: t("menu.showDesktop"), icon: <IconGrid />, onSelect: showDesktop },
              { id: "classic", label: t("switchClassic"), icon: <IconList />, onSelect: () => setDeskMode("classic") },
            ]);
          }}
        >
          <div className="wd-bar__mid">
            <button type="button" className={`wd-bar__start${start ? " is-on" : ""}`} onClick={() => setStart((s) => !s)} aria-label={t("start")} aria-expanded={start} title={t("start")}>
              <IconLogo />
            </button>
            <button
              type="button"
              className="wd-bar__search"
              onClick={() => {
                setStart(false);
                setSpot(true);
              }}
            >
              <IconSearch aria-hidden />
              <span>{t("search")}</span>
            </button>
            {slots.map((s) => {
              const open = s.wins.length > 0;
              const on = s.wins.some((w) => w.id === active && !w.min);
              const app = s.kind === "app" ? byKey.get(s.key) : undefined;
              return (
                <button
                  key={`${s.kind}-${s.key}`}
                  type="button"
                  data-slot={`${s.kind}-${s.key}`}
                className={`wd-bar__app${open ? " is-open" : ""}${on ? " is-on" : ""}`}
                  onClick={() => pressSlot(s)}
                  onContextMenu={(e) => openMenu(e, slotLabel(s), slotMenu(s))}
                  aria-label={slotLabel(s)}
                  aria-pressed={on}
                  title={slotLabel(s)}
                >
                  {app ? <AppTile app={app} size="sm" /> : <FolderTile apps={folderApps(s.key as FolderId)} size="sm" />}
                  {s.wins.length > 1 ? <em>{s.wins.length}</em> : null}
                  {badge(s.kind === "app" ? badgeOf(s.key) : folderBadge(s.key as FolderId))}
                </button>
              );
            })}
          </div>
          <div className="wd-tray">
            <button type="button" onClick={() => setAiOpen(true)} aria-label={t("tray.ai")} title={t("tray.ai")}>
              <IconSparkle />
            </button>
            <button type="button" className="wd-bell" onClick={() => setActOpen((v) => !v)} aria-label={t("activity.title")} title={t("activity.title")} aria-expanded={actOpen}>
              <IconBell />
              {badge(bellCount)}
            </button>
            <button
              type="button"
              className="wd-tray__wide"
              onClick={(e) => openMenu(e, t("tray.language"), langItems())}
              aria-label={t("tray.language")}
              title={t("tray.language")}
            >
              <IconLanguage />
              <span className="wd-tray__lang">{locale.toUpperCase()}</span>
            </button>
            <button
              type="button"
              className="wd-tray__wide"
              onClick={(e) => openMenu(e, t("tray.theme"), themeItems())}
              aria-label={t("tray.theme")}
              title={t("tray.theme")}
            >
              {theme === "dark" ? <IconMoon /> : <IconSun />}
            </button>
            <button type="button" className="wd-tray__view wd-tray__wide" onClick={() => setDeskMode("classic")} title={t("switchClassic")}>
              <IconList />
              <span>{t("classic")}</span>
            </button>
            <button type="button" className="wd-tray__clock" onClick={() => openApp("calendar")} title={date}>
              <b>{time}</b>
              <small>{date}</small>
            </button>
            <button type="button" className="wd-tray__peek" onClick={showDesktop} aria-label={t("menu.showDesktop")} title={t("menu.showDesktop")} />
          </div>
        </nav>
        </>
      )}

      {spot ? (
        <Palette
          os={os}
          apps={paletteApps}
          pinned={backend.pinned}
          recent={backend.recent}
          onApp={(a) => (a.folder ? openFolder(a.id as FolderId) : openApp(a.id))}
          onLink={(l) => openLink(l)}
          onHit={openHit}
          onHitMenu={hitMenu}
          onClose={() => setSpot(false)}
        />
      ) : null}
      {actOpen ? <ActivityPanel os={os} items={backend.activity} focus={focusMode} onFocus={setFocus} onRefresh={backend.refreshFeeds} onOpen={(l) => openLink(l)} onClose={() => setActOpen(false)} /> : null}
      {backend.notice ? (
        <div className="wd-toast" role="status">
          <span>{backend.notice}</span>
          <button type="button" onClick={backend.clearNotice} aria-label={t("win.close")}>
            <IconClose />
          </button>
        </div>
      ) : null}

      {menu ? (
        <ContextMenu
          at={menu.at}
          items={menu.items}
          label={menu.label}
          onClose={() => {
            setMenu(null);
            setBarMenu("");
          }}
        />
      ) : null}

      {note ? (
        <div className="wd-props" role="dialog" aria-modal="true" aria-label={note.title} onKeyDown={(e) => e.key === "Escape" && setNote(null)}>
          <div className="wd-props__card">
            <header>
              {note.icon}
              <b>{note.title}</b>
              <button type="button" autoFocus onClick={() => setNote(null)} aria-label={t("win.close")}>
                <IconClose />
              </button>
            </header>
            <dl>
              {note.rows.map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v === t("props.locked") ? <span className="wd-props__lock"><IconLock />{v}</span> : v}</dd>
                </div>
              ))}
            </dl>
            <footer>
              <button type="button" className="btn btn--pri btn--sm" onClick={() => setNote(null)}>
                {t("ok")}
              </button>
            </footer>
          </div>
        </div>
      ) : null}
    </div>
    </KitMenu>
  );
}

// A folder's window: the folders down the side, the path along the top and
// the folder's apps as big icons.
function Explorer({
  mac,
  folder,
  apps,
  folders,
  t,
  onFolder,
  onOpen,
  onMenu,
}: {
  mac: boolean;
  folder: FolderId;
  apps: DeskApp[];
  folders: { id: FolderId; name: string; apps: DeskApp[] }[];
  t: ReturnType<typeof useTranslations>;
  onFolder: (id: FolderId) => void;
  onOpen: (a: DeskApp) => void;
  onMenu: (e: MouseEvent, a: DeskApp) => void;
}) {
  const [sel, setSel] = useState("");
  const name = folders.find((f) => f.id === folder)?.name ?? "";
  return (
    <div className="wd-ex">
      <aside className="wd-ex__side" aria-label={t("folders")}>
        {mac ? <span className="wd-ex__sec">{t("mac.favourites")}</span> : null}
        {folders.map((f) => (
          <button key={f.id} type="button" className={f.id === folder ? "is-on" : ""} aria-current={f.id === folder || undefined} onClick={() => onFolder(f.id)}>
            <FolderTile apps={f.apps} size="sm" />
            <span>{f.name}</span>
          </button>
        ))}
      </aside>
      <div className="wd-ex__main">
        <p className="wd-ex__path">
          <IconFolder aria-hidden />
          <span>Tezkor Himoya</span>
          <span>{t("desktop")}</span>
          <b>{name}</b>
        </p>
        <div className="wd-ex__grid" role="listbox" aria-label={name}>
          {apps.map((a) => (
            <button
              key={a.key}
              type="button"
              role="option"
              aria-selected={sel === a.key}
              className={`wd-icon wd-icon--dark${sel === a.key ? " is-on" : ""}`}
              onClick={() => setSel(a.key)}
              onDoubleClick={() => onOpen(a)}
              onKeyDown={(e) => e.key === "Enter" && onOpen(a)}
              onContextMenu={(e) => {
                setSel(a.key);
                onMenu(e, a);
              }}
              title={a.locked ? t("props.locked") : a.label}
            >
              <AppTile app={a} size="lg" />
              <span className="wd-icon__l" data-long={longWord(a.label) || undefined} data-wide={wideName(a.label) || undefined}>{a.label}</span>
            </button>
          ))}
        </div>
        <p className="wd-ex__status">{t("props.items", { n: apps.length })}</p>
      </div>
    </div>
  );
}
