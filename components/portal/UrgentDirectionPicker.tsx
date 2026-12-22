"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { getUrgentDirections, isCompletePath, nodesAlong, rootsFor, type DirectionNode, type DirectionTree } from "@/lib/services/urgentDirections";

// The road-accident kinds (the three YTX variants of the catalog) pick under
// the YTX node; every other urgent kind picks from the whole tree.
export const isTrafficKind = (key: string | undefined) => !!key && /^traffic_accident/.test(key);

export type DirectionScope = {
  // The tree is being read; the send waits for it.
  loading: boolean;
  // The tree could not be read: only "Bilmayman" can be picked until a retry.
  failed: boolean;
  // The rows the client picks from (already under YTX for road accidents).
  roots: DirectionNode[];
  // Keys sent before the picked ones ("ytx" for road accidents).
  prefix: string[];
  // false only when the tree gives this kind nothing to pick.
  asks: boolean;
  unknownKey: string;
  reload: () => void;
};

// Reads the tree while a form is open. When it cannot be read, the only
// choice offered is "Bilmayman": the server accepts it and an operator
// classifies the request, so a client is never stuck on a broken picker.
export function useDirectionScope(serviceKey: string | undefined, open: boolean): DirectionScope {
  const [state, setState] = useState<{ tree: DirectionTree | null; failed: boolean }>({ tree: null, failed: false });
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (!open) return;
    let live = true;
    getUrgentDirections(nonce > 0).then(
      (tree) => live && setState({ tree, failed: false }),
      () => live && setState({ tree: null, failed: true }),
    );
    return () => {
      live = false;
    };
  }, [open, nonce]);
  const unknownKey = state.tree?.unknownKey || "bilmayman";
  const scope = state.tree ? rootsFor(state.tree, isTrafficKind(serviceKey)) : null;
  const roots = scope ? scope.roots : state.failed ? [{ key: unknownKey, title: "", children: [] }] : [];
  return {
    loading: open && !state.tree && !state.failed,
    failed: state.failed,
    roots,
    prefix: scope?.prefix ?? [],
    asks: roots.length > 0 || (open && !state.tree && !state.failed),
    unknownKey,
    reload: () => {
      setState((s) => (s.failed ? { tree: null, failed: false } : s));
      setNonce((n) => n + 1);
    },
  };
}

// Why a picked path cannot be sent yet: "" (it can), "empty" or "partial".
export function pathGap(roots: DirectionNode[], path: string[]): "" | "empty" | "partial" {
  if (!path.length) return "empty";
  return isCompletePath(roots, path) ? "" : "partial";
}

type Props = {
  id: string;
  labelledBy: string;
  roots: DirectionNode[];
  loading: boolean;
  value: string[];
  onChange: (path: string[]) => void;
  invalid?: boolean;
  describedBy?: string;
  unknownKey: string;
  aiId?: (key: string) => string;
};

// One row of chips per level: the main area first, then the narrower
// situations under whatever was picked, until a leaf is reached. Single
// choice per row; picking higher up drops what was picked below it.
export default function UrgentDirectionPicker({ id, labelledBy, roots, loading, value, onChange, invalid, describedBy, unknownKey, aiId }: Props) {
  const t = useTranslations("portal.client.urgent");
  const te = useTranslations("enums");
  const along = nodesAlong(roots, value);
  const rows: DirectionNode[][] = [roots];
  for (const n of along) if (n.children.length) rows.push(n.children);
  const label = (n: DirectionNode) => {
    if (n.key === unknownKey) return t("dirUnknown");
    if (t.has(`dirKeys.${n.key}`)) return t(`dirKeys.${n.key}`);
    if (te.has(`areas.${n.key}`)) return te(`areas.${n.key}`);
    return n.title || n.key;
  };
  return (
    <div
      id={id}
      role="group"
      tabIndex={-1}
      aria-labelledby={labelledBy}
      // The missing pick is said by the linked error text (role="alert");
      // aria-invalid is not valid on a group.
      aria-describedby={describedBy}
      aria-busy={loading || undefined}
      className={`uadir${invalid ? " is-bad" : ""}`}
      data-ai-target="urgent:form-directions"
      data-ai-id="urgent_advokat.request.direction"
      data-ai-type="select"
    >
      {loading ? (
        <div className="chiprow uaform__chips" aria-hidden="true">
          {[96, 120, 84, 108].map((w, i) => (
            <span key={i} className="fchip uadir__ghost" style={{ width: w }} />
          ))}
        </div>
      ) : (
        rows.map((row, level) => (
          <div key={level} className={level ? "uadir__sub" : undefined}>
            {level ? <span className="uadir__lv">{t("dirMore")}</span> : null}
            <div className="chiprow uaform__chips" role={level ? "group" : undefined} aria-label={level ? t("dirMore") : undefined}>
              {row.map((n) => (
                <button
                  key={n.key}
                  type="button"
                  className="fchip"
                  aria-pressed={value[level] === n.key}
                  onClick={() => onChange([...value.slice(0, level), n.key])}
                  data-ai-id={aiId ? aiId(n.key) : undefined}
                >
                  {label(n)}
                </button>
              ))}
            </div>
          </div>
        ))
      )}
    </div>
  );
}
