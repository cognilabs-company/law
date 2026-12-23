// In-app page moves since the page loaded: "back" has somewhere to go. The
// portal shell counts them, because the agent itself arrives later (its own
// chunk) and would miss a move made before that.
let navs = 0;
let last = "";
const bare = (href: string) => href.replace(/^\/(uz|ru|en)(?=\/|\?|$)/, "") || "/";

export function noteHref(href: string): void {
  const h = bare(href);
  if (last && last !== h) navs += 1;
  last = h;
}

export const canGoBack = (): boolean => navs > 0;
