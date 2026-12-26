import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The SOS screens' copy (the `wsos` namespace). A key that is missing in one
// language does not throw in production: it prints the key on the page. The
// screens read their keys with t("…") from components/sos and the SOS pages.

type Tree = Record<string, unknown>;
const LOCALES = ["uz", "ru", "en"] as const;
const wsos = (l: string): Tree => (JSON.parse(readFileSync(`messages/${l}.json`, "utf8")) as { wsos: Tree }).wsos;

const paths = (o: unknown, prefix = ""): string[] => {
  if (o && typeof o === "object") return Object.entries(o).flatMap(([k, v]) => paths(v, prefix ? `${prefix}.${k}` : k));
  return [prefix];
};
const get = (o: Tree, path: string): unknown => path.split(".").reduce<unknown>((cur, k) => (cur && typeof cur === "object" ? (cur as Tree)[k] : undefined), o);

// Each file with the name its wsos translator goes by.
const SOURCES: [string, string][] = [
  ...readdirSync("components/sos")
    .filter((f) => f.endsWith(".tsx"))
    .map((f): [string, string] => [`components/sos/${f}`, "t"]),
  ["app/[locale]/portal/client/sos/page.tsx", "tw"],
];
// Literal keys only: t("a.b") or t(`a.b`) with no ${…} inside.
const usedKeys = () => {
  const keys = new Set<string>();
  for (const [f, fn] of SOURCES) {
    const src = readFileSync(f, "utf8");
    // A screen may read a part of the namespace: useTranslations("wsos.review.licence").
    const part = src.match(new RegExp(`const ${fn} = useTranslations\\("wsos\\.([a-zA-Z0-9_.]+)"\\)`))?.[1];
    for (const m of src.matchAll(new RegExp(`\\b${fn}\\(\\s*(?:"([a-zA-Z0-9_.]+)"|\`([a-zA-Z0-9_.]+)\`)`, "g"))) keys.add(`${part ? `${part}.` : ""}${m[1] ?? m[2]}`);
  }
  return [...keys];
};

describe("SOS copy", () => {
  it("has the same keys in every language", () => {
    const expected = paths(wsos("en")).sort();
    for (const l of LOCALES) expect(paths(wsos(l)).sort()).toEqual(expected);
  });

  it("has every key the SOS screens read", () => {
    const keys = usedKeys();
    expect(keys.length).toBeGreaterThan(50);
    for (const l of LOCALES) {
      const tree = wsos(l);
      expect(keys.filter((k) => typeof get(tree, k) !== "string")).toEqual([]);
    }
  });

  it("writes Uzbek with the site's apostrophes (o‘ g‘ and ’), never a straight one", () => {
    const flat = (o: unknown): string[] => (typeof o === "string" ? [o] : o && typeof o === "object" ? Object.values(o).flatMap(flat) : []);
    expect(flat(wsos("uz")).filter((s) => s.includes("'"))).toEqual([]);
  });

  it("tells the advocate about their own reservation, not the client's", () => {
    for (const l of LOCALES) expect(get(wsos(l), "work.holdLeft")).not.toEqual(get(wsos(l), "att.holdLeft"));
  });
});
