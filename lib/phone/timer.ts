// A timeout that keeps its pace in a background tab. Browsers slow a hidden
// page's own timers to one a minute, which would hide an incoming call for
// that long; a worker's timers are not slowed.
const SRC = "onmessage=(e)=>{const[i,m]=e.data;setTimeout(()=>postMessage(i),m)}";
let worker: Worker | null | undefined;
let seq = 0;
const waiting = new Map<number, () => void>();

function clock(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    const url = URL.createObjectURL(new Blob([SRC], { type: "text/javascript" }));
    worker = new Worker(url);
    URL.revokeObjectURL(url);
    const fire = (id: number) => {
      const fn = waiting.get(id);
      waiting.delete(id);
      fn?.();
    };
    worker.onmessage = (e: MessageEvent<number>) => fire(e.data);
    // Blocked worker: run what waits now, and use plain timers from here on.
    worker.onerror = () => {
      worker = null;
      [...waiting.keys()].forEach(fire);
    };
  } catch {
    worker = null;
  }
  return worker;
}

export function steadyTimeout(fn: () => void, ms: number): () => void {
  const w = clock();
  if (!w) {
    const id = setTimeout(fn, ms);
    return () => clearTimeout(id);
  }
  const id = ++seq;
  waiting.set(id, fn);
  w.postMessage([id, ms]);
  return () => void waiting.delete(id);
}
