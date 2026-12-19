"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Menu, Monitor, Moon, RefreshCw, Search, Sun, type LucideIcon } from "lucide-react";
import { useRouter } from "@/i18n/navigation";
import { setThemePref, useThemePref, type ThemePref } from "@/lib/theme";

export type SearchItem = {
  id: string;
  group: string;
  label: string;
  hint?: string;
  Icon: LucideIcon;
  href?: string;
  run?: () => void;
};

type Props = {
  items: SearchItem[];
  loading: boolean;
  railOpen: boolean;
  name: string;
  roleLine: string;
  onMenu: () => void;
  onRefresh: () => void;
};

const THEMES: { pref: ThemePref; label: string; Icon: LucideIcon }[] = [
  { pref: "light", label: "Yorug'", Icon: Sun },
  { pref: "dark", label: "Qorong'i", Icon: Moon },
  { pref: "system", label: "Qurilma bo'yicha", Icon: Monitor },
];

function ThemeMenu() {
  const pref = useThemePref();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const Current = THEMES.find((t) => t.pref === pref)?.Icon ?? Monitor;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="wsx-theme" ref={root}>
      <button
        type="button"
        className="wsp-icon wsp-icon--box"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Mavzu"
        title="Mavzu"
        onClick={() => setOpen((v) => !v)}
      >
        <Current size={18} aria-hidden="true" />
      </button>
      {open && (
        <ul className="wsx-pop wsx-theme__menu" role="menu" aria-label="Mavzu">
          {THEMES.map(({ pref: p, label, Icon }) => (
            <li key={p} role="none">
              <button
                type="button"
                role="menuitemradio"
                aria-checked={pref === p}
                onClick={() => {
                  setThemePref(p);
                  setOpen(false);
                }}
              >
                <Icon size={16} aria-hidden="true" />
                <span>{label}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function WsHeader({ items, loading, railOpen, name, roleLine, onMenu, onRefresh }: Props) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const uid = useId();
  const listId = `${uid}-list`;

  const results = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return items.filter((i) => i.group !== "Ko'rsatkichlar").slice(0, 8);
    return items.filter((i) => `${i.label} ${i.hint ?? ""} ${i.group}`.toLowerCase().includes(needle)).slice(0, 12);
  }, [items, q]);

  const grouped = useMemo(() => {
    const map = new Map<string, { item: SearchItem; index: number }[]>();
    results.forEach((item, index) => map.set(item.group, [...(map.get(item.group) ?? []), { item, index }]));
    return [...map.entries()];
  }, [results]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        input.current?.focus();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const pick = (item: SearchItem) => {
    setOpen(false);
    setQ("");
    input.current?.blur();
    if (item.href) router.push(item.href);
    else item.run?.();
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setCursor((c) => (results.length ? (c + 1) % results.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setCursor((c) => (results.length ? (c - 1 + results.length) % results.length : 0));
    } else if (e.key === "Enter") {
      const item = results[cursor];
      if (open && item) {
        e.preventDefault();
        pick(item);
      }
    } else if (e.key === "Escape") {
      if (open) {
        e.preventDefault();
        setOpen(false);
      } else if (q) setQ("");
    }
  };

  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase())
      .join("") || "";
  const active = open && results[cursor] ? `${uid}-opt-${cursor}` : undefined;

  return (
    <header className="wsx">
      <button
        type="button"
        className="wsp-menu"
        onClick={onMenu}
        aria-label="Menyuni ochish"
        aria-expanded={railOpen}
        aria-controls="wsr-rail"
      >
        <Menu size={20} aria-hidden="true" />
      </button>

      <div className="wsx-search" ref={root}>
        <Search size={18} aria-hidden="true" className="wsx-search__i" />
        <input
          ref={input}
          type="search"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={active}
          aria-autocomplete="list"
          aria-label="Qidirish: ko'rsatkich, bo'lim yoki vosita"
          placeholder="Ko'rsatkich, bo'lim yoki vosita qidiring…"
          value={q}
          autoComplete="off"
          onChange={(e) => {
            setQ(e.target.value);
            setCursor(0);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
        />
        <kbd className="wsx-search__k" aria-hidden="true">
          Ctrl K
        </kbd>
        {open && (
          <div className="wsx-pop wsx-res">
            <div id={listId} role="listbox" aria-label="Qidiruv natijalari">
              {grouped.map(([group, list]) => (
                <div key={group} role="group" aria-label={group} className="wsx-res__g">
                  <p className="wsx-res__h" aria-hidden="true">
                    {group}
                  </p>
                  {list.map(({ item, index }) => (
                    <div
                      key={item.id}
                      id={`${uid}-opt-${index}`}
                      role="option"
                      aria-selected={index === cursor}
                      className="wsx-res__o"
                      data-on={index === cursor || undefined}
                      onMouseEnter={() => setCursor(index)}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => pick(item)}
                    >
                      <item.Icon size={18} aria-hidden="true" />
                      <span className="wsx-res__t">
                        <b>{item.label}</b>
                        {item.hint && <small>{item.hint}</small>}
                      </span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
            {!results.length && <p className="wsp-empty wsx-res__e">Hech narsa topilmadi.</p>}
          </div>
        )}
      </div>

      <div className="wsx__a">
        <button
          type="button"
          className="wsp-icon wsp-icon--box"
          onClick={onRefresh}
          aria-label="Ma'lumotlarni yangilash"
          title="Yangilash"
          data-spin={loading || undefined}
        >
          <RefreshCw size={18} aria-hidden="true" />
        </button>
        <ThemeMenu />
        <div className="wsx-me">
          <span className="wsx-me__av" aria-hidden="true">
            {initials || "•"}
          </span>
          <span className="wsx-me__t">
            <b>{name || "Profil"}</b>
            {roleLine && <small>{roleLine}</small>}
          </span>
        </div>
      </div>
    </header>
  );
}
