import { beforeEach, describe, expect, it } from "vitest";
import { executeRender, formOf, hrefOf, isHere, resetExecuted, type ExecDeps } from "@/lib/agent/executor";
import { normRenders } from "@/lib/agent/api";
import type { AgentRender, TourStep } from "@/lib/agent/types";

// LexGo Agent web guide §I.2: ui_render.web runs in order, never twice for
// the same run, reports only failures, and never saves anything.

type Log = string[];

function fakeDeps(o: { here?: string; targets?: string[]; fields?: string[]; modals?: string[]; navOk?: boolean; back?: boolean; denied?: RegExp } = {}) {
  const log: Log = [];
  const reports: { key: string; code: string }[] = [];
  let here = o.here ?? "/portal/advocate";
  let history = 1;
  const targets = new Set(o.targets ?? []);
  const deps: ExecDeps = {
    role: "advocate",
    resolveHref: (raw) => (o.denied?.test(raw) ? "" : raw),
    here: () => here,
    navigate: async (href) => {
      log.push(`navigate ${href}`);
      if (o.navOk === false) return false;
      here = href;
      history++;
      return true;
    },
    back: async () => {
      log.push("back");
      here = "/portal/advocate/previous";
      return true;
    },
    canGoBack: () => o.back ?? history > 1,
    reveal: async (id) => {
      log.push(`reveal ${id}`);
    },
    waitTarget: async (id) => targets.has(id),
    highlight: (id, ms) => log.push(`highlight ${id} ${ms}`),
    focusInput: (id) => {
      log.push(`focusInput ${id}`);
      return targets.has(id);
    },
    openModal: async (id) => {
      log.push(`openModal ${id}`);
      return (o.modals ?? []).includes(id);
    },
    fill: async (fields) => {
      const ok = Object.keys(fields).filter((k) => (o.fields ?? []).includes(k));
      log.push(`fill ${ok.join(",")}`);
      return ok;
    },
    prefilled: (form, fields) => log.push(`prefilled ${form} ${fields.length}`),
    tour: (steps: TourStep[]) => log.push(`tour ${steps.length}`),
    toast: (text, missing) => log.push(`toast ${missing ? "!" : ""}${text}`),
    report: (key, code) => reports.push({ key, code }),
  };
  return { deps, log, reports };
}

const r = (raw: unknown[]): AgentRender[] => normRenders(raw, "uz");

beforeEach(() => resetExecuted());

describe("agent executor", () => {
  it("navigates first, then highlights; the navigate's own focus is not doubled", async () => {
    const { deps, log, reports } = fakeDeps({ targets: ["advocate.marketplace-orders.item.o1"] });
    const sum = await executeRender(
      "run1",
      r([
        { id: "a1", type: "navigate", href: "/portal/advocate/marketplace-orders?date=today&focus=o1" },
        { id: "a2", type: "highlight", target: "advocate.marketplace-orders.item.o1" },
      ]),
      deps,
      "Ekranda topilmadi",
    );
    expect(log).toEqual(["navigate /portal/advocate/marketplace-orders?date=today&focus=o1", "reveal advocate.marketplace-orders.item.o1", "highlight advocate.marketplace-orders.item.o1 2500"]);
    expect(sum.ran).toEqual(["a1", "a2"]);
    expect(reports).toEqual([]);
  });

  it("a navigate carrying focus highlights that item by itself", async () => {
    const { deps, log } = fakeDeps({ targets: ["advocate.tasks.item.t1"] });
    await executeRender("run1", r([{ id: "a1", type: "navigate", href: "/portal/advocate/tasks?focus=t1" }]), deps, "x");
    expect(log).toContain("highlight advocate.tasks.item.t1 2500");
  });

  it("builds the href from screen + params when no href came; apply_filter keeps the screen", () => {
    const [a] = r([{ id: "a1", type: "navigate", screen: "files", params: { folder: "f1", file: "fl1", junk: "1" } }]);
    expect(hrefOf(a, "advocate", "/portal/advocate")).toBe("/portal/advocate/files?folder=f1&file=fl1");
    const [f] = r([{ id: "a2", type: "apply_filter", params: { status: "active" } }]);
    expect(hrefOf(f, "advocate", "/portal/advocate/marketplace-orders?q=x")).toBe("/portal/advocate/marketplace-orders?q=x&status=active");
    expect(hrefOf(r([{ id: "a3", type: "navigate", screen: "results" }])[0], "lawyer", "/")).toBe("");
  });

  it("does not navigate to where the lawyer already is", async () => {
    const { deps, log } = fakeDeps({ here: "/portal/advocate/tasks?status=doing&q=x" });
    await executeRender("run1", r([{ id: "a1", type: "navigate", href: "/portal/advocate/tasks?q=x&status=doing" }]), deps, "x");
    expect(log.filter((l) => l.startsWith("navigate"))).toEqual([]);
    expect(isHere("/a?x=1&y=2", "/a/?y=2&x=1")).toBe(true);
    expect(isHere("/a?x=1", "/a")).toBe(false);
  });

  it("never runs the same action of the same run twice (SSE reconnect, voice replay)", async () => {
    const { deps, log } = fakeDeps({ targets: ["advocate.tasks.item.t1"] });
    const list = r([{ id: "a1", action_id: "a1", type: "highlight", target: "advocate.tasks.item.t1" }]);
    await executeRender("run1", list, deps, "x");
    const again = await executeRender("run1", list, deps, "x");
    expect(log.filter((l) => l.startsWith("highlight"))).toHaveLength(1);
    expect(again.skipped).toEqual(["a1"]);
    await executeRender("run2", list, deps, "x");
    expect(log.filter((l) => l.startsWith("highlight"))).toHaveLength(2);
  });

  it("reports failures only, under the canonical action id, and shows «Ekranda topilmadi»", async () => {
    const { deps, log, reports } = fakeDeps();
    await executeRender("run1", r([{ id: "w7", action_id: "a2", type: "focus", target: "advocate.files.item.nope" }]), deps, "Ekranda topilmadi");
    expect(reports).toEqual([{ key: "a2", code: "target_not_found" }]);
    expect(log).toContain("toast !Ekranda topilmadi");
  });

  it("a hidden or unknown screen fails as forbidden / screen_not_found and stops the run", async () => {
    const denied = fakeDeps({ denied: /promotion/ });
    await executeRender("run1", r([{ id: "a1", type: "navigate", href: "/portal/advocate/promotion" }, { id: "a2", type: "toast", text: "hi" }]), denied.deps, "x");
    expect(denied.reports).toEqual([{ key: "a1", code: "forbidden" }]);
    expect(denied.log).toEqual([]);
    const none = fakeDeps();
    await executeRender("run2", r([{ id: "a1", type: "navigate", screen: "results" }]), none.deps, "x");
    expect(none.reports).toEqual([{ key: "a1", code: "screen_not_found" }]);
    const slow = fakeDeps({ navOk: false });
    await executeRender("run3", r([{ id: "a1", type: "navigate", href: "/portal/advocate/files" }, { id: "a2", type: "highlight", target: "x.y" }]), slow.deps, "x");
    expect(slow.reports).toEqual([{ key: "a1", code: "timeout" }]);
  });

  it("history_back goes back, or fails when there is nowhere to go", async () => {
    const ok = fakeDeps({ back: true });
    await executeRender("run1", r([{ id: "a1", type: "navigate", action: "history_back" }]), ok.deps, "x");
    expect(ok.log).toEqual(["back"]);
    const no = fakeDeps({ back: false });
    await executeRender("run2", r([{ id: "a1", type: "back" }]), no.deps, "x");
    expect(no.log).toEqual([]);
    expect(no.reports).toEqual([{ key: "a1", code: "screen_not_found" }]);
  });

  it("prefill opens the form, fills it, points at Save — and never submits", async () => {
    const { deps, log, reports } = fakeDeps({ modals: ["advocate.tasks.add"], fields: ["advocate.tasks.form.title", "advocate.tasks.form.due"] });
    await executeRender(
      "run1",
      r([
        { id: "a1", type: "open_modal", modal: "advocate.tasks.add" },
        { id: "a2", type: "fill_form", requires_confirmation: true, payload: { persist: false }, fields: { "advocate.tasks.form.title": "Hujjat", "advocate.tasks.form.due": "2026-12-08", "advocate.tasks.form.password": "x" } },
      ]),
      deps,
      "x",
    );
    expect(log).toEqual(["openModal advocate.tasks.add", "fill advocate.tasks.form.title,advocate.tasks.form.due", "prefilled advocate.tasks.form 2"]);
    expect(log.some((l) => /submit|click|save/i.test(l))).toBe(false);
    expect(reports).toEqual([]);
    expect(formOf("advocate.tasks.form.title")).toBe("advocate.tasks.form");
  });

  it("a prefill with nothing to fill is a failure, not a save", async () => {
    const { deps, reports } = fakeDeps();
    await executeRender("run1", r([{ id: "a1", type: "prefill", modal: "advocate.tasks.add", fields: { a: "b" } }]), deps, "x");
    expect(reports).toEqual([{ key: "a1", code: "target_not_found" }]);
  });

  it("tours, toasts, focus_input and chat-only actions", async () => {
    const { deps, log, reports } = fakeDeps({ targets: ["advocate.files.search.input"] });
    await executeRender(
      "run1",
      r([
        { id: "a1", type: "show_steps", steps: [{ screen: "tasks", target: "advocate.tasks.add", text: { uz: "Shu tugma", ru: "Эта кнопка" } }, { target: "x.y", text: "Ikkinchi" }] },
        { id: "a2", type: "toast", text: "Tayyor" },
        { id: "a3", type: "focus_input", target: "advocate.files.search.input" },
        { id: "a4", type: "show_results", items: [{ type: "task", id: "t1", title: "T" }] },
        { id: "a5", type: "confirm_ui", text: "Ekranda ochaymi?" },
        { id: "a6", type: "teleport" },
        { id: "a7", type: "tour", steps: [] },
      ]),
      deps,
      "x",
    );
    expect(log).toEqual(["tour 2", "toast Tayyor", "focusInput advocate.files.search.input"]);
    expect(reports).toEqual([
      { key: "a6", code: "unsupported" },
      { key: "a7", code: "unsupported" },
    ]);
  });

  it("an order missing from the list may sit in the new-requests strip", async () => {
    const { deps, log, reports } = fakeDeps({ targets: ["advocate.marketplace-orders.new.o9"] });
    await executeRender("run1", r([{ id: "a1", type: "highlight", target: "advocate.marketplace-orders.item.o9" }]), deps, "x");
    expect(log).toContain("highlight advocate.marketplace-orders.new.o9 2500");
    expect(reports).toEqual([]);
  });
});
