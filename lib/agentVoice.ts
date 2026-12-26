// Voice conversation with the lawyer's AI agent (FINAL contract §1, §2, §11;
// protocol details from the 2026-12-06 handoff §8).
//
//   WS /ws/agent/voice?token=…
//   → {"type":"start","language":"uz"[,"call_attempt_id":…]}, then binary
//     PCM16 mono 16 kHz frames of ~100 ms, {"type":"ping"} every 15 s,
//     {"type":"language","language":"ru"} to switch, {"type":"end"} to hang up.
//   ← ready, partial, final, agent_text, tts_start, binary PCM16 (24 kHz unless
//     tts_start says otherwise), tts_end, approval_required, call_summary,
//     language_changed, error. The handoff's names for the same things
//     (transcript, approval_request, app_confirmation_required, state …) are
//     read too.
//
// Barge-in: as soon as the user speaks while the agent talks, local playback
// stops and queued audio is dropped until the next tts_start; the server cuts
// its stream and sends tts_end itself. Echo cancellation and noise
// suppression come from the browser (getUserMedia constraints).
//
// The pure helpers at the top are unit-tested; the class below needs a browser.
import { backendOrigin, refreshAccessToken } from "@/lib/http";
import { getToken } from "@/lib/client";
import { claimMic, releaseMic } from "@/components/thAgent/mic";
import type { VoiceLang } from "@/lib/services/lawyerAgent";

export const MIC_RATE = 16000;
export const FRAME_SAMPLES = 1600; // 100 ms at 16 kHz
export const PING_MS = 15_000;
export const DEFAULT_TTS_RATE = 24000;
const JITTER_S = 0.12;
const SUMMARY_WAIT_MS = 4000;
const RECONNECT_MS = [1000, 2000, 4000, 8000, 16000];

// ── Pure helpers ───────────────────────────────────────────────────────────

// Streaming linear-interpolation resampler (e.g. 48 kHz → 16 kHz) that keeps
// its fractional position between chunks, so frames join without clicks.
export class Downsampler {
  private pos = 0;
  private last = 0;
  constructor(
    private readonly inRate: number,
    private readonly outRate = MIC_RATE,
  ) {}
  push(input: Float32Array): Float32Array {
    const step = this.inRate / this.outRate;
    if (step === 1) return input.slice();
    const out: number[] = [];
    // `pos` is relative to input[0]; index -1 is the last sample of the previous chunk.
    while (this.pos <= input.length - 1) {
      const i = Math.floor(this.pos);
      const f = this.pos - i;
      const a = i < 0 ? this.last : input[i];
      const b = i + 1 < input.length ? input[i + 1] : a;
      out.push(a + (b - a) * f);
      this.pos += step;
    }
    this.pos -= input.length;
    if (input.length) this.last = input[input.length - 1];
    return Float32Array.from(out);
  }
}

export function floatToPcm16(input: Float32Array): Int16Array {
  const out = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const s = Math.max(-1, Math.min(1, input[i]));
    out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
  }
  return out;
}

export function pcm16ToFloat(buf: ArrayBuffer): Float32Array {
  const n = Math.floor(buf.byteLength / 2);
  const view = new DataView(buf, 0, n * 2);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = view.getInt16(i * 2, true) / 0x8000;
  return out;
}

export function rms(x: Float32Array): number {
  if (!x.length) return 0;
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] * x[i];
  return Math.sqrt(s / x.length);
}

// Collects 16 kHz samples into fixed 100 ms frames.
export class FrameBuffer {
  private buf = new Float32Array(0);
  constructor(private readonly size = FRAME_SAMPLES) {}
  push(x: Float32Array): Float32Array[] {
    const joined = new Float32Array(this.buf.length + x.length);
    joined.set(this.buf);
    joined.set(x, this.buf.length);
    const frames: Float32Array[] = [];
    let i = 0;
    for (; i + this.size <= joined.length; i += this.size) frames.push(joined.slice(i, i + this.size));
    this.buf = joined.slice(i);
    return frames;
  }
}

export type VoiceEvent =
  | { kind: "ready"; language: VoiceLang | ""; ttsRate: number }
  | { kind: "partial"; text: string }
  | { kind: "final"; text: string }
  | { kind: "agent"; text: string; tone: "reply" | "error" | "approval" | "briefing" | "callout" }
  | { kind: "tts_start"; rate: number }
  | { kind: "tts_end"; interrupted: boolean; firstAudioMs: number | null; audioMs: number | null }
  | { kind: "approval"; id: string; summary: string; risk: string; actionType: string; voiceAllowed: boolean; appOnly: boolean }
  | { kind: "approval_result"; id: string; status: string }
  | { kind: "summary"; text: string; orderId: string }
  | { kind: "language"; language: VoiceLang }
  | { kind: "state"; state: string }
  | { kind: "callout_result"; intent: string; next: string; orderId: string }
  | { kind: "error"; code: string; fatal: boolean; retryAfter: number | null }
  | { kind: "closed"; reason: string }
  | { kind: "pong" }
  // The agent drives the screen (LexGo Agent web guide §E): sent once per
  // turn, before the answer's audio.
  | { kind: "ui_action"; raw: Record<string, unknown> }
  | { kind: "other"; type: string };

const s = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const lang = (v: unknown): VoiceLang | "" => {
  const x = s(v).toLowerCase();
  return x.startsWith("ru") ? "ru" : x.startsWith("uz") ? "uz" : "";
};

// Codes after which the session must not reconnect by itself.
export const FATAL_CODES = new Set([
  "calls_disabled",
  "agent_kill_switch",
  "kill_switch",
  "agent_daily_token_limit",
  "agent_voice_disabled",
  "agent_core_required",
  "agent_core_disabled",
  "agent_orchestrator_disabled",
  "agent_lawyer_required",
  "origin_not_allowed",
  "session_already_active",
  "unsupported_audio_format",
  "too_many_bad_messages",
  "rate_limited",
  "unauthorized",
]);

export function parseVoiceMessage(raw: string): VoiceEvent | null {
  let o: unknown;
  try {
    o = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!o || typeof o !== "object") return null;
  const d = o as Record<string, unknown>;
  const type = s(d.type || d.event).toLowerCase();
  switch (type) {
    case "ready":
      return { kind: "ready", language: lang(d.language), ttsRate: n((d.tts as Record<string, unknown> | undefined)?.sample_rate) || 0 };
    case "partial":
      return { kind: "partial", text: s(d.text) };
    case "final":
    case "transcript":
      return { kind: "final", text: s(d.text) };
    case "agent_text": {
      const k = s(d.kind);
      const tone = k === "error" ? "error" : /approval/.test(k) ? "approval" : k === "briefing" ? "briefing" : k === "callout" ? "callout" : "reply";
      return { kind: "agent", text: s(d.text), tone };
    }
    case "tts_start":
      return { kind: "tts_start", rate: n(d.sample_rate) || DEFAULT_TTS_RATE };
    case "tts_end":
      return { kind: "tts_end", interrupted: d.interrupted === true, firstAudioMs: n(d.first_audio_ms), audioMs: n(d.audio_ms) };
    case "approval_required":
    case "approval_request":
    case "app_confirmation_required": {
      const risk = s(d.risk).toLowerCase();
      return {
        kind: "approval",
        id: s(d.approval_id || d.id),
        summary: s(d.summary),
        risk,
        actionType: s(d.action_type),
        voiceAllowed: type !== "app_confirmation_required" && d.voice_allowed !== false && risk === "medium",
        appOnly: type === "app_confirmation_required" || risk !== "medium",
      };
    }
    case "approval_result":
      return { kind: "approval_result", id: s(d.approval_id), status: s(d.status).toLowerCase() };
    case "call_summary": {
      const sum = d.summary && typeof d.summary === "object" ? (d.summary as Record<string, unknown>) : null;
      return { kind: "summary", text: s(sum ? sum.text : d.summary) || s(d.text), orderId: s(d.order_id) };
    }
    case "language_changed": {
      const l = lang(d.language);
      return l ? { kind: "language", language: l } : { kind: "other", type };
    }
    case "state":
      return { kind: "state", state: s(d.state) };
    case "callout_result":
      return { kind: "callout_result", intent: s(d.intent), next: s(d.next), orderId: s(d.order_id) };
    case "callout_rejected":
      return { kind: "error", code: s(d.code) || "call_not_active", fatal: false, retryAfter: null };
    case "error": {
      const detail = d.detail && typeof d.detail === "object" ? (d.detail as Record<string, unknown>) : {};
      const code = s(d.code || detail.code || d.message) || "internal_error";
      return { kind: "error", code, fatal: d.fatal === true || FATAL_CODES.has(code), retryAfter: n(d.retry_after) };
    }
    case "closed":
      return { kind: "closed", reason: s(d.reason) };
    case "pong":
      return { kind: "pong" };
    case "ui_action":
      return { kind: "ui_action", raw: d };
    default:
      return { kind: "other", type };
  }
}

// The message key (agentHub.voice.err.*) for an error code.
export function voiceErrorKey(code: string): string {
  if (code === "calls_disabled") return "callsDisabled";
  if (code === "agent_kill_switch" || code === "kill_switch" || /_disabled$|_required$/.test(code)) return "off";
  if (code === "agent_daily_token_limit") return "dailyLimit";
  if (code === "rate_limited" || code === "server_busy" || code === "agent_busy") return "busy";
  if (code === "session_already_active") return "otherSession";
  if (code === "mic_denied") return "mic";
  if (code === "mic_missing") return "micMissing";
  if (code === "unauthorized") return "auth";
  if (/^call_|order_window_closed/.test(code)) return "callGone";
  if (/^stt_/.test(code)) return "stt";
  return "generic";
}

export function voiceSocketUrl(path: string, token: string): string {
  const p = path.startsWith("/") ? path : `/${path}`;
  return `${backendOrigin("ws")}${p}?token=${encodeURIComponent(token)}`;
}

// ── The session (browser only) ─────────────────────────────────────────────
export type VoiceStatus = "idle" | "connecting" | "listening" | "thinking" | "speaking" | "reconnecting" | "ended" | "failed";
export type VoiceLine = { id: number; who: "me" | "agent"; text: string; tone?: string };
export type VoiceSnapshot = {
  status: VoiceStatus;
  language: VoiceLang;
  lines: VoiceLine[];
  partial: string;
  muted: boolean;
  error: string; // agentHub.voice.err.* key
  summary: string;
  approval: { id: string; summary: string; appOnly: boolean } | null;
  orderToConfirm: string;
  level: number; // 0..1 mic level for the meter
};

type Opts = {
  wsPath: string;
  language: VoiceLang;
  callId?: string;
  ttsRate?: number;
  onApproval?: (id: string) => void;
  // The global agent window: `ui` + `ui_context` for `start`, and the
  // screen actions the server sends back (LexGo Agent web guide §E).
  ui?: () => Record<string, unknown> | null;
  onUiAction?: (raw: Record<string, unknown>) => void;
};

const WORKLET = `class P extends AudioWorkletProcessor{process(i){const c=i[0]&&i[0][0];if(c)this.port.postMessage(c.slice(0));return true}}registerProcessor("lexgo-mic",P);`;

export class AgentVoiceSession {
  private ws: WebSocket | null = null;
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private micId: symbol | undefined;
  private node: AudioNode | null = null;
  private src: MediaStreamAudioSourceNode | null = null;
  private down: Downsampler | null = null;
  private frames = new FrameBuffer();
  private ping: ReturnType<typeof setInterval> | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private retries = 0;
  private stopped = false;
  private fatal = false;
  private reauth = false;
  private closing: WebSocket | null = null;
  private reauthed = false;
  private callId: string;
  private ttsRate: number;
  private playing: AudioBufferSourceNode[] = [];
  private playAt = 0;
  private dropAudio = false;
  private loud = 0;
  private seq = 0;
  private listeners = new Set<(s: VoiceSnapshot) => void>();
  snap: VoiceSnapshot;

  constructor(private readonly opts: Opts) {
    this.callId = opts.callId ?? "";
    this.ttsRate = opts.ttsRate || DEFAULT_TTS_RATE;
    this.snap = { status: "idle", language: opts.language, lines: [], partial: "", muted: false, error: "", summary: "", approval: null, orderToConfirm: "", level: 0 };
  }

  subscribe(fn: (s: VoiceSnapshot) => void): () => void {
    this.listeners.add(fn);
    fn(this.snap);
    return () => this.listeners.delete(fn);
  }
  private set(p: Partial<VoiceSnapshot>) {
    this.snap = { ...this.snap, ...p };
    for (const l of this.listeners) l(this.snap);
  }
  private line(who: "me" | "agent", text: string, tone?: string) {
    if (!text.trim()) return;
    this.set({ lines: [...this.snap.lines, { id: ++this.seq, who, text, tone }].slice(-40) });
  }

  // Must be called from a click: the microphone prompt and the AudioContext
  // both need the user's gesture.
  async start(): Promise<void> {
    this.stopped = false;
    this.fatal = false;
    this.set({ status: "connecting", error: "", summary: "", partial: "" });
    // One microphone for every talk with the agent: an interview room or the
    // TH AI Agent chat still holding it ends, and theirs ends this one.
    releaseMic(this.micId);
    this.micId = claimMic(() => this.stop());
    try {
      await this.openMic();
    } catch (e) {
      // Hung up while the browser was still asking for the microphone.
      if (this.stopped) return this.teardownAudio();
      const name = e instanceof Error ? e.name : "";
      this.set({ status: "failed", error: voiceErrorKey(name === "NotFoundError" ? "mic_missing" : "mic_denied") });
      this.teardownAudio();
      return;
    }
    if (this.stopped) return this.teardownAudio();
    this.connect();
  }

  private async openMic() {
    if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error("no mic"), { name: "NotFoundError" });
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    if (this.stopped) return; // start() turns the microphone off again
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AC();
    if (this.ctx.state === "suspended") await this.ctx.resume().catch(() => undefined);
    this.down = new Downsampler(this.ctx.sampleRate, MIC_RATE);
    this.src = this.ctx.createMediaStreamSource(this.stream);
    const onChunk = (c: Float32Array) => this.onMic(c);
    let node: AudioNode | null = null;
    if (this.ctx.audioWorklet) {
      try {
        const url = URL.createObjectURL(new Blob([WORKLET], { type: "application/javascript" }));
        await this.ctx.audioWorklet.addModule(url);
        URL.revokeObjectURL(url);
        const w = new AudioWorkletNode(this.ctx, "lexgo-mic");
        w.port.onmessage = (e: MessageEvent<Float32Array>) => onChunk(e.data);
        node = w;
      } catch {
        node = null;
      }
    }
    if (!node) {
      // Older browsers / a CSP that refuses blob: worklets.
      const sp = this.ctx.createScriptProcessor(2048, 1, 1);
      sp.onaudioprocess = (e) => onChunk(e.inputBuffer.getChannelData(0).slice(0));
      node = sp;
    }
    this.src.connect(node);
    // A silent sink keeps the graph pulling without echoing the mic.
    const mute = this.ctx.createGain();
    mute.gain.value = 0;
    node.connect(mute).connect(this.ctx.destination);
    this.node = node;
  }

  private onMic(chunk: Float32Array) {
    if (!this.down) return;
    const x = this.down.push(chunk);
    for (const f of this.frames.push(x)) {
      const level = rms(f);
      // Local barge-in: two loud frames in a row while the agent talks.
      if (this.playing.length && !this.snap.muted) {
        this.loud = level > 0.035 ? this.loud + 1 : 0;
        if (this.loud >= 2) this.bargeIn();
      } else this.loud = 0;
      if (Math.abs(level - this.snap.level) > 0.01) this.set({ level: Math.min(1, level * 6) });
      if (this.snap.muted || !this.ws || this.ws.readyState !== WebSocket.OPEN || this.snap.status === "connecting" || this.snap.status === "reconnecting") continue;
      try {
        this.ws.send(floatToPcm16(f).buffer);
      } catch {
        /* the close handler takes over */
      }
    }
  }

  private connect() {
    const token = getToken();
    if (!token) {
      this.set({ status: "failed", error: voiceErrorKey("unauthorized") });
      this.teardownAudio();
      return;
    }
    let sock: WebSocket;
    try {
      sock = new WebSocket(voiceSocketUrl(this.opts.wsPath, token));
    } catch {
      this.scheduleReconnect();
      return;
    }
    sock.binaryType = "arraybuffer";
    this.ws = sock;
    sock.onopen = () => {
      if (this.ws !== sock) return;
      const start: Record<string, unknown> = { type: "start", language: this.snap.language, format: "pcm_s16le", sample_rate: MIC_RATE, channels: 1, ...(this.opts.ui?.() ?? {}) };
      if (this.callId) start.call_attempt_id = this.callId;
      sock.send(JSON.stringify(start));
      clearInterval(this.ping);
      this.ping = setInterval(() => {
        if (sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify({ type: "ping" }));
      }, PING_MS);
    };
    sock.onmessage = (e) => {
      if (this.ws !== sock) {
        // After hang-up only the conversation's summary is still wanted.
        if (sock === this.closing && typeof e.data === "string") {
          const ev = parseVoiceMessage(e.data);
          if (ev?.kind === "summary") this.onEvent(ev);
        }
        return;
      }
      if (typeof e.data === "string") this.onEvent(parseVoiceMessage(e.data));
      else if (e.data instanceof ArrayBuffer) this.onAudio(e.data);
    };
    sock.onclose = (e) => {
      if (this.ws !== sock) return;
      this.ws = null;
      clearInterval(this.ping);
      this.flushPlayback();
      if (this.reauth && !this.stopped) {
        this.reauth = false;
        this.callId = "";
        this.set({ status: "reconnecting", partial: "" });
        void refreshAccessToken().then((tok) => {
          if (this.stopped) return;
          if (tok) this.connect();
          else {
            this.set({ status: "failed", error: voiceErrorKey("unauthorized") });
            this.teardownAudio();
          }
        });
        return;
      }
      if (this.stopped || this.fatal || e.code === 1000 || e.code === 1003 || e.code === 1008 || e.code === 1009) {
        if (this.snap.status !== "failed") this.set({ status: "ended", partial: "" });
        this.teardownAudio();
        return;
      }
      this.scheduleReconnect();
    };
    sock.onerror = () => {
      /* onclose follows */
    };
  }

  private scheduleReconnect() {
    if (this.retries >= RECONNECT_MS.length) {
      this.set({ status: "failed", error: "lost" });
      this.teardownAudio();
      return;
    }
    // A ring can only be answered once: a reconnect is a plain session.
    this.callId = "";
    this.set({ status: "reconnecting", partial: "" });
    const wait = RECONNECT_MS[this.retries++] + Math.random() * 300;
    this.retryTimer = setTimeout(() => {
      if (!this.stopped) this.connect();
    }, wait);
  }

  private onEvent(ev: VoiceEvent | null) {
    if (!ev) return;
    switch (ev.kind) {
      case "ready":
        this.retries = 0;
        if (ev.ttsRate) this.ttsRate = ev.ttsRate;
        this.set({ status: "listening", language: ev.language || this.snap.language, error: "" });
        break;
      case "partial":
        this.set({ partial: ev.text });
        break;
      case "final":
        this.line("me", ev.text);
        this.set({ partial: "", status: this.snap.status === "listening" ? "thinking" : this.snap.status });
        break;
      case "agent":
        this.line("agent", ev.text, ev.tone);
        if (this.snap.status === "thinking") this.set({ status: "listening" });
        break;
      case "tts_start":
        this.dropAudio = false;
        this.ttsRate = ev.rate || this.ttsRate;
        this.set({ status: "speaking" });
        break;
      case "tts_end":
        if (ev.interrupted) this.flushPlayback();
        if (this.snap.status === "speaking") this.set({ status: "listening" });
        break;
      case "approval":
        if (ev.id) {
          this.set({ approval: { id: ev.id, summary: ev.summary, appOnly: ev.appOnly } });
          this.opts.onApproval?.(ev.id);
        }
        break;
      case "approval_result":
        if (this.snap.approval?.id === ev.id && ev.status !== "deferred") this.set({ approval: null });
        this.opts.onApproval?.(ev.id);
        break;
      case "summary":
        this.set({ summary: ev.text });
        break;
      case "language":
        this.set({ language: ev.language });
        break;
      case "state":
        if (ev.state === "thinking" || ev.state === "listening" || ev.state === "speaking") this.set({ status: ev.state });
        break;
      case "callout_result":
        if (ev.next === "confirm_in_app" && ev.orderId) this.set({ orderToConfirm: ev.orderId });
        break;
      case "ui_action":
        this.opts.onUiAction?.(ev.raw);
        break;
      case "error":
        // ui_invalid, ui_context_invalid, ui_result_invalid,
        // ui_action_not_found: soft, the conversation goes on.
        if (/^ui_/.test(ev.code)) break;
        if (ev.code === "unauthorized" && !this.reauthed) {
          // The token ran out mid-session: the server closes; the close
          // handler refreshes the token once and comes back.
          this.reauthed = true;
          this.reauth = true;
          return;
        }
        if (ev.fatal) {
          this.fatal = true;
          this.set({ status: "failed", error: voiceErrorKey(ev.code) });
        } else this.set({ error: voiceErrorKey(ev.code) });
        break;
      case "closed":
        this.stopped = true;
        break;
      default:
        break;
    }
  }

  private onAudio(buf: ArrayBuffer) {
    if (this.dropAudio || !this.ctx) return;
    const pcm = pcm16ToFloat(buf);
    if (!pcm.length) return;
    const b = this.ctx.createBuffer(1, pcm.length, this.ttsRate);
    b.copyToChannel(pcm as Float32Array<ArrayBuffer>, 0);
    const node = this.ctx.createBufferSource();
    node.buffer = b;
    node.connect(this.ctx.destination);
    const now = this.ctx.currentTime;
    if (this.playAt < now) this.playAt = now + JITTER_S;
    node.start(this.playAt);
    this.playAt += b.duration;
    this.playing.push(node);
    node.onended = () => {
      this.playing = this.playing.filter((x) => x !== node);
    };
  }

  private flushPlayback() {
    for (const p of this.playing) {
      try {
        p.stop();
      } catch {
        /* not started yet */
      }
    }
    this.playing = [];
    this.playAt = 0;
  }

  private bargeIn() {
    this.loud = 0;
    this.flushPlayback();
    this.dropAudio = true;
    if (this.snap.status === "speaking") this.set({ status: "listening" });
  }

  setMuted(muted: boolean) {
    this.set({ muted });
  }

  setLanguage(l: VoiceLang) {
    if (l === this.snap.language) return;
    this.set({ language: l });
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ type: "language", language: l }));
  }

  clearApproval() {
    this.set({ approval: null });
  }

  private sendJson(o: Record<string, unknown>): boolean {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    const text = JSON.stringify(o);
    // The server's control message limit is 8 KB.
    if (text.length > 8000) return false;
    try {
      ws.send(text);
      return true;
    } catch {
      return false;
    }
  }

  // The visible screen or selection changed (§E).
  sendUiContext(ctx: Record<string, unknown>): boolean {
    return this.sendJson({ type: "ui_context", ...ctx });
  }

  // Only failures are reported; the agent speaks the follow-up note.
  sendUiResult(actionId: string, status: "ok" | "failed", code = ""): boolean {
    return this.sendJson(code ? { type: "ui_result", action_id: actionId, status, code } : { type: "ui_result", action_id: actionId, status });
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    clearInterval(this.ping);
    const sock = this.ws;
    this.ws = null;
    if (sock) {
      try {
        if (sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify({ type: "end" }));
      } catch {
        /* closing anyway */
      }
      // The server may answer "end" with call_summary; it gets a few seconds
      // before the socket is closed from this side.
      this.closing = sock;
      setTimeout(() => {
        if (this.closing === sock) this.closing = null;
        try {
          sock.close(1000, "end");
        } catch {
          /* already closed */
        }
      }, SUMMARY_WAIT_MS);
    }
    this.flushPlayback();
    this.teardownAudio();
    if (this.snap.status !== "failed") this.set({ status: "ended", partial: "", level: 0 });
  }

  private teardownAudio() {
    releaseMic(this.micId);
    this.micId = undefined;
    try {
      this.src?.disconnect();
      this.node?.disconnect();
    } catch {
      /* already gone */
    }
    this.src = null;
    this.node = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
    this.down = null;
    this.frames = new FrameBuffer();
  }
}

// Asks for the microphone once (from a click) so the first agent call does
// not stop at the browser prompt; the stream is released right away.
export async function primeMicrophone(): Promise<boolean> {
  try {
    const st = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    st.getTracks().forEach((t) => t.stop());
    return true;
  } catch {
    return false;
  }
}
