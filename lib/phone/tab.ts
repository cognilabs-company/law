// One open tab holds the phone (contract 2026-12-17 §3): two would ring
// twice and overwrite each other's presence. A Web Lock picks the tab and
// passes the phone on when that tab closes.
export type TabHold = { take: () => void; release: () => void };

export function holdTab(name: string, on: { held: () => void; lost: () => void }): TabHold {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (!locks) {
    on.held();
    return { take: () => undefined, release: () => undefined };
  }
  let released = false;
  let letGo: (() => void) | null = null;
  let queued: AbortController | null = null;
  const hold = () => {
    if (released) return undefined;
    queued = null;
    on.held();
    return new Promise<void>((done) => (letGo = done));
  };
  const wait = () => {
    if (released) return;
    const ctl = (queued = new AbortController());
    locks.request(name, { signal: ctl.signal }, hold).catch(() => {
      // Aborted before it was granted, or taken over by another tab.
      if (released || ctl.signal.aborted) return;
      letGo = null;
      on.lost();
      wait();
    });
  };
  wait();
  return {
    take: () => {
      if (released || letGo) return;
      queued?.abort();
      locks.request(name, { steal: true }, hold).catch(() => {
        if (released) return;
        letGo = null;
        on.lost();
        wait();
      });
    },
    release: () => {
      released = true;
      queued?.abort();
      letGo?.();
    },
  };
}
