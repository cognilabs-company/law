import { backendOrigin } from "@/lib/http";
import type { Command } from "./model";
import { claimMic, releaseMic } from "./mic";

// The agent's voice socket (/ws/agent/voice): mono s16le PCM at 16 kHz goes
// up once the server says "ready"; binary frames coming back are played at
// the rate tts_start announced (24 kHz by default). Interrupting clears the
// queued speech. Every exit closes the microphone, the socket and the audio
// context. The token travels in the query and is never logged.

export type VoiceEvent = {
  type: string;
  text?: string;
  challenge?: string;
  action_type?: string;
  approval_id?: string;
  preview?: unknown;
  status?: string;
  voice_allowed?: boolean;
  summary?: string;
  sample_rate?: number;
  interrupted?: boolean;
  conversation_id?: string;
  render?: { web?: Command[] };
  run_id?: string;
};

export type Voice = { stop: (type?: string) => void; interrupt: () => void };

export function startVoice(token: string, start: object, notify: (event: VoiceEvent) => void): Voice {
  const ctx = new AudioContext({ sampleRate: 16000 });
  const playing = new Set<AudioBufferSourceNode>();
  let cursor = 0;
  let rate = 24000;
  let closed = false;
  let ready = false;
  let mic: MediaStream | undefined;
  let ws: WebSocket | undefined;
  // Taking the microphone ends an order-interview room still holding it.
  const micId = claimMic(() => stop("off"));
  function clear() {
    for (const item of playing) {
      try {
        item.stop();
      } catch {
        /* already ended */
      }
    }
    playing.clear();
    cursor = 0;
  }
  function stop(type = "off") {
    if (closed) return;
    closed = true;
    releaseMic(micId);
    clear();
    mic?.getTracks().forEach((t) => t.stop());
    if (ws?.readyState === WebSocket.OPEN) ws.send('{"type":"stop"}');
    ws?.close();
    void ctx.close().catch(() => undefined);
    notify({ type });
  }
  async function open() {
    await ctx.resume();
    if (closed) return;
    mic = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    if (closed) {
      mic.getTracks().forEach((t) => t.stop());
      return;
    }
    if (ctx.sampleRate !== 16000) throw new Error("sample rate");
    await ctx.audioWorklet.addModule("/th-microphone.js");
    if (closed) return;
    const processor = new AudioWorkletNode(ctx, "th-microphone");
    ctx.createMediaStreamSource(mic).connect(processor);
    processor.connect(ctx.destination);
    processor.port.onmessage = (e) => {
      if (ready && ws?.readyState === WebSocket.OPEN && ws.bufferedAmount < 64000) ws.send(e.data);
    };
    const socket = new WebSocket(`${backendOrigin("ws")}/ws/agent/voice?token=${encodeURIComponent(token)}`);
    ws = socket;
    socket.binaryType = "arraybuffer";
    socket.onopen = () => socket.send(JSON.stringify({ type: "start", format: "pcm_s16le", sample_rate: 16000, channels: 1, ...start }));
    socket.onerror = () => stop("failed");
    socket.onclose = () => stop("failed");
    socket.onmessage = ({ data }) => {
      if (closed) return;
      if (typeof data === "string") {
        let e: VoiceEvent;
        try {
          e = JSON.parse(data);
        } catch {
          return;
        }
        if (e.type === "ready") ready = true;
        if (e.type === "tts_start") rate = e.sample_rate || 24000;
        if (e.type === "barge_in" || e.interrupted || e.type === "transcript") clear();
        notify(e);
        return;
      }
      const pcm = new Int16Array(data as ArrayBuffer);
      if (!pcm.length) return;
      const buffer = ctx.createBuffer(1, pcm.length, rate);
      buffer.getChannelData(0).set(Float32Array.from(pcm, (v) => v / 32768));
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      source.onended = () => playing.delete(source);
      playing.add(source);
      cursor = Math.max(cursor, ctx.currentTime + 0.015);
      source.start(cursor);
      cursor += buffer.duration;
    };
  }
  void open().catch(() => stop("failed"));
  return {
    stop,
    interrupt() {
      clear();
      if (ws?.readyState === WebSocket.OPEN) ws.send('{"type":"barge_in"}');
    },
  };
}
