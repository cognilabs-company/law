import { createHash, createHmac } from "node:crypto";
import { isIP } from "node:net";

// Server-only (the backend proxy, app/api/backend/[...path]/route.ts).
// MyID web session creation must carry a proof of the user's real public IP
// (2026-12-12 DEV guide §6): HMAC-SHA256 hex, keyed with the server-only
// MYID_WEB_PROXY_HMAC_KEY, over six newline-separated values with no
// trailing newline — unix seconds, "POST", "/identity/sessions", the trusted
// client IP, sha256 hex of the exact Authorization header, sha256 hex of the
// exact outgoing body bytes. Without a key or a trusted IP nothing is added
// and the backend fails closed (503 myid_trusted_client_ip_required).
export const MYID_SESSIONS_PATH = "/identity/sessions";
export const MYID_PROOF_HEADERS = ["x-myid-client-ip", "x-myid-ip-timestamp", "x-myid-ip-signature"] as const;

const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

export function myIdProofCanonical(timestamp: string, clientIp: string, authorization: string, body: Uint8Array): string {
  return [timestamp, "POST", MYID_SESSIONS_PATH, clientIp, sha256(authorization), sha256(body)].join("\n");
}

export function myIdProxyProof(input: { key: string; clientIp: string; authorization: string; body: Uint8Array; now?: number }): Record<(typeof MYID_PROOF_HEADERS)[number], string> | null {
  if (input.key.length < 32 || !isIP(input.clientIp)) return null;
  const timestamp = String(Math.floor((input.now ?? Date.now()) / 1000));
  const signature = createHmac("sha256", input.key).update(myIdProofCanonical(timestamp, input.clientIp, input.authorization, input.body)).digest("hex");
  return { "x-myid-client-ip": input.clientIp, "x-myid-ip-timestamp": timestamp, "x-myid-ip-signature": signature };
}
