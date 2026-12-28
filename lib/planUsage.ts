// A limited plan feature was just used (or refused): every counter on screen
// reads the backend's numbers again. Nothing is counted in the browser.
export const PLAN_USAGE_EVENT = "lexgo:plan-usage";
export function planUsageChanged(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(PLAN_USAGE_EVENT));
}
