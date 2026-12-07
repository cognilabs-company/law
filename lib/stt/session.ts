"use client";
// One live dictation: the microphone, cut into 100 ms PCM16 frames at 16 kHz,
// streamed to /ws/stt/stream while the user holds the button (kd3 contract).
//
//   open()   socket + microphone together; frames captured before the server
//            says "ready" are kept (a few seconds' worth) and sent right after
//            it, so the first word is not lost to the handshake
//   end()    the last partial frame, then {"type":"end"}; resolves with the
//            final text (or the last live draft if the final never comes)
//   cancel() {"type":"cancel"}, nothing is kept
//
// Every way out releases the microphone, so the tab's recording light never
// stays on.
import { PcmFramer } from "./pcm";
import { parseSttMessage, startFrame, sttSocketUrl, type SttMessage, type SttVariant } from "./protocol";

export type SttFailure = { code: string; retryAfter: number };
export type SttCallbacks = {
  onReady?: (variant: SttVariant | null) => void;
  onPartial?: (text: string, stable: string) => void;
  // A fatal problem: the socket closed early or the server refused. The words
  // heard so far are still in the last partial.
  onFail?: (f: SttFailure) => void;
  // The server stopped the session on its own (max_duration) and sent the final.
  onServerStop?: (text: string, reason: string) => void;
};

const PRE_READY_FRAMES = 50; // 5 s
const FINAL_WAIT_MS = 8000;
const PING_MS = 15_000;

export function canDictate(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as unknown as { AudioContext?: unknown; webkitAudioContext?: unknown };
  return !!navigator.mediaDevices?.getUserMedia && !!(w.AudioContext || w.webkitAudioContext) && typeof WebSocket !== "undefined";
}

// The worklet that hands raw microphone samples to the page. Loaded from a
// blob, so there is no extra file to serve.
const WORKLET = `class P extends AudioWorkletProcessor{process(i){const c=i[0]&&i[0][0];if(c)this.port.postMessage(c.slice(0));return true}}registerProcessor("stt-tap",P)`;

export class SttSession {
  private ws: WebSocket | null = null;
  private ac: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private node: AudioNode | null = null;
  private meter: AnalyserNode | null = null;
  private framer: PcmFramer | null = null;
  private queue: ArrayBuffer[] = [];
  private ready = false;
  private ending = false;
  private done = false;
  private draft = "";
  private ping: ReturnType<typeof setInterval> | null = null;
  private finish: ((text: string) => void) | null = null;
  private ended: Promise<string> | null = null;
  private finishTimer: ReturnType<typeof setTimeout> | null = null;
  private startedAt = 0;
  micOn = false;

  constructor(
    private readonly token: string,
    private readonly cb: SttCallbacks,
    private readonly variant?: SttVariant,
  ) {}

  // The audio context is made here, synchronously, so it is created inside
  // the user's gesture (Safari keeps it suspended otherwise).
  prime(): void {
    if (this.ac) return;
    const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
    const Ctx = w.AudioContext || w.webkitAudioContext;
    if (!Ctx) return;
    try {
      this.ac = new Ctx();
      if (this.ac.state === "suspended") void this.ac.resume().catch(() => {});
    } catch {
      this.ac = null;
    }
  }

  get elapsedMs(): number {
    return this.startedAt ? Date.now() - this.startedAt : 0;
  }
  get text(): string {
    return this.draft;
  }

  // Resolves once the microphone is open; throws "mic" when it is refused and
  // "socket" when the socket cannot even be made.
  async open(): Promise<void> {
    this.prime();
    this.connect();
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch {
      this.teardown();
      throw new Error("mic");
    }
    // Released or cancelled while the permission prompt was up.
    if (this.done || this.ending) {
      for (const t of stream.getTracks()) t.stop();
      return;
    }
    this.stream = stream;
    const ac = this.ac;
    if (!ac) {
      this.teardown();
      throw new Error("mic");
    }
    if (ac.state === "suspended") await ac.resume().catch(() => {});
    this.framer = new PcmFramer(ac.sampleRate);
    const src = ac.createMediaStreamSource(stream);
    this.meter = ac.createAnalyser();
    this.meter.fftSize = 1024;
    src.connect(this.meter);
    const take = (samples: Float32Array) => {
      if (this.done || this.ending || !this.framer) return;
      for (const f of this.framer.push(samples)) this.send(f);
    };
    let node: AudioNode | null = null;
    if (ac.audioWorklet && typeof AudioWorkletNode !== "undefined") {
      const url = URL.createObjectURL(new Blob([WORKLET], { type: "application/javascript" }));
      try {
        await ac.audioWorklet.addModule(url);
        const w = new AudioWorkletNode(ac, "stt-tap", { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: "explicit" });
        w.port.onmessage = (e: MessageEvent<Float32Array>) => take(e.data);
        node = w;
      } catch {
        node = null;
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    if (!node) {
      // Older Safari: no worklets. The deprecated processor still works there.
      const sp = ac.createScriptProcessor(4096, 1, 1);
      sp.onaudioprocess = (e) => take(e.inputBuffer.getChannelData(0));
      node = sp;
    }
    if (this.done || this.ending) {
      this.stopMic();
      return;
    }
    src.connect(node);
    // A processor only runs while connected to the output; a muted gain keeps
    // the microphone out of the speakers.
    const mute = ac.createGain();
    mute.gain.value = 0;
    node.connect(mute).connect(ac.destination);
    this.node = node;
    this.micOn = true;
    this.startedAt = Date.now();
  }

  analyser(): AnalyserNode | null {
    return this.meter;
  }

  // Stops listening and waits for the server's final text.
  end(): Promise<string> {
    if (this.ended) return this.ended;
    if (this.done) return Promise.resolve(this.draft);
    this.ending = true;
    const tail = this.framer?.flush();
    if (tail) this.send(tail);
    this.stopMic();
    return (this.ended = new Promise((resolve) => {
      this.finish = resolve;
      // Nothing was ever heard, or the server never answered: keep the draft.
      if (!this.ws || this.ws.readyState === WebSocket.CLOSED || this.ws.readyState === WebSocket.CLOSING) {
        this.close(this.draft);
        return;
      }
      if (this.ready) this.raw(JSON.stringify({ type: "end" }));
      this.finishTimer = setTimeout(() => this.close(this.draft), FINAL_WAIT_MS);
    }));
  }

  cancel(): void {
    if (this.done) return;
    this.raw(JSON.stringify({ type: "cancel" }));
    this.draft = "";
    this.close("");
  }

  private connect() {
    let ws: WebSocket;
    try {
      ws = new WebSocket(sttSocketUrl(this.token));
    } catch {
      queueMicrotask(() => this.fail("socket", 0));
      return;
    }
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    ws.onopen = () => {
      if (this.done) return;
      ws.send(startFrame(this.variant));
      this.ping = setInterval(() => this.raw(JSON.stringify({ type: "ping" })), PING_MS);
    };
    ws.onmessage = (e) => {
      if (typeof e.data !== "string") return;
      const m = parseSttMessage(e.data);
      if (m) this.handle(m);
    };
    ws.onerror = () => undefined;
    ws.onclose = () => {
      if (this.done) return;
      if (this.ending) this.close(this.draft);
      else this.fail("socket", 0);
    };
  }

  private handle(m: SttMessage) {
    if (this.done) return;
    switch (m.type) {
      case "ready": {
        this.ready = true;
        for (const f of this.queue.splice(0)) this.raw(f);
        this.cb.onReady?.(m.variant);
        if (this.ending) this.raw(JSON.stringify({ type: "end" }));
        return;
      }
      case "partial":
        this.draft = m.text;
        this.cb.onPartial?.(m.text, m.stable);
        return;
      case "final":
        this.draft = m.text;
        if (this.ending) this.close(m.text);
        // The server ended it (max_duration): the final still counts.
        else {
          this.cb.onServerStop?.(m.text, "max_duration");
          this.close(m.text);
        }
        return;
      case "closed":
        if (this.ending) this.close(this.draft);
        else if (m.reason === "max_duration" || m.reason === "stop") {
          this.cb.onServerStop?.(this.draft, m.reason);
          this.close(this.draft);
        } else this.fail("stt_unavailable", 0);
        return;
      case "error":
        if (m.fatal) this.fail(m.code, m.retryAfter);
        return;
      case "pong":
        return;
    }
  }

  private send(frame: ArrayBuffer) {
    if (this.ready) this.raw(frame);
    else {
      this.queue.push(frame);
      if (this.queue.length > PRE_READY_FRAMES) this.queue.shift();
    }
  }

  private raw(data: string | ArrayBuffer) {
    const ws = this.ws;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(data);
      } catch {
        /* the close handler reports it */
      }
    }
  }

  private fail(code: string, retryAfter: number) {
    if (this.done) return;
    const cb = this.cb.onFail;
    this.close(this.draft);
    cb?.({ code, retryAfter });
  }

  private close(text: string) {
    if (this.done) return;
    this.done = true;
    if (this.finishTimer) clearTimeout(this.finishTimer);
    this.teardown();
    const f = this.finish;
    this.finish = null;
    f?.(text);
  }

  private stopMic() {
    this.micOn = false;
    try {
      this.node?.disconnect();
    } catch {
      /* already gone */
    }
    this.node = null;
    for (const t of this.stream?.getTracks() ?? []) t.stop();
    this.stream = null;
  }

  private teardown() {
    this.done = true;
    if (this.ping) clearInterval(this.ping);
    this.ping = null;
    this.stopMic();
    this.meter = null;
    const ac = this.ac;
    this.ac = null;
    if (ac && ac.state !== "closed") void ac.close().catch(() => {});
    const ws = this.ws;
    this.ws = null;
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
      try {
        ws.close(1000);
      } catch {
        /* nothing to close */
      }
    }
    this.queue = [];
  }
}
