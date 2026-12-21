import { backendOrigin } from "@/lib/http";

type Event = {
  type: string;
  text?: string;
  challenge?: string;
  preview?: unknown;
  status?: string;
  voice_allowed?: boolean;
  summary?: string;
  sample_rate?: number;
  interrupted?: boolean;
  conversation_id?: string;
  render?: { web?: import("./model").Command[] };
  run_id?: string;
};

export function startVoice(
  token: string,
  start: object,
  notify: (event: Event) => void,
) {
  const ctx = new AudioContext({ sampleRate: 16000 });
  const playing = new Set<AudioBufferSourceNode>();
  let cursor = 0,
    rate = 24000,
    closed = false,
    ready = false;
  let mic: MediaStream | undefined, ws: WebSocket | undefined;
  function clear() {
    for (const item of playing) item.stop();
    playing.clear();
    cursor = 0;
  }
  function stop(type = "off") {
    if (closed) return;
    closed = true;
    clear();
    mic?.getTracks().forEach((t) => t.stop());
    if (ws?.readyState === WebSocket.OPEN) ws.send('{"type":"stop"}');
    ws?.close();
    void ctx.close();
    notify({ type });
  }
  async function open() {
    await ctx.resume();
    if (closed) return;
    mic = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
      },
    });
    if (closed) {
      mic.getTracks().forEach((t) => t.stop());
      return;
    }
    if (ctx.sampleRate !== 16000) throw Error();
    await ctx.audioWorklet.addModule("/th-microphone.js");
    if (closed) return;
    const processor = new AudioWorkletNode(ctx, "th-microphone");
    ctx.createMediaStreamSource(mic).connect(processor);
    processor.connect(ctx.destination);
    processor.port.onmessage = (e) => {
      if (
        ready &&
        ws?.readyState === WebSocket.OPEN &&
        ws.bufferedAmount < 64000
      )
        ws.send(e.data);
    };
    const socket = new WebSocket(
      backendOrigin("ws") +
        "/ws/agent/voice?token=" +
        encodeURIComponent(token),
    );
    ws = socket;
    socket.binaryType = "arraybuffer";
    socket.onopen = () =>
      socket.send(
        JSON.stringify({
          type: "start",
          format: "pcm_s16le",
          sample_rate: 16000,
          channels: 1,
          ...start,
        }),
      );
    socket.onerror = () => stop("failed");
    socket.onclose = () => stop("failed");
    socket.onmessage = ({ data }) => {
      if (closed) return;
      if (typeof data === "string") {
        const e: Event = JSON.parse(data);
        if (e.type === "ready") ready = true;
        if (e.type === "tts_start") rate = e.sample_rate || 24000;
        if (e.type === "barge_in" || e.interrupted || e.type === "transcript")
          clear();
        notify(e);
        return;
      }
      const pcm = new Int16Array(data);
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
