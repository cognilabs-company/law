// One urgent document in work (SOS_2_WEB_2026-12-28.md §2–5): the shared
// window both sides read, the advocate's saves, the Word editor and the final
// files. Editor addresses and tokens go straight to the editor and are never
// logged or kept.
import { asDict, asNum, asStr, http, httpBlob, type Dict } from "@/lib/http";
import { urgentDocItemOf, type UrgentDocItem } from "./workspaceSos";

const D = (key: string) => `/workspace/urgent-documents/${encodeURIComponent(key)}`;

// queued / running: the assistant is writing; ready: there is something to
// look at; failed / manual: the advocate writes alone.
export type AgentState = "writing" | "ready" | "none";
export type DocWorkspace = {
  item: UrgentDocItem;
  template: string;
  agent: AgentState;
  agentText: string;
  /** A Word session is open somewhere, or still being saved. */
  editorSession: string;
  hasDocx: boolean;
};
export function docWorkspaceOf(raw: unknown): DocWorkspace {
  const d = asDict(raw);
  const st = asStr(d.agent_state).toLowerCase();
  const agentText = typeof d.agent_text === "string" ? d.agent_text : "";
  return {
    item: urgentDocItemOf(d),
    template: typeof d.template_text === "string" ? d.template_text : "",
    agent: st === "queued" || st === "running" ? "writing" : st === "ready" && agentText.trim() ? "ready" : "none",
    agentText,
    editorSession: asStr(d.editor_session),
    hasDocx: d.has_saved_docx === true,
  };
}
export async function getDocWorkspace(key: string, signal?: AbortSignal): Promise<DocWorkspace> {
  return docWorkspaceOf(await http(`${D(key)}/workspace`, { signal }));
}

// The places the sample leaves open. The server refuses to deliver a text
// that still has one of the sample's own (or the assistant's "find out"), so
// the same list is shown before asking it.
const ASK = "[aniqlashtiring]";
export function openPlaces(template: string, text: string): string[] {
  const own = [...new Set([...(template.match(/\[[^\]\n]+\]/g) ?? []), ASK])];
  const low = text.toLocaleLowerCase();
  return own.filter((l) => low.includes(l.toLocaleLowerCase()));
}
export const isBareTemplate = (template: string, text: string): boolean => !!template.trim() && template.trim() === text.trim();

export type EditorOpen = { config: Dict; serverUrl: string; sessionId: string };
export async function openDocEditor(key: string, revision: number): Promise<EditorOpen> {
  const d = asDict(await http(`${D(key)}/editor`, { method: "POST", body: JSON.stringify({ revision }) }));
  return { config: asDict(d.config), serverUrl: asStr(d.document_server_url).replace(/\/+$/, ""), sessionId: asStr(d.session_id) };
}
/** Only when the advocate gives up what was not saved. */
export async function releaseDocEditor(key: string, sessionId: string, revision: number): Promise<number> {
  return asNum(asDict(await http(`${D(key)}/editor/release`, { method: "POST", body: JSON.stringify({ session_id: sessionId, revision, discard_unsaved: true }) })).revision, revision);
}

export type FileKind = "docx" | "pdf";
export async function getDocFile(it: Pick<UrgentDocItem, "key" | "files">, kind: FileKind): Promise<Blob> {
  return httpBlob(it.files[kind] || `${D(it.key)}/file/${kind}`);
}
export const getDocTemplate = (url: string): Promise<Blob> => httpBlob(url);
/** A name for the saved file: its title, without what a file name cannot hold. */
export const docFileName = (title: string, kind: FileKind): string => `${title.replace(/[\\/:*?"<>|\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 90) || "SOS"}.${kind}`;

// 3–5 s while something is awaited, longer after each failure in a row.
export const workDelay = (fails: number, base = 4000): number => Math.min(30_000, base * 2 ** Math.max(0, fails));
