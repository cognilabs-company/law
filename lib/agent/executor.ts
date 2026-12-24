// Runs `ui_render.web` (section I.2): in array order, navigation first and
// then what is on the new screen; an action already run for the same run is
// never run again (an SSE replay or a voice repeat); only failures are
// reported back. Nothing here saves anything: a prefill fills the form and
// stops at its Save button.
//
// Pure over an injected `ExecDeps`, so the rules are unit-tested in node;
// the browser side (router, DOM, toasts) lives in components/agent/AgentHost.
import { focusOfHref, screenHref, targetAliases } from "./registry";
import type { AgentRender, AgentRoleTree, TourStep, UiResultCode } from "./types";

export const TARGET_WAIT_MS = 3000;
export const FOCUS_MS = 2500;

export type ExecDeps = {
  role: AgentRoleTree;
  // A locale-neutral href this account may open ("" = it may not).
  resolveHref: (href: string) => string;
  // Path + query of the current page, locale-neutral.
  here: () => string;
  // Pushes the href and resolves once the route arrived (false: it did not
  // within the wait).
  navigate: (href: string) => Promise<boolean>;
  back: () => Promise<boolean>;
  canGoBack: () => boolean;
  // Asks the page to bring the target into the DOM (open a folder, clear a
  // filter that hides it), then waits for it.
  reveal: (id: string) => Promise<void>;
  waitTarget: (id: string, ms: number) => Promise<boolean>;
  highlight: (id: string, ms: number) => void;
  focusInput: (id: string) => boolean;
  openModal: (id: string) => Promise<boolean>;
  // Fills registered fields; never submits. Returns what was filled.
  fill: (fields: Record<string, string>) => Promise<string[]>;
  // The form is filled: show the "check and save" note, focus Save.
  prefilled: (form: string, fields: string[]) => void;
  tour: (steps: TourStep[]) => void;
  toast: (text: string, missing?: boolean) => void;
  report: (actionKey: string, code: UiResultCode) => void;
};

export type ExecSummary = { ran: string[]; failed: { key: string; code: UiResultCode }[]; skipped: string[] };

// Run ids → action keys already executed in this page load.
const done = new Map<string, Set<string>>();

export function resetExecuted(): void {
  done.clear();
}

export function wasRun(runId: string, key: string): boolean {
  return done.get(runId)?.has(key) ?? false;
}

function mark(runId: string, key: string): void {
  let set = done.get(runId);
  if (!set) {
    set = new Set();
    done.set(runId, set);
    // Keep the memory small: the 50 latest runs.
    if (done.size > 50) done.delete(done.keys().next().value as string);
  }
  set.add(key);
}

const FOCUS_TYPES = new Set(["highlight", "focus", "scroll_to", "tooltip", "open_detail"]);
// Rendered inside the chat by the window itself, nothing to do on screen.
const CHAT_TYPES = new Set(["show_card", "show_results", "confirm_ui"]);

function pathAndQuery(href: string): [string, string] {
  const qi = href.indexOf("?");
  const path = (qi >= 0 ? href.slice(0, qi) : href).split("#")[0];
  const query = qi >= 0 ? href.slice(qi + 1).split("#")[0] : "";
  return [path.replace(/\/+$/, "") || "/", query];
}

function sameQuery(a: string, b: string): boolean {
  const x = new URLSearchParams(a);
  const y = new URLSearchParams(b);
  x.sort();
  y.sort();
  return x.toString() === y.toString();
}

export function isHere(href: string, here: string): boolean {
  const [p1, q1] = pathAndQuery(href);
  const [p2, q2] = pathAndQuery(here);
  return p1 === p2 && sameQuery(q1, q2);
}

// The href a navigation asks for: its own href, or the registry screen with
// its params; apply_filter keeps the current screen and swaps the filters.
export function hrefOf(a: AgentRender, role: AgentRoleTree, here: string): string {
  if (a.href) return a.href;
  if (a.screen) return screenHref(a.screen, role, a.params);
  if (a.type === "apply_filter" && Object.keys(a.params).length) {
    const [path, query] = pathAndQuery(here);
    const qs = new URLSearchParams(query);
    for (const [k, v] of Object.entries(a.params)) qs.set(k, v);
    const q = qs.toString();
    return q ? `${path}?${q}` : path;
  }
  return "";
}

async function focusTarget(target: string, deps: ExecDeps): Promise<boolean> {
  for (const id of targetAliases(target)) {
    await deps.reveal(id);
    if (await deps.waitTarget(id, id === target ? TARGET_WAIT_MS : 300)) {
      deps.highlight(id, FOCUS_MS);
      return true;
    }
  }
  return false;
}

export async function executeRender(runId: string, list: AgentRender[], deps: ExecDeps, notFound: string): Promise<ExecSummary> {
  const sum: ExecSummary = { ran: [], failed: [], skipped: [] };
  const fail = (a: AgentRender, code: UiResultCode) => {
    sum.failed.push({ key: a.key, code });
    deps.report(a.key, code);
  };
  // Targets later actions highlight themselves: a navigate's own `focus`
  // parameter is not highlighted twice.
  const explicit = new Set(list.filter((a) => FOCUS_TYPES.has(a.type) && a.target).map((a) => a.target));

  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    const runKey = `${a.key}:${a.id}`;
    if (wasRun(runId, runKey)) {
      sum.skipped.push(a.key);
      continue;
    }
    mark(runId, runKey);

    if (CHAT_TYPES.has(a.type)) {
      sum.ran.push(a.key);
      continue;
    }

    if (a.type === "back" || (a.type === "navigate" && (a.action === "history_back" || a.action === "back"))) {
      if (!deps.canGoBack()) {
        fail(a, "screen_not_found");
        break;
      }
      if (!(await deps.back())) {
        fail(a, "timeout");
        break;
      }
      sum.ran.push(a.key);
      continue;
    }

    if (a.type === "navigate" || a.type === "apply_filter" || (a.type === "open_detail" && !a.target)) {
      const raw = hrefOf(a, deps.role, deps.here());
      if (!raw) {
        fail(a, "screen_not_found");
        break;
      }
      const href = deps.resolveHref(raw);
      if (!href) {
        fail(a, "forbidden");
        break;
      }
      if (!isHere(href, deps.here()) && !(await deps.navigate(href))) {
        fail(a, "timeout");
        break;
      }
      sum.ran.push(a.key);
      const implicit = focusOfHref(href, deps.role);
      if (implicit && !explicit.has(implicit) && !(await focusTarget(implicit, deps))) {
        deps.toast(notFound, true);
        fail(a, "target_not_found");
      }
      continue;
    }

    if (FOCUS_TYPES.has(a.type)) {
      if (!a.target) {
        fail(a, "target_not_found");
        continue;
      }
      if (await focusTarget(a.target, deps)) {
        if (a.type === "tooltip" && a.text) deps.toast(a.text);
        sum.ran.push(a.key);
      } else {
        deps.toast(notFound, true);
        fail(a, "target_not_found");
      }
      continue;
    }

    if (a.type === "focus_input") {
      // The one action allowed to move the keyboard focus (rule 5).
      if (a.target && (await deps.waitTarget(a.target, TARGET_WAIT_MS)) && deps.focusInput(a.target)) sum.ran.push(a.key);
      else fail(a, "target_not_found");
      continue;
    }

    if (a.type === "open_modal") {
      const id = a.modal || a.target;
      if (id && (await deps.openModal(id))) sum.ran.push(a.key);
      else fail(a, "target_not_found");
      continue;
    }

    if (a.type === "fill_form" || a.type === "prefill") {
      if (a.modal && !(await deps.openModal(a.modal))) {
        fail(a, "target_not_found");
        continue;
      }
      const filled = Object.keys(a.fields).length ? await deps.fill(a.fields) : [];
      if (!filled.length) {
        fail(a, "target_not_found");
        continue;
      }
      deps.prefilled(a.form || a.modal || formOf(filled[0]), filled);
      sum.ran.push(a.key);
      continue;
    }

    if (a.type === "show_steps" || a.type === "tour") {
      if (!a.steps.length) {
        fail(a, "unsupported");
        continue;
      }
      deps.tour(a.steps);
      sum.ran.push(a.key);
      continue;
    }

    if (a.type === "toast") {
      if (a.text) deps.toast(a.text);
      sum.ran.push(a.key);
      continue;
    }

    fail(a, "unsupported");
  }
  return sum;
}

// advocate.tasks.form.title → advocate.tasks.form
export function formOf(fieldId: string): string {
  const i = fieldId.lastIndexOf(".");
  return i > 0 ? fieldId.slice(0, i) : fieldId;
}
