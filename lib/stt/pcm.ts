// Live dictation audio (kd3 contract, "WebSocket protocol" §4): the server
// wants PCM16 little-endian, mono, 16 kHz, in frames of about 100 ms
// (1600 samples = 3200 bytes). A browser microphone runs at 44.1 or 48 kHz
// as float samples, so this turns that stream into those frames.
//
// Pure and synchronous, so it is unit-tested without any audio API.

export const STT_RATE = 16_000;
export const FRAME_SAMPLES = 1600; // 100 ms at 16 kHz
export const FRAME_BYTES = FRAME_SAMPLES * 2;

// -1…1 float to a signed 16-bit sample, clamped.
export function toInt16(x: number): number {
  const s = x > 1 ? 1 : x < -1 ? -1 : Number.isFinite(x) ? x : 0;
  return s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
}

// Downsamples by averaging every input sample that falls inside one output
// sample's slot (a box filter: cheap, and enough of a low-pass for speech),
// then cuts the result into fixed frames. Works for any input rate, including
// ratios that are not whole numbers (44.1 kHz → 16 kHz).
export class PcmFramer {
  private readonly step: number;
  private acc = 0;
  private n = 0;
  private pos = 0; // input samples consumed in the current slot run
  private edge: number; // where the next output sample's slot ends
  private last = 0;
  private frame = new Int16Array(FRAME_SAMPLES);
  private fill = 0;

  constructor(inRate: number) {
    this.step = inRate > 0 ? inRate / STT_RATE : 1;
    this.edge = this.step;
  }

  // Feeds one block of microphone samples; returns the frames it completed
  // (each a little-endian PCM16 buffer of FRAME_BYTES).
  push(input: ArrayLike<number>): ArrayBuffer[] {
    const out: ArrayBuffer[] = [];
    for (let i = 0; i < input.length; i++) {
      this.acc += input[i];
      this.n += 1;
      this.pos += 1;
      while (this.pos >= this.edge) {
        const v = this.n ? this.acc / this.n : this.last;
        this.last = v;
        this.acc = 0;
        this.n = 0;
        this.emit(v, out);
        this.edge += this.step;
      }
      // Keep the counters small on long sessions without changing the phase.
      if (this.pos > 1e6) {
        this.pos -= 1e6;
        this.edge -= 1e6;
      }
    }
    return out;
  }

  // What is left of the last, partial frame (sent before "end", so the last
  // word is not cut off). Empty when nothing is pending.
  flush(): ArrayBuffer | null {
    if (!this.fill) return null;
    const buf = encode(this.frame.subarray(0, this.fill));
    this.fill = 0;
    return buf;
  }

  private emit(v: number, out: ArrayBuffer[]) {
    this.frame[this.fill++] = toInt16(v);
    if (this.fill === FRAME_SAMPLES) {
      out.push(encode(this.frame));
      this.fill = 0;
    }
  }
}

// Int16 samples as an explicitly little-endian byte buffer (DataView, so the
// bytes are right whatever the machine's own byte order is).
function encode(samples: Int16Array): ArrayBuffer {
  const buf = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buf);
  for (let i = 0; i < samples.length; i++) view.setInt16(i * 2, samples[i], true);
  return buf;
}
