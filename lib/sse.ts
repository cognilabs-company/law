// Server-Sent Events read over fetch (EventSource cannot send the bearer
// header). The parser follows the HTML standard's event-stream rules: lines
// end in CRLF, LF or CR — and a CRLF may be split across two network chunks;
// `data:` lines of one event are joined with "\n"; a line starting with ":"
// is a comment (keep-alive); a blank line dispatches the event. Bytes are
// decoded with a streaming TextDecoder, so a multi-byte UTF-8 letter split
// between chunks (Uzbek oʻ, Cyrillic, Russian) arrives whole.

export type SseFrame = { event: string; data: string; id: string };

export type SseParser = {
  push: (text: string) => SseFrame[];
  // The stream ended: an event without its closing blank line is dropped
  // (the standard says so), but whatever was buffered is cleared.
  end: () => SseFrame[];
};

export function createSseParser(): SseParser {
  let buf = "";
  let pendingCR = false;
  let event = "";
  let data: string[] = [];
  let hasData = false;
  let lastId = "";

  const line = (raw: string, out: SseFrame[]) => {
    if (raw === "") {
      if (hasData) out.push({ event: event || "message", data: data.join("\n"), id: lastId });
      event = "";
      data = [];
      hasData = false;
      return;
    }
    if (raw.startsWith(":")) return;
    const at = raw.indexOf(":");
    const field = at === -1 ? raw : raw.slice(0, at);
    let value = at === -1 ? "" : raw.slice(at + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") event = value;
    else if (field === "data") {
      data.push(value);
      hasData = true;
    } else if (field === "id") {
      if (!value.includes("\0")) lastId = value;
    }
    // "retry" and unknown fields are ignored.
  };

  return {
    push(text) {
      const out: SseFrame[] = [];
      let s = text;
      if (pendingCR) {
        pendingCR = false;
        if (s.startsWith("\n")) s = s.slice(1);
      }
      buf += s;
      let start = 0;
      for (let i = 0; i < buf.length; i++) {
        const c = buf.charCodeAt(i);
        if (c !== 10 && c !== 13) continue;
        line(buf.slice(start, i), out);
        if (c === 13) {
          if (i + 1 < buf.length) {
            if (buf.charCodeAt(i + 1) === 10) i++;
          } else pendingCR = true;
        }
        start = i + 1;
      }
      buf = buf.slice(start);
      return out;
    },
    end() {
      buf = "";
      event = "";
      data = [];
      hasData = false;
      return [];
    },
  };
}

// Reads a fetch body to its end, calling onFrame for every complete event.
// Returns when the server closes the stream or onFrame returns true (the
// terminal event came); throws an AbortError if the signal fires. Either
// way the reader is cancelled so the connection is released.
export async function readSse(body: ReadableStream<Uint8Array>, onFrame: (f: SseFrame) => boolean | void, signal?: AbortSignal): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8");
  const parser = createSseParser();
  const stop = () => {
    reader.cancel().catch(() => undefined);
  };
  if (signal?.aborted) {
    stop();
    throw new DOMException("Aborted", "AbortError");
  }
  signal?.addEventListener("abort", stop, { once: true });
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const frames = done ? parser.push(decoder.decode()) : parser.push(decoder.decode(value, { stream: true }));
      for (const f of frames) {
        if (onFrame(f) === true) {
          stop();
          return;
        }
      }
      if (done) {
        parser.end();
        return;
      }
    }
  } finally {
    signal?.removeEventListener("abort", stop);
  }
}
