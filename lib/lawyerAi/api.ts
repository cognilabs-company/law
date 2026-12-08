// Lawyer AI API clients (LexGo Lawyer AI web guide, backend c585ce8).
// Advocate/lawyer only, normal Bearer token. Shapes the guide does not spell
// out are read defensively (several key spellings) and listed in the
// questions MD sent to the backend.
import { asArr, asDict, asNum, asStr, http, httpUpload, type Dict } from "@/lib/http";

const enc = encodeURIComponent;
const list = (v: unknown, ...keys: string[]): unknown[] => {
  if (Array.isArray(v)) return v;
  const d = asDict(v);
  for (const k of keys) if (Array.isArray(d[k])) return d[k] as unknown[];
  return [];
};
const strList = (v: unknown): string[] =>
  asArr(v)
    .map((x) => (typeof x === "string" ? x : asStr(asDict(x).key ?? asDict(x).name ?? asDict(x).code ?? asDict(x).text ?? asDict(x).message ?? asDict(x).title)))
    .filter(Boolean);
const bool = (v: unknown): boolean => v === true || v === "true" || v === 1;
const numOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);

// A context the AI reads itself on the server: exactly one id.
export type LaiContext = { order_id?: string; client_id?: string; case_id?: string; chat_room_id?: string };
export function contextOk(c: LaiContext | null | undefined): boolean {
  if (!c) return false;
  return [c.order_id, c.client_id, c.case_id, c.chat_room_id].filter((x) => !!x && x.trim()).length === 1;
}
const cleanContext = (c?: LaiContext | null): LaiContext | undefined => {
  if (!c) return undefined;
  const out: LaiContext = {};
  for (const k of ["order_id", "client_id", "case_id", "chat_room_id"] as const) if (c[k]) out[k] = c[k];
  return Object.keys(out).length ? out : undefined;
};

// ── Options ─────────────────────────────────────────────────────────
export type LaiOption = { key: string; label: string; hint: string };
function optionList(v: unknown): LaiOption[] {
  // Either ["uz", "ru"], [{code,label}], or {uz: "O'zbekcha"}.
  if (v && typeof v === "object" && !Array.isArray(v)) {
    return Object.entries(v as Dict).map(([key, label]) => ({ key, label: typeof label === "string" ? label : asStr(asDict(label).label ?? asDict(label).title), hint: asStr(asDict(label).description) }));
  }
  return asArr(v)
    .map((x) => {
      if (typeof x === "string") return { key: x, label: "", hint: "" };
      const d = asDict(x);
      return { key: asStr(d.key ?? d.code ?? d.id ?? d.value ?? d.name), label: asStr(d.label ?? d.title ?? d.name_uz ?? d.name), hint: asStr(d.description ?? d.hint ?? d.example) };
    })
    .filter((o) => o.key);
}

export type ReplyOptions = { languages: LaiOption[]; intents: LaiOption[]; tones: LaiOption[]; categories: LaiOption[]; variables: LaiOption[] };
export function normReplyOptions(raw: unknown): ReplyOptions {
  const d = asDict(raw);
  const tones = optionList(d.tones);
  return {
    languages: optionList(d.languages),
    intents: optionList(d.intents),
    tones: tones.length ? tones : [{ key: "formal", label: "", hint: "" }, { key: "friendly", label: "", hint: "" }],
    categories: optionList(d.categories),
    variables: optionList(d.variables ?? d.template_variables),
  };
}
export async function getReplyOptions(): Promise<ReplyOptions> {
  return normReplyOptions(await http("/lawyer/ai/options"));
}

// ── Templates ───────────────────────────────────────────────────────
export type ReplyTemplate = {
  key: string;
  id: string; // own templates only
  custom: boolean;
  title: string;
  category: string;
  language: string;
  intent: string;
  body: string;
  variables: string[];
};
export function normTemplate(raw: unknown): ReplyTemplate {
  const d = asDict(raw);
  const id = asStr(d.id ?? d.custom_id);
  const source = asStr(d.source ?? d.kind ?? d.origin).toLowerCase();
  const custom = source === "custom" || source === "own" || bool(d.is_custom) || bool(d.custom);
  const body = asStr(d.body ?? d.text ?? d.content ?? d.template);
  const vars = strList(d.variables ?? d.placeholders);
  return {
    key: asStr(d.key ?? d.template_key) || (custom && id ? `custom:${id}` : id),
    id: custom ? id || asStr(d.key).replace(/^custom:/, "") : id,
    custom,
    title: asStr(d.title ?? d.name ?? d.label),
    category: asStr(d.category),
    language: asStr(d.language ?? d.lang),
    intent: asStr(d.intent),
    body,
    variables: vars.length ? vars : [...new Set([...body.matchAll(/\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g)].map((m) => m[1]))],
  };
}
export async function listTemplates(f: { category?: string; language?: string } = {}): Promise<ReplyTemplate[]> {
  const q = new URLSearchParams();
  if (f.category) q.set("category", f.category);
  if (f.language) q.set("language", f.language);
  const qs = q.toString();
  return list(await http(`/lawyer/ai/templates${qs ? `?${qs}` : ""}`), "items", "templates", "data").map(normTemplate).filter((t) => t.key);
}
export async function getTemplate(key: string): Promise<ReplyTemplate> {
  const d = asDict(await http(`/lawyer/ai/templates/${enc(key)}`));
  return normTemplate(d.template ?? d);
}

export type Rendered = { text: string; missing: string[]; disclaimer: string };
export function normRendered(raw: unknown): Rendered {
  const d = asDict(raw);
  return { text: asStr(d.text ?? d.rendered ?? d.body), missing: strList(d.missing_variables), disclaimer: asStr(d.disclaimer) };
}
export async function renderTemplate(input: { template_key: string; language: string; context?: LaiContext | null; variables?: Record<string, string> }): Promise<Rendered> {
  const variables = Object.fromEntries(Object.entries(input.variables ?? {}).filter(([, v]) => v.trim()));
  const body: Dict = { template_key: input.template_key, language: input.language };
  const context = cleanContext(input.context);
  if (context) body.context = context;
  if (Object.keys(variables).length) body.variables = variables;
  return normRendered(await http("/lawyer/ai/templates/render", { method: "POST", body: JSON.stringify(body) }));
}

export const CUSTOM_TEMPLATE_LIMIT = 200;
export type CustomTemplateInput = { title: string; category: string; language: string; body: string; intent?: string };
export async function createCustomTemplate(input: CustomTemplateInput): Promise<ReplyTemplate> {
  const d = asDict(await http("/lawyer/ai/templates/custom", { method: "POST", body: JSON.stringify(input) }));
  return { ...normTemplate(d.template ?? d), custom: true };
}
export async function updateCustomTemplate(id: string, patch: Partial<CustomTemplateInput>): Promise<ReplyTemplate> {
  const d = asDict(await http(`/lawyer/ai/templates/custom/${enc(id)}`, { method: "PATCH", body: JSON.stringify(patch) }));
  return { ...normTemplate(d.template ?? d), custom: true };
}
export async function deleteCustomTemplate(id: string): Promise<void> {
  await http(`/lawyer/ai/templates/custom/${enc(id)}`, { method: "DELETE" });
}

// ── Reply suggestions ───────────────────────────────────────────────
export type Suggestion = { rank: number; text: string; rationale: string; riskNotes: string[]; riskCodes: string[]; missing: string[] };
export type Suggestions = { items: Suggestion[]; sent: boolean; disclaimer: string; mode: string };
export function normSuggestions(raw: unknown): Suggestions {
  const d = asDict(raw);
  const items = list(d.suggestions ?? d, "suggestions", "items")
    .map((x, i): Suggestion => {
      const s = asDict(x);
      return {
        rank: asNum(s.rank, i + 1),
        text: asStr(s.text ?? s.reply ?? s.content),
        rationale: asStr(s.rationale ?? s.reason),
        riskNotes: strList(s.risk_notes),
        riskCodes: strList(s.risk_codes),
        missing: strList(s.missing_variables),
      };
    })
    .filter((s) => s.text)
    .sort((a, b) => a.rank - b.rank);
  return { items, sent: d.sent === true, disclaimer: asStr(d.disclaimer), mode: asStr(d.mode) };
}
export type SuggestInput = { context: LaiContext; intent: string; tone: string; language: string; instruction?: string };
export async function suggestReplies(input: SuggestInput, signal?: AbortSignal): Promise<Suggestions> {
  const body = { context: cleanContext(input.context) ?? {}, intent: input.intent, tone: input.tone, language: input.language, instruction: (input.instruction ?? "").trim() };
  return normSuggestions(await http("/lawyer/ai/reply-suggestions", { method: "POST", body: JSON.stringify(body), signal }));
}

// ── Intake ──────────────────────────────────────────────────────────
export const PRACTICE_AREAS = ["family", "labor", "civil", "criminal", "administrative", "real_estate", "business", "migration", "inheritance"] as const;
export type IntakeOptions = { practiceAreas: LaiOption[]; languages: LaiOption[] };
export async function getIntakeOptions(): Promise<IntakeOptions> {
  const d = asDict(await http("/lawyer/ai/intake/options"));
  const areas = optionList(d.practice_areas ?? d.areas);
  return { practiceAreas: areas.length ? areas : PRACTICE_AREAS.map((key) => ({ key, label: "", hint: "" })), languages: optionList(d.languages) };
}

export type IntakeFact = { text: string; confidence: number | null; source: string };
export type IntakeQuestion = { id: string; question: string; why: string; answerType: string; choices: string[]; priority: number };
export type IntakeFlag = { code: string; text: string };
export type IntakeAnswer = { question_id: string; answer: string };
export type IntakeStep = {
  sessionId: string;
  practiceArea: string;
  knownFacts: IntakeFact[];
  missingFacts: string[];
  questions: IntakeQuestion[];
  redFlags: IntakeFlag[];
  documents: string[];
  progress: { answered: number; total: number; percent: number | null; ready: boolean };
  answers: (IntakeAnswer & { question: string })[];
  caseText: string;
  title: string;
  updatedAt: string;
  disclaimer: string;
};
const confidenceOf = (v: unknown): number | null => {
  const n = numOrNull(v);
  if (n !== null) return n > 1 ? Math.min(1, n / 100) : Math.max(0, n);
  const s = asStr(v).toLowerCase();
  return s === "high" ? 0.9 : s === "medium" ? 0.6 : s === "low" ? 0.3 : null;
};
export function normIntake(raw: unknown): IntakeStep {
  const root = asDict(raw);
  const d = root.session && typeof root.session === "object" ? { ...asDict(root.session), ...root } : root;
  const p = asDict(d.progress);
  const percent = numOrNull(p.percent ?? p.percentage);
  return {
    sessionId: asStr(d.session_id ?? d.id),
    practiceArea: asStr(d.practice_area),
    knownFacts: asArr(d.known_facts)
      .map((x) => {
        if (typeof x === "string") return { text: x, confidence: null, source: "" };
        const f = asDict(x);
        return { text: asStr(f.fact ?? f.text ?? f.value ?? f.label), confidence: confidenceOf(f.confidence), source: asStr(f.source) };
      })
      .filter((f) => f.text),
    missingFacts: strList(d.missing_facts),
    questions: asArr(d.next_questions)
      .map((x, i): IntakeQuestion => {
        const q = asDict(x);
        return {
          id: asStr(q.id ?? q.question_id) || `q${i + 1}`,
          question: asStr(q.question ?? q.text),
          why: asStr(q.why ?? q.reason),
          answerType: asStr(q.answer_type ?? q.type) || "text",
          choices: strList(q.choices ?? q.options),
          priority: asNum(q.priority, i + 1),
        };
      })
      .filter((q) => q.question)
      .sort((a, b) => a.priority - b.priority),
    redFlags: asArr(d.red_flags)
      .map((x) => (typeof x === "string" ? { code: "", text: x } : { code: asStr(asDict(x).code), text: asStr(asDict(x).message ?? asDict(x).text ?? asDict(x).title ?? asDict(x).label) }))
      .filter((f) => f.text),
    documents: strList(d.documents_to_request),
    progress: { answered: asNum(p.answered), total: asNum(p.total), percent, ready: bool(p.ready_for_summary ?? d.ready_for_summary) },
    answers: asArr(d.answers_so_far ?? d.answers)
      .map((x) => {
        const a = asDict(x);
        return { question_id: asStr(a.question_id ?? a.id), answer: asStr(a.answer ?? a.value), question: asStr(a.question) };
      })
      .filter((a) => a.question_id),
    caseText: asStr(d.case_text),
    title: asStr(d.title ?? d.summary_title),
    updatedAt: asStr(d.updated_at ?? d.created_at),
    disclaimer: asStr(d.disclaimer),
  };
}
export type IntakeInput = { session_id?: string; context?: LaiContext | null; case_text?: string; practice_area?: string; language: string; answers_so_far: IntakeAnswer[] };
export async function nextQuestions(input: IntakeInput, signal?: AbortSignal): Promise<IntakeStep> {
  const body: Dict = { language: input.language, answers_so_far: input.answers_so_far };
  if (input.session_id) body.session_id = input.session_id;
  const context = cleanContext(input.context);
  if (context) body.context = context;
  if (input.case_text?.trim()) body.case_text = input.case_text.trim();
  if (input.practice_area) body.practice_area = input.practice_area;
  return normIntake(await http("/lawyer/ai/intake/next-questions", { method: "POST", body: JSON.stringify(body), signal }));
}
export async function listIntakeSessions(): Promise<IntakeStep[]> {
  return list(await http("/lawyer/ai/intake/sessions"), "items", "sessions", "data").map(normIntake).filter((s) => s.sessionId);
}
export async function getIntakeSession(id: string): Promise<IntakeStep> {
  return normIntake(await http(`/lawyer/ai/intake/sessions/${enc(id)}`));
}
export async function deleteIntakeSession(id: string): Promise<void> {
  await http(`/lawyer/ai/intake/sessions/${enc(id)}`, { method: "DELETE" });
}
export type IntakeSummary = { text: string; saved: boolean; fileId: string; disclaimer: string };
export async function intakeSummary(id: string, opts: { save: boolean; folderId?: string }): Promise<IntakeSummary> {
  const body: Dict = { save: opts.save };
  if (opts.folderId) body.folder_id = opts.folderId;
  const d = asDict(await http(`/lawyer/ai/intake/sessions/${enc(id)}/summary`, { method: "POST", body: JSON.stringify(body) }));
  const file = asDict(d.file);
  return { text: asStr(d.summary ?? d.text), saved: bool(d.saved) || !!asStr(d.file_id ?? file.id), fileId: asStr(d.file_id ?? file.id), disclaimer: asStr(d.disclaimer) };
}

// ── Recordings ──────────────────────────────────────────────────────
export const RECORDING_STATUSES = ["queued", "processing", "done", "failed", "offered"] as const;
export type RecordingStatus = (typeof RECORDING_STATUSES)[number] | string;
export const RECORDING_MAX_BYTES = 100 * 1024 * 1024;
export const RECORDING_MAX_SECONDS = 180 * 60;

export type TranscriptVersion = { version: number; createdAt: string; source: string };
export type RecordingSummary = { summary: string; actionItems: string[]; keyFacts: string[]; disclaimer: string };
export type Recording = {
  id: string;
  title: string;
  status: RecordingStatus;
  clientId: string;
  clientName: string;
  orderId: string;
  caseId: string;
  language: string;
  durationSec: number;
  recordedAt: string;
  createdAt: string;
  consent: boolean | null;
  audioFileId: string;
  transcriptFileId: string;
  error: string;
  version: number;
  text: string | null;
  versions: TranscriptVersion[];
  summary: RecordingSummary | null;
  snippet: string;
};
const normVersions = (v: unknown): TranscriptVersion[] =>
  asArr(v)
    .map((x) => {
      if (typeof x === "number") return { version: x, createdAt: "", source: "" };
      const r = asDict(x);
      return { version: asNum(r.version ?? r.n ?? r.number), createdAt: asStr(r.created_at ?? r.saved_at), source: asStr(r.source ?? r.author ?? r.kind) };
    })
    .filter((x) => x.version > 0)
    .sort((a, b) => b.version - a.version);
export function normRecordingSummary(raw: unknown): RecordingSummary | null {
  if (!raw) return null;
  if (typeof raw === "string") return { summary: raw, actionItems: [], keyFacts: [], disclaimer: "" };
  const d = asDict(raw);
  const s = asDict(d.summary && typeof d.summary === "object" ? d.summary : d);
  const text = asStr(typeof d.summary === "string" ? d.summary : s.summary ?? s.text);
  const out = { summary: text, actionItems: strList(s.action_items ?? d.action_items), keyFacts: strList(s.key_facts ?? d.key_facts), disclaimer: asStr(d.disclaimer ?? s.disclaimer) };
  return out.summary || out.actionItems.length || out.keyFacts.length ? out : null;
}
export function normRecording(raw: unknown): Recording {
  const root = asDict(raw);
  const d = root.recording && typeof root.recording === "object" ? { ...root, ...asDict(root.recording) } : root;
  const client = asDict(d.client);
  const audio = asDict(d.audio ?? d.audio_file);
  const tr = d.transcript;
  const trD = asDict(tr);
  const text = typeof tr === "string" ? tr : typeof d.text === "string" ? (d.text as string) : typeof trD.text === "string" ? (trD.text as string) : null;
  return {
    id: asStr(d.id ?? d.recording_id),
    title: asStr(d.title ?? d.name),
    status: asStr(d.status).toLowerCase() || "queued",
    clientId: asStr(d.client_id ?? client.id),
    clientName: asStr(d.client_name ?? client.name ?? client.full_name),
    orderId: asStr(d.order_id),
    caseId: asStr(d.case_id),
    language: asStr(d.language),
    durationSec: asNum(d.duration_seconds ?? d.duration_sec ?? d.duration),
    recordedAt: asStr(d.recorded_at),
    createdAt: asStr(d.created_at),
    consent: typeof d.consent === "boolean" ? d.consent : typeof d.consent_given === "boolean" ? (d.consent_given as boolean) : null,
    audioFileId: asStr(d.audio_file_id ?? audio.id ?? audio.file_id ?? d.file_id),
    transcriptFileId: asStr(d.transcript_file_id ?? trD.file_id),
    error: asStr(d.error ?? d.error_message ?? d.failure_reason),
    version: asNum(trD.version ?? d.transcript_version ?? d.version),
    text,
    versions: normVersions(trD.versions ?? d.versions),
    summary: normRecordingSummary(d.summary ?? null),
    snippet: asStr(d.snippet ?? d.highlight ?? d.match),
  };
}

export type RecordingFilter = { client_id?: string; order_id?: string; case_id?: string; status?: string; date_from?: string; date_to?: string; page?: number };
export type RecordingPage = { items: Recording[]; page: number; pages: number; total: number };
export async function listRecordings(f: RecordingFilter = {}, signal?: AbortSignal): Promise<RecordingPage> {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v !== undefined && v !== "" && v !== null) q.set(k, String(v));
  const qs = q.toString();
  const raw = await http(`/lawyer/recordings${qs ? `?${qs}` : ""}`, { signal });
  const d = asDict(raw);
  const items = list(raw, "items", "recordings", "data").map(normRecording).filter((r) => r.id);
  const page = asNum(d.page, f.page ?? 1);
  const total = asNum(d.total ?? d.count, items.length);
  const size = asNum(d.page_size ?? d.limit, 0);
  const pages = asNum(d.pages ?? d.total_pages, size > 0 ? Math.max(1, Math.ceil(total / size)) : page);
  return { items, page, pages, total };
}
export async function searchRecordings(q: string, signal?: AbortSignal): Promise<Recording[]> {
  return list(await http(`/lawyer/recordings/search?q=${enc(q.trim())}`, { signal }), "items", "results", "recordings", "data").map(normRecording).filter((r) => r.id);
}
export async function getRecording(id: string, includeText = true): Promise<Recording> {
  return normRecording(await http(`/lawyer/recordings/${enc(id)}${includeText ? "?include_text=true" : ""}`));
}
export type Transcript = { text: string; version: number; versions: TranscriptVersion[] };
export function normTranscript(raw: unknown): Transcript {
  const d = asDict(raw);
  const t = asDict(d.transcript);
  return { text: asStr(d.text ?? t.text), version: asNum(d.version ?? t.version ?? d.current_version), versions: normVersions(d.versions ?? t.versions) };
}
export async function getTranscript(id: string): Promise<Transcript> {
  return normTranscript(await http(`/lawyer/recordings/${enc(id)}/transcript`));
}
export async function getTranscriptVersion(id: string, n: number): Promise<Transcript> {
  const t = normTranscript(await http(`/lawyer/recordings/${enc(id)}/versions/${n}`));
  return { ...t, version: t.version || n };
}
export async function saveTranscript(id: string, text: string, expectedVersion: number): Promise<Transcript> {
  const t = normTranscript(await http(`/lawyer/recordings/${enc(id)}/transcript`, { method: "PATCH", body: JSON.stringify({ text, expected_version: expectedVersion }) }));
  return { text: t.text || text, version: t.version || expectedVersion + 1, versions: t.versions };
}
export async function renameRecording(id: string, title: string): Promise<Recording> {
  return normRecording(await http(`/lawyer/recordings/${enc(id)}`, { method: "PATCH", body: JSON.stringify({ title: title.trim() }) }));
}
export async function retranscribe(id: string): Promise<Recording> {
  return normRecording(await http(`/lawyer/recordings/${enc(id)}/retranscribe`, { method: "POST" }));
}
export async function giveConsent(id: string): Promise<void> {
  await http(`/lawyer/recordings/${enc(id)}/consent`, { method: "POST", body: JSON.stringify({ consent: true }) });
}
export async function attachRecording(id: string, to: { folder_id?: string; client_id?: string }): Promise<void> {
  await http(`/lawyer/recordings/${enc(id)}/attach`, { method: "POST", body: JSON.stringify(to) });
}
export async function summarizeRecording(id: string): Promise<RecordingSummary> {
  return normRecordingSummary(await http(`/lawyer/recordings/${enc(id)}/summary`, { method: "POST" })) ?? { summary: "", actionItems: [], keyFacts: [], disclaimer: "" };
}
export async function acceptRecording(id: string): Promise<Recording> {
  return normRecording(await http(`/lawyer/recordings/${enc(id)}/accept`, { method: "POST" }));
}
export async function deleteRecording(id: string, keepTranscript: boolean): Promise<void> {
  await http(`/lawyer/recordings/${enc(id)}${keepTranscript ? "?keep_transcript=true" : ""}`, { method: "DELETE" });
}

export type UploadInput = {
  file: File;
  link: { kind: "client_id" | "order_id" | "case_id"; id: string };
  consent: boolean;
  language: "uz" | "ru";
  title?: string;
  recordedAt?: string;
};
// multipart: file, one of client_id|order_id|case_id, consent (true is
// required), language, title, recorded_at. Max 100 MB / 180 min.
export async function uploadRecording(input: UploadInput, opts: { onProgress?: (f: number) => void; signal?: AbortSignal } = {}): Promise<Recording> {
  const form = new FormData();
  form.append("file", input.file);
  form.append(input.link.kind, input.link.id);
  form.append("consent", input.consent ? "true" : "false");
  form.append("language", input.language);
  if (input.title?.trim()) form.append("title", input.title.trim());
  if (input.recordedAt) form.append("recorded_at", input.recordedAt);
  return normRecording(await httpUpload("/lawyer/recordings", form, opts));
}

// A realtime lawyer_recording.updated (or a notification's data): which
// recording, and its status when the event says so.
export function recordingEventOf(e: Dict): { id: string; status: string } | null {
  const r = asDict(e.recording ?? e.data ?? asDict(e.notification).data);
  const id = asStr(e.recording_id ?? r.recording_id ?? r.id ?? e.id);
  if (!id) return null;
  return { id, status: asStr(e.status ?? r.status).toLowerCase() };
}
