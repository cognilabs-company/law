// Builds sand shapes off the main thread, so scrolling never stutters while
// 100 000+ grains are placed and sorted.

import { buildShape, type ShapeSpec } from "../shapes/library";

export type ToWorker = { id: number; spec: ShapeSpec; n: number };
export type FromWorker =
  | { ready: true }
  | { id: number; data: Float32Array; key: Float32Array }
  | { id: number; error: string };

type Scope = {
  postMessage(message: FromWorker, transfer?: Transferable[]): void;
  addEventListener(type: "message", listener: (event: MessageEvent<ToWorker>) => void): void;
};

const scope = self as unknown as Scope;

scope.addEventListener("message", (event) => {
  const { id, spec, n } = event.data;
  try {
    const { data, key } = buildShape(spec, n);
    scope.postMessage({ id, data, key }, [data.buffer, key.buffer]);
  } catch (error) {
    scope.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
});

// The bundler starts this module from a small loader, so the page could post
// a request before the listener above existed, and that request would be lost.
// The page waits for this word before it sends anything.
scope.postMessage({ ready: true });
