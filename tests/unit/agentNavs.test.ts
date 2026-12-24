import { expect, it } from "vitest";
import { canGoBack, noteHref } from "@/lib/agent/navs";

it("counts page moves, not a repeat, a reload or a language switch", () => {
  noteHref("/portal/advocate/tasks");
  noteHref("/portal/advocate/tasks");
  noteHref("/ru/portal/advocate/tasks");
  expect(canGoBack()).toBe(false);
  noteHref("/portal/advocate/files");
  expect(canGoBack()).toBe(true);
});
