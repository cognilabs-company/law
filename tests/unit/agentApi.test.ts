import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http";
import { agentErrorKind, localText, normCard, normContract, normFollowup, normReply, normSuggestions, readAgentSse } from "@/lib/agent/api";

// LexGo Agent web guide §B/§D: the agent's answers, read defensively.
describe("agent reply", () => {
  it("reads the response contract: mode, status, canonical actions, web renderings, cards", () => {
    const r = normReply(
      {
        run_id: "run1",
        status: "completed",
        reply: "Bugun 3 ta buyurtma tushdi",
        ui_mode: "screen",
        ui_status: "ok",
        ui_actions: [{ id: "a1", type: "navigate", screen: "orders", params: { date: "today" } }],
        ui_render: { web: [{ id: "a1", type: "navigate", href: "/portal/advocate/marketplace-orders?date=today" }], mobile: [{ id: "a1", type: "navigate", route: "/s/requests" }] },
        cards: [{ type: "order", id: "o1", title: "Konsultatsiya", status: "active", payment_status: "paid", created_at: "2026-12-07T05:00:00Z", amount: 350000 }],
        suggestions: [],
      },
      "uz",
    );
    expect(r).toMatchObject({ runId: "run1", mode: "screen", uiStatus: "ok", reply: "Bugun 3 ta buyurtma tushdi" });
    expect(r.web).toHaveLength(1);
    expect(r.web[0]).toMatchObject({ key: "a1", type: "navigate", href: "/portal/advocate/marketplace-orders?date=today" });
    expect(r.actions[0].params).toEqual({ date: "today" });
    expect(r.cards[0]).toEqual({ kind: "order", id: "o1", title: "Konsultatsiya", status: "active", paymentStatus: "paid", createdAt: "2026-12-07T05:00:00Z", amount: 350000 });
  });

  it("turns show_results into a list and confirm_ui into a suggestion button", () => {
    const r = normReply(
      {
        run_id: "r",
        reply: "Bugungi reja",
        ui_status: "ok",
        ui_actions: [
          { id: "a1", type: "show_results", text: "Bugungi reja", items: [{ type: "task", id: "t1", title: "Da'vo", due_at: "2026-12-07" }, { type: "event", id: "e1", title: "Sud majlisi", starts_at: "2026-12-07T05:00:00Z" }] },
          { id: "a2", type: "confirm_ui", text: "Ekranda ochaymi?", params: { message: "Ekranda ko'rsat" } },
        ],
      },
      "uz",
    );
    expect(r.results).toHaveLength(1);
    expect(r.results[0].items.map((c) => c.kind)).toEqual(["task", "other"]);
    expect(r.suggestions).toEqual([{ label: "Ekranda ochaymi?", message: "Ekranda ko'rsat", type: "confirm_ui" }]);
  });

  it("reads cards in their own shape or wrapped, and infers the kind", () => {
    expect(normCard({ type: "file", file: { id: "f", name: "a.pdf", folder_id: "d", client_name: "Akhmad" } })).toMatchObject({ kind: "file", id: "f", name: "a.pdf", folderId: "d", clientName: "Akhmad" });
    expect(normCard({ id: "c", name: "Malika", active_orders: 2, last_activity: "x" })).toMatchObject({ kind: "client", activeOrders: 2 });
    expect(normCard({ id: "t", title: "T", due_at: "2026-12-08", priority: "high" })).toMatchObject({ kind: "task", dueAt: "2026-12-08", priority: "high" });
    expect(normCard({ id: "x" })).toBeNull();
    expect(normCard(null)).toBeNull();
  });

  it("approvals, suggestions as strings, localized texts", () => {
    expect(normReply({ approval_id: "ap1", approvals: [{ id: "ap2" }, "ap1"] }, "uz").approvalIds).toEqual(["ap1", "ap2"]);
    expect(normSuggestions(["Ha", { label: "Yo'q", message: "Kerak emas" }, { label: "" }])).toEqual([
      { label: "Ha", message: "Ha", type: "" },
      { label: "Yo'q", message: "Kerak emas", type: "" },
    ]);
    expect(localText({ uz: "Salom", ru: "Привет" }, "ru")).toBe("Привет");
    expect(localText({ uz: "Salom" }, "en")).toBe("Salom");
  });

  it("follow-up note of a failed action, the cached contract", () => {
    expect(normFollowup({ followup: { type: "chat_note", text: "Ekranni ochib bo'lmadi", cards: [{ type: "file", id: "f", name: "a.pdf", folder_id: "d" }] } })).toMatchObject({ text: "Ekranni ochib bo'lmadi", cards: [{ kind: "file" }] });
    expect(normFollowup({ ok: true })).toBeNull();
    expect(normContract({ version: "1", screens: { files: {}, orders: {} }, features: ["navigate"], action_types: ["navigate"], limits: { max_filters: 12 } })).toEqual({ version: "1", screens: ["files", "orders"], actionTypes: ["navigate"], features: ["navigate"], maxFilters: 12 });
  });

  it("classifies the agent's errors (section D)", () => {
    const e = (status: number, code?: string, detail?: string) => new ApiError(status, detail ?? code, undefined, { code });
    expect(agentErrorKind(e(404, "agent_not_in_pilot"))).toBe("hidden");
    expect(agentErrorKind(e(404, undefined, "Not Found"))).toBe("hidden");
    expect(agentErrorKind(e(404, "agent_ui_disabled"))).toBe("ui_disabled");
    expect(agentErrorKind(e(503, "agent_kill_switch"))).toBe("kill_switch");
    expect(agentErrorKind(e(429, "agent_daily_token_limit"))).toBe("daily_limit");
    expect(agentErrorKind(e(422, "ui_invalid", "bad"))).toBe("invalid");
    expect(agentErrorKind(e(0, undefined, "network_error"))).toBe("offline");
    expect(agentErrorKind(new Error("x"))).toBe("other");
  });
});

describe("streamed answer (stream: true)", () => {
  const stream = (chunks: string[]) =>
    new ReadableStream<Uint8Array>({
      start(c) {
        const enc = new TextEncoder();
        for (const ch of chunks) c.enqueue(enc.encode(ch));
        c.close();
      },
    });

  it("reads run, progress steps and the end event carrying every field", async () => {
    const steps: string[] = [];
    let run = "";
    const r = await readAgentSse(
      stream(['event: run\ndata: {"run_id":"run9"}\n\n', 'event: step\ndata: {"label":"Buyurtmalar qidirilmoqda"}\n\n', 'event: end\ndata: {"reply":"Tayyor","ui_mode":"chat",', '"ui_status":"ok","cards":[]}\n\n']),
      { locale: "uz", onRun: (id) => (run = id), onProgress: (l) => steps.push(l) },
    );
    expect(run).toBe("run9");
    expect(steps).toEqual(["Buyurtmalar qidirilmoqda"]);
    expect(r).toMatchObject({ runId: "run9", reply: "Tayyor", mode: "chat" });
  });

  it("an error event becomes an ApiError with its code", async () => {
    await expect(readAgentSse(stream(['event: error\ndata: {"code":"agent_daily_token_limit","status":429}\n\n']), { locale: "uz" })).rejects.toMatchObject({ status: 429, code: "agent_daily_token_limit" });
  });
});
