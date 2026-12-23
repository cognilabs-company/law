import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/http";
import { laiErrorKind, laiRetrySeconds, laiState, noteLaiError, probeLai, resetLai } from "@/lib/lawyerAi/gate";
import {
  contextOk,
  intakeSummary,
  listRecordings,
  nextQuestions,
  normIntake,
  normRecording,
  normReplyOptions,
  normSuggestions,
  normTemplate,
  recordingEventOf,
  renderTemplate,
  saveTranscript,
  suggestReplies,
  uploadRecording,
} from "@/lib/lawyerAi/api";
import { answerInputOf, answerValid, answerWire, draftDirty, draftEdit, draftOf, draftReload, draftSaved, placeholderRange, splitPlaceholders, unknownVariables, unresolvedPlaceholders } from "@/lib/lawyerAi/text";
import { composerPrefillOf, prefillComposer, subscribeComposerPrefill, takeComposerPrefill } from "@/lib/lawyerAi/composerBus";

// LexGo Lawyer AI web guide (backend c585ce8): reply templates and
// suggestions, intake questions, call recordings.

type Call = { url: string; init?: RequestInit };
function serve(...answers: { status?: number; body?: unknown; headers?: Record<string, string> }[]): Call[] {
  const calls: Call[] = [];
  let i = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      const a = answers[Math.min(i++, answers.length - 1)];
      const status = a.status ?? 200;
      return new Response(a.body === undefined || status === 204 ? null : JSON.stringify(a.body), { status, headers: { "content-type": "application/json", ...(a.headers ?? {}) } });
    }),
  );
  return calls;
}
const err = (status: number, detail: unknown, headers?: Record<string, string>) => ({ status, body: { detail }, headers });
async function caught(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error("expected a rejection");
}
const body = (c: Call) => JSON.parse(String(c.init?.body ?? "{}"));

afterEach(() => vi.unstubAllGlobals());
beforeEach(() => resetLai());

describe("error codes", () => {
  it("maps the guide's codes to what the screen does", async () => {
    serve(err(404, { code: "agent_not_in_pilot" }));
    expect(laiErrorKind(await caught(suggestReplies({ context: { chat_room_id: "r1" }, intent: "x", tone: "formal", language: "uz" })))).toBe("pilot");
    serve(err(404, { code: "lawyer_ai_intake_disabled" }));
    expect(laiErrorKind(await caught(nextQuestions({ language: "uz", answers_so_far: [] })))).toBe("disabled");
    serve(err(429, { code: "rate_limit_exceeded", retry_after_seconds: 12 }));
    const rate = await caught(suggestReplies({ context: { order_id: "o1" }, intent: "x", tone: "formal", language: "uz" }));
    expect(laiErrorKind(rate)).toBe("rate");
    expect(laiRetrySeconds(rate)).toBe(12);
    serve(err(422, [{ loc: ["body", "context"], msg: "exactly one id required", type: "value_error" }]));
    expect(laiErrorKind(await caught(suggestReplies({ context: {}, intent: "x", tone: "formal", language: "uz" })))).toBe("validation");
    serve(err(422, { code: "consent_required" }));
    expect(laiErrorKind(await caught(saveTranscript("r", "t", 1)))).toBe("consent");
    serve(err(409, { code: "transcript_version_conflict" }));
    expect(laiErrorKind(await caught(saveTranscript("r", "t", 1)))).toBe("conflict");
    expect(laiErrorKind(new ApiError(404, "Not Found"))).toBe("disabled");
    expect(laiErrorKind(new ApiError(404, "recording not found", undefined, { code: "recording_not_found" }))).toBe("notFound");
    expect(laiErrorKind(new ApiError(400, undefined, undefined, { code: "custom_template_limit_reached" }))).toBe("limit");
    expect(laiErrorKind(new Error("x"))).toBe("other");
  });
});

describe("pilot gate: a 404 hides, never errors", () => {
  it("agent_not_in_pilot turns every feature off", () => {
    expect(noteLaiError("replies", new ApiError(404, undefined, undefined, { code: "agent_not_in_pilot" }))).toBe(true);
    expect(laiState("replies")).toBe("off");
    expect(laiState("intake")).toBe("off");
    expect(laiState("recordings")).toBe("off");
  });
  it("a *_disabled code turns only that feature off", () => {
    expect(noteLaiError("recordings", new ApiError(404, undefined, undefined, { code: "lawyer_recordings_disabled" }))).toBe(true);
    expect(laiState("recordings")).toBe("off");
    expect(laiState("intake")).toBe("unknown");
  });
  it("other errors are shown, not hidden", () => {
    expect(noteLaiError("intake", new ApiError(500, "boom"))).toBe(false);
    expect(laiState("intake")).toBe("unknown");
  });
  it("the probe stops after a pilot 404", async () => {
    const ok = vi.fn(async () => ({}));
    await probeLai("u1", { replies: async () => Promise.reject(new ApiError(404, undefined, undefined, { code: "agent_not_in_pilot" })), intake: ok, recordings: ok });
    expect(ok).not.toHaveBeenCalled();
    expect(laiState("intake")).toBe("off");
  });
  it("the probe turns on what answers and off what is disabled", async () => {
    await probeLai("u2", {
      replies: async () => ({}),
      intake: async () => Promise.reject(new ApiError(404, undefined, undefined, { code: "lawyer_ai_intake_disabled" })),
      recordings: async () => ({}),
    });
    expect([laiState("replies"), laiState("intake"), laiState("recordings")]).toEqual(["on", "off", "on"]);
  });
});

describe("§1 reply templates and suggestions", () => {
  it("reads options in either list shape", () => {
    const o = normReplyOptions({ languages: ["uz", "ru"], intents: [{ key: "payment_reminder", label: "To'lov eslatmasi" }], categories: { payment: "To'lov" }, variables: [{ name: "client_name" }] });
    expect(o.languages.map((l) => l.key)).toEqual(["uz", "ru"]);
    expect(o.intents[0]).toMatchObject({ key: "payment_reminder", label: "To'lov eslatmasi" });
    expect(o.categories[0]).toMatchObject({ key: "payment", label: "To'lov" });
    expect(o.variables[0].key).toBe("client_name");
    expect(o.tones.map((t) => t.key)).toEqual(["formal", "friendly"]);
  });
  it("tells library and own templates apart; variables come from the body when not listed", () => {
    expect(normTemplate({ key: "pay_uz_1", body: "Salom {{client_name}}, {{ amount }}" })).toMatchObject({ custom: false, variables: ["client_name", "amount"] });
    expect(normTemplate({ id: "c1", source: "custom", title: "Mine", body: "x" })).toMatchObject({ custom: true, id: "c1", key: "custom:c1" });
  });
  it("render sends only filled variables and the context", async () => {
    const calls = serve({ body: { text: "Salom Akmal", missing_variables: ["amount"] } });
    const r = await renderTemplate({ template_key: "k", language: "uz", context: { chat_room_id: "r1" }, variables: { client_name: "Akmal", amount: " " } });
    expect(body(calls[0])).toEqual({ template_key: "k", language: "uz", context: { chat_room_id: "r1" }, variables: { client_name: "Akmal" } });
    expect(r).toMatchObject({ text: "Salom Akmal", missing: ["amount"] });
  });
  it("suggestions: three ranked cards, never sent", async () => {
    const calls = serve({ body: { suggestions: [{ rank: 2, text: "B" }, { rank: 1, text: "A", risk_notes: ["Muddat"], missing_variables: ["due_date"] }, { rank: 3, text: "" }], sent: false, disclaimer: "AI qoralamasi", mode: "template" } });
    const s = await suggestReplies({ context: { chat_room_id: "r1" }, intent: "payment_reminder", tone: "formal", language: "uz", instruction: "  " });
    expect(calls[0].url).toContain("/lawyer/ai/reply-suggestions");
    expect(body(calls[0])).toEqual({ context: { chat_room_id: "r1" }, intent: "payment_reminder", tone: "formal", language: "uz", instruction: "" });
    expect(s.items.map((x) => x.text)).toEqual(["A", "B"]);
    expect(s.items[0]).toMatchObject({ riskNotes: ["Muddat"], missing: ["due_date"] });
    expect(s).toMatchObject({ sent: false, mode: "template" });
    expect(normSuggestions({}).items).toEqual([]);
  });
  it("a context carries exactly one id", () => {
    expect(contextOk({ chat_room_id: "r1" })).toBe(true);
    expect(contextOk({})).toBe(false);
    expect(contextOk({ order_id: "o", client_id: "c" })).toBe(false);
  });
});

describe("placeholders", () => {
  it("splits and lists unresolved {{placeholders}}", () => {
    const t = "Uchrashuv {{meeting_time}} da, {{ client_name }} va yana {{meeting_time}}";
    expect(splitPlaceholders(t).filter((p) => p.placeholder).map((p) => p.placeholder)).toEqual(["meeting_time", "client_name", "meeting_time"]);
    expect(splitPlaceholders(t).map((p) => p.text).join("")).toBe(t);
    expect(unresolvedPlaceholders(t)).toEqual(["meeting_time", "client_name"]);
    expect(placeholderRange(t, "client_name")).toEqual([t.indexOf("{{ client_name }}"), t.indexOf("{{ client_name }}") + "{{ client_name }}".length]);
    expect(placeholderRange(t, "nope")).toEqual([-1, -1]);
    expect(unresolvedPlaceholders("{single} and {{}}")).toEqual([]);
  });
  it("own templates may use only the option variables", () => {
    expect(unknownVariables("{{client_name}} {{secret}}", ["client_name"])).toEqual(["secret"]);
  });
});

describe("§2 intake", () => {
  it("answer_type → input", () => {
    expect(answerInputOf("text")).toBe("text");
    expect(answerInputOf("date")).toBe("date");
    expect(answerInputOf("number")).toBe("number");
    expect(answerInputOf("yes_no")).toBe("yesno");
    expect(answerInputOf("yes/no".replace("/", "_"))).toBe("yesno");
    expect(answerInputOf("choice", ["a", "b"])).toBe("choice");
    expect(answerInputOf("choice", [])).toBe("text");
    expect(answerInputOf("document")).toBe("document");
    expect(answerInputOf("weird", ["x"])).toBe("choice");
    expect(answerInputOf("weird")).toBe("text");
  });
  it("validates and sends answers in the wire form", () => {
    expect(answerValid("date", "2026-12-01")).toBe(true);
    expect(answerValid("date", "01.12.2026")).toBe(false);
    expect(answerValid("number", "1 500,5")).toBe(true);
    expect(answerWire("number", "1 500,5")).toBe("1500.5");
    expect(answerValid("yesno", "maybe")).toBe(false);
    expect(answerValid("text", "  ")).toBe(false);
  });
  it("reads a step: facts with confidence, questions by priority, readiness", () => {
    const s = normIntake({
      session_id: "s1",
      practice_area: "labor",
      known_facts: [{ fact: "A", confidence: 0.9, source: "case_text" }, { fact: "B", confidence: 70 }, "C"],
      missing_facts: ["X"],
      next_questions: [{ id: "q2", question: "Two", priority: 2, answer_type: "date" }, { id: "q1", question: "One", priority: 1, why: "W", answer_type: "choice", choices: ["a"] }],
      red_flags: [{ code: "deadline", message: "Tez" }, "Plain"],
      documents_to_request: ["Shartnoma"],
      progress: { ready_for_summary: true },
    });
    expect(s.knownFacts.map((f) => f.confidence)).toEqual([0.9, 0.7, null]);
    expect(s.questions.map((q) => q.id)).toEqual(["q1", "q2"]);
    expect(s.redFlags.map((f) => f.text)).toEqual(["Tez", "Plain"]);
    expect(s.progress.ready).toBe(true);
  });
  it("each call sends every earlier answer with the session", async () => {
    const calls = serve({ body: { session_id: "s1", next_questions: [] } });
    await nextQuestions({ session_id: "s1", language: "uz", practice_area: "labor", answers_so_far: [{ question_id: "q1", answer: "yes" }, { question_id: "q2", answer: "2026-12-01" }] });
    expect(body(calls[0])).toEqual({ session_id: "s1", language: "uz", practice_area: "labor", answers_so_far: [{ question_id: "q1", answer: "yes" }, { question_id: "q2", answer: "2026-12-01" }] });
  });
  it("summary can save into the client's folder", async () => {
    const calls = serve({ body: { summary: "Xulosa", file_id: "f1" } });
    const r = await intakeSummary("s1", { save: true });
    expect(calls[0].url).toContain("/lawyer/ai/intake/sessions/s1/summary");
    expect(body(calls[0])).toEqual({ save: true });
    expect(r).toMatchObject({ text: "Xulosa", saved: true, fileId: "f1" });
  });
});

describe("§3 recordings", () => {
  it("reads a recording with its transcript and versions", () => {
    const r = normRecording({ id: "r1", status: "DONE", client: { id: "c1", name: "Akmal" }, audio_file_id: "f1", transcript: { text: "Salom", version: 3, versions: [{ version: 1 }, { version: 3 }, { version: 2 }] }, summary: { summary: "S", action_items: ["a"] } });
    expect(r).toMatchObject({ status: "done", clientId: "c1", clientName: "Akmal", audioFileId: "f1", text: "Salom", version: 3 });
    expect(r.versions.map((v) => v.version)).toEqual([3, 2, 1]);
    expect(r.summary).toMatchObject({ summary: "S", actionItems: ["a"] });
    expect(normRecording({ id: "r2" }).text).toBeNull();
  });
  it("list filters go in the query; pages are read", async () => {
    const calls = serve({ body: { items: [{ id: "a" }], total: 45, page: 2, page_size: 20 } });
    const p = await listRecordings({ client_id: "c1", status: "done", date_from: "2026-12-01", page: 2 });
    expect(calls[0].url).toMatch(/\/lawyer\/recordings\?client_id=c1&status=done&date_from=2026-12-01&page=2$/);
    expect(p).toMatchObject({ page: 2, pages: 3, total: 45 });
  });
  it("optimistic versioning: expected_version, then a conflict reloads", async () => {
    const calls = serve({ body: { text: "new", version: 4 } });
    let d = draftOf("old", 3);
    d = draftEdit(d, "new");
    expect(draftDirty(d)).toBe(true);
    const saved = await saveTranscript("r1", d.text, d.base);
    expect(body(calls[0])).toEqual({ text: "new", expected_version: 3 });
    d = draftSaved(d, saved.version, saved.text);
    expect(d).toEqual({ base: 4, serverText: "new", text: "new" });
    expect(draftDirty(d)).toBe(false);
    // Someone else saved v5 meanwhile; the reload keeps the lost edit aside.
    const mine = draftEdit(d, "mine");
    const r = draftReload(mine, "theirs", 5);
    expect(r.draft).toEqual({ base: 5, serverText: "theirs", text: "theirs" });
    expect(r.lost).toBe("mine");
    expect(draftReload(d, "theirs", 5).lost).toBe("");
  });
  it("the upload sends consent and one link", async () => {
    const sent: FormData[] = [];
    class FakeXhr {
      status = 201;
      responseText = JSON.stringify({ id: "rec-1", status: "queued" });
      upload = { onprogress: null };
      onload: (() => void) | null = null;
      open() {}
      setRequestHeader() {}
      getResponseHeader() {
        return null;
      }
      send(f: FormData) {
        sent.push(f);
        this.onload?.();
      }
    }
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    const r = await uploadRecording({ file: new File(["x"], "a.mp3", { type: "audio/mpeg" }), link: { kind: "client_id", id: "c1" }, consent: true, language: "uz", title: " Call " });
    expect(r).toMatchObject({ id: "rec-1", status: "queued" });
    const f = sent[0];
    expect(f.get("consent")).toBe("true");
    expect(f.get("client_id")).toBe("c1");
    expect(f.get("order_id")).toBeNull();
    expect(f.get("title")).toBe("Call");
    expect(f.get("language")).toBe("uz");
  });
  it("realtime events name the recording", () => {
    expect(recordingEventOf({ event: "lawyer_recording.updated", recording_id: "r1", status: "done" })).toEqual({ id: "r1", status: "done" });
    expect(recordingEventOf({ event: "notification.created", notification: { kind: "lawyer_recording.ready", data: { recording_id: "r2" } } })).toEqual({ id: "r2", status: "" });
    expect(recordingEventOf({ event: "x" })).toBeNull();
  });
});

describe("composer prefill (AI javob and the agent's prefill action)", () => {
  it("delivers to the open chat once, never sends", () => {
    const got: string[] = [];
    const off = subscribeComposerPrefill((p) => got.push(p.text));
    prefillComposer("Salom", "r1");
    expect(got).toEqual(["Salom"]);
    expect(takeComposerPrefill("r2")).toBeNull();
    expect(takeComposerPrefill("r1")?.text).toBe("Salom");
    expect(takeComposerPrefill("r1")).toBeNull();
    off();
  });
  it("a stale proposal is dropped", () => {
    prefillComposer("Eski", "");
    expect(takeComposerPrefill("r1", Date.now() + 61_000)).toBeNull();
  });
  it("reads the agent's prefill ui action for the chat composer", () => {
    expect(composerPrefillOf({ type: "prefill", target: "chat_composer", room_id: "r1", text: "Salom" })).toEqual({ roomId: "r1", text: "Salom" });
    expect(composerPrefillOf({ type: "prefill", fields: { message: "Hi" } })).toEqual({ roomId: "", text: "Hi" });
    expect(composerPrefillOf({ type: "prefill", form: "task_create", fields: { title: "x" } })).toBeNull();
    expect(composerPrefillOf({ type: "navigate", text: "x" })).toBeNull();
  });
});
