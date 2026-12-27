"use client";

import { prettyLine, telHref } from "@/lib/supportLine";
import { useServiceOptions } from "@/lib/useServiceOptions";

// The number to call from SOS and from urgent AI results: the help centre's
// own line, which the administrator can change (GET /service-options). It is
// there from the first paint, before that request answers and when it fails.
export function useHotline(): { hotline: string; hotlineTel: string } {
  const { options } = useServiceOptions();
  return { hotline: prettyLine(options.phone), hotlineTel: telHref(options.phone) };
}
