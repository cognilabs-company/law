import { NextRequest } from "next/server";
import { myIdProxyProof } from "@/lib/myidProxyProof";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Long-running LLM/contract calls must not be cut off.
export const maxDuration = 300;

const BACKEND = process.env.BACKEND_ORIGIN || "https://lexgo.api.cognilabs.org";
const NULL_BODY = new Set([101, 103, 204, 205, 304]);

// Same-origin proxy to the LawProject AI backend (avoids browser CORS and
// private-network restrictions). Streams status/body/content-type through.
async function proxy(
  req: NextRequest,
  ctx: { params: Promise<{ path: string[] }> },
) {
  const { path } = await ctx.params;
  const search = req.nextUrl.search || "";
  const target = `${BACKEND}/${(path || []).join("/")}${search}`;

  // A Server-Sent Events request (the legal AI's /api/ai/assistant/stream)
  // asks for the stream; everything else stays JSON.
  const wantsStream = /\btext\/event-stream\b/i.test(req.headers.get("accept") || "");
  const headers: Record<string, string> = { Accept: wantsStream ? "text/event-stream" : "application/json" };
  const ct = req.headers.get("content-type");
  if (ct) headers["content-type"] = ct;
  const auth = req.headers.get("authorization");
  if (auth) headers["authorization"] = auth;
  // Client identity for the session device label (/auth/sessions).
  const ua = req.headers.get("user-agent");
  if (ua) headers["user-agent"] = ua;
  const idem = req.headers.get("idempotency-key");
  if (idem && /^[\w:.-]{1,200}$/.test(idem)) headers["idempotency-key"] = idem;
  // Guest AI chats (2026-11-23): the token from POST /clients/{id}/chats
  // must come back on every later call of that guest, or the backend answers
  // 404 "Chat topilmadi".
  const guest = req.headers.get("x-guest-token");
  // Any visible ASCII: the token is the backend's own, whatever its alphabet.
  if (guest && /^[\x21-\x7e]{1,1024}$/.test(guest)) headers["x-guest-token"] = guest;
  // 2026-11-21 contract §7.5: the web client names itself when it joins a call.
  const platform = req.headers.get("x-client-platform");
  if (platform && /^(web|ios|android)$/.test(platform)) headers["x-client-platform"] = platform;
  // Client IP for per-user rate limits and the session / user_consents IP.
  // Controlled by the server env BACKEND_FORWARD_CLIENT_IP. Off by default
  // (unset or anything but "1"): no x-forwarded-for / x-real-ip is sent and
  // the backend sees this Next host as the client.
  //
  // Set BACKEND_FORWARD_CLIENT_IP=1 ONLY when exactly one trusted hop in front
  // of Next (the hosting edge, e.g. Vercel or one reverse proxy) overwrites or
  // appends the connecting peer's address to X-Forwarded-For. Everything to
  // the left of that last entry is whatever the browser sent, so only the
  // RIGHTMOST entry is used and the client's own chain is never relayed; with
  // no XFF at all, an incoming X-Real-IP (set by such an edge) is the
  // fallback. Leave it unset for a bare `next start`, a load balancer that
  // passes the header through untouched, or more than one hop: there the
  // client could choose the forwarded IP. The backend must trust these
  // headers only from the Next host.
  if (process.env.BACKEND_FORWARD_CLIENT_IP === "1") {
    const hops = (req.headers.get("x-forwarded-for") || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const clientIp = hops.length ? hops[hops.length - 1] : req.headers.get("x-real-ip")?.trim() || "";
    if (clientIp) {
      headers["x-forwarded-for"] = clientIp;
      headers["x-real-ip"] = clientIp;
    }
  }

  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  const body = hasBody ? await req.arrayBuffer() : undefined;
  // MyID web session creation: the proxy signs the trusted client IP itself
  // (lib/myidProxyProof.ts). Browser copies of these headers are never
  // relayed — only the allow-listed headers above are forwarded.
  if (req.method === "POST" && path.join("/") === "identity/sessions") {
    const proof = myIdProxyProof({ key: process.env.MYID_WEB_PROXY_HMAC_KEY || "", clientIp: headers["x-real-ip"] || "", authorization: auth || "", body: new Uint8Array(body || new ArrayBuffer(0)) });
    if (proof) Object.assign(headers, proof);
  }

  let res: Response;
  try {
    res = await fetch(target, {
      method: req.method,
      headers,
      body,
      redirect: "manual",
      // A stream the browser stops (the person pressed stop, or left) is
      // stopped upstream too, so the research does not run on for no one.
      ...(wantsStream ? { signal: req.signal } : {}),
    });
  } catch {
    return new Response(JSON.stringify({ error: "backend_unreachable" }), {
      status: 502,
      headers: { "content-type": "application/json" },
    });
  }

  // An event stream is passed through as it arrives — never buffered — with
  // the headers that keep any proxy in front of this one from buffering it.
  const upstreamType = res.headers.get("content-type") || "";
  if (res.ok && res.body && /\btext\/event-stream\b/i.test(upstreamType)) {
    return new Response(res.body, {
      status: res.status,
      headers: {
        "content-type": upstreamType,
        "cache-control": "no-cache, no-transform",
        "x-accel-buffering": "no",
      },
    });
  }

  const buf = NULL_BODY.has(res.status) ? null : await res.arrayBuffer();
  const out = new Headers();
  if (path[0] === "identity") {
    out.set("cache-control", "no-store, private");
    out.set("pragma", "no-cache");
    out.set("referrer-policy", "no-referrer");
  }
  const passType = res.headers.get("content-type");
  if (passType) out.set("content-type", passType);
  const disp = res.headers.get("content-disposition");
  if (disp) out.set("content-disposition", disp);
  // 429 cooldown / OTP lock hint for the UI countdown.
  const retry = res.headers.get("retry-after");
  if (retry) out.set("retry-after", retry);
  const guestOut = res.headers.get("x-guest-token");
  if (guestOut) out.set("x-guest-token", guestOut);
  return new Response(buf, { status: res.status, headers: out });
}

export {
  proxy as GET,
  proxy as POST,
  proxy as PUT,
  proxy as PATCH,
  proxy as DELETE,
  proxy as OPTIONS,
};
