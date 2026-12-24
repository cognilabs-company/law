// Where shapes come from: the worker when it can run, this thread otherwise.
// Every shape is built once per grain count and kept.

import { buildShape, specKey, type Built, type ShapeSpec } from "../shapes/library";
import type { FromWorker, ToWorker } from "./worker";

type Pending = { spec: ShapeSpec; ok: (built: Built) => void; no: (error: Error) => void };

const TEXT_KEEP = 8;
// A worker that has not said it is ready by then (blocked, or its script
// failed without an error event) is dropped: the shapes are built here.
const READY_WAIT_MS = 2000;

export class ShapeSource {
  private worker: Worker | null = null;
  private seq = 0;
  private pending = new Map<number, Pending>();
  private cache = new Map<string, Promise<Built>>();
  private texts: string[] = [];
  private ready = false;
  private waiting: ToWorker[] = [];
  private readyTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(readonly n: number) {
    try {
      const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: "sand-shapes" });
      worker.onmessage = (event: MessageEvent<FromWorker>) => {
        const msg = event.data;
        if ("ready" in msg) {
          this.onReady();
          return;
        }
        const job = this.pending.get(msg.id);
        if (!job) return;
        this.pending.delete(msg.id);
        if ("error" in msg) job.no(new Error(msg.error));
        else job.ok({ data: msg.data, key: msg.key });
      };
      worker.onerror = () => this.dropWorker();
      this.worker = worker;
      this.readyTimer = setTimeout(() => {
        if (!this.ready) this.dropWorker();
      }, READY_WAIT_MS);
    } catch {
      this.worker = null;
    }
  }

  /** The shape, built for this grain count. */
  get(spec: ShapeSpec): Promise<Built> {
    const key = specKey(spec);
    let job = this.cache.get(key);
    if (!job) {
      job = this.build(spec);
      this.cache.set(key, job);
      job.catch(() => this.cache.delete(key));
      if (spec.id === "text") {
        this.texts.push(key);
        while (this.texts.length > TEXT_KEEP) this.cache.delete(this.texts.shift() as string);
      }
    }
    return job;
  }

  dispose(): void {
    clearTimeout(this.readyTimer);
    this.worker?.terminate();
    this.worker = null;
    // The builds still waiting fail, so nobody waits for them forever.
    const jobs = [...this.pending.values()];
    this.pending.clear();
    for (const job of jobs) job.no(new Error("disposed"));
    this.waiting = [];
    this.cache.clear();
  }

  private build(spec: ShapeSpec): Promise<Built> {
    const worker = this.worker;
    if (!worker) return this.local(spec);
    return new Promise<Built>((ok, no) => {
      const id = ++this.seq;
      this.pending.set(id, { spec, ok, no });
      const msg: ToWorker = { id, spec, n: this.n };
      if (this.ready) worker.postMessage(msg);
      else this.waiting.push(msg);
    });
  }

  /** The worker listens now: send what was asked meanwhile. */
  private onReady(): void {
    const worker = this.worker;
    if (this.ready || !worker) return;
    this.ready = true;
    clearTimeout(this.readyTimer);
    for (const msg of this.waiting) worker.postMessage(msg);
    this.waiting = [];
  }

  private local(spec: ShapeSpec): Promise<Built> {
    return new Promise((ok, no) => {
      setTimeout(() => {
        try {
          ok(buildShape(spec, this.n));
        } catch (error) {
          no(error instanceof Error ? error : new Error(String(error)));
        }
      }, 0);
    });
  }

  /** The worker could not start (blocked, unsupported, silent): build here instead. */
  private dropWorker(): void {
    clearTimeout(this.readyTimer);
    this.worker?.terminate();
    this.worker = null;
    this.waiting = [];
    const jobs = [...this.pending.values()];
    this.pending.clear();
    for (const job of jobs) this.local(job.spec).then(job.ok, job.no);
  }
}
