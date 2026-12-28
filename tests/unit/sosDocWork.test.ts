import { describe, expect, it } from "vitest";
import { docFileName, docWorkspaceOf, isBareTemplate, openPlaces, workDelay } from "@/lib/services/sosDocWork";
import { bareTitle, attendanceStage, urgentDocItemOf } from "@/lib/services/workspaceSos";

const T = "SHIKOYAT\n[F.I.O.] tomonidan\n[voqea bayoni]\n[F.I.O.]";

describe("an urgent document's window", () => {
  it("lists the sample's own open places and the assistant's question, once each", () => {
    expect(openPlaces(T, "Aliyev tomonidan [voqea bayoni]")).toEqual(["[voqea bayoni]"]);
    expect(openPlaces(T, "Matn [Aniqlashtiring]")).toEqual(["[aniqlashtiring]"]);
    // Brackets of the advocate's own are theirs to keep.
    expect(openPlaces(T, "Qaror [2-ilova] asosida")).toEqual([]);
    expect(openPlaces(T, T)).toEqual(["[F.I.O.]", "[voqea bayoni]"]);
  });
  it("knows the untouched sample", () => {
    expect(isBareTemplate(T, ` ${T}\n`)).toBe(true);
    expect(isBareTemplate("", "")).toBe(false);
  });
  it("reads the assistant's state without its codes", () => {
    const st = (agent_state: string, agent_text = "") => docWorkspaceOf({ id: "1", agent_state, agent_text }).agent;
    expect([st("queued"), st("running"), st("ready", "x"), st("ready"), st("failed"), st("manual"), st("closed")]).toEqual(["writing", "writing", "ready", "none", "none", "none", "none"]);
  });
  it("takes a file only from the backend's own document routes", () => {
    const f = (docx: string) => urgentDocItemOf({ id: "1", files: { docx } }).files.docx;
    expect(f("/workspace/urgent-documents/1/file/docx")).toBe("/workspace/urgent-documents/1/file/docx");
    expect(f("https://evil.test/a.docx")).toBe("");
    expect(f("/workspace/urgent-documents/../../admin")).toBe("");
  });
  it("shows a trial without a price and without the server's mark in its name", () => {
    const it0 = urgentDocItemOf({ id: "1", trial: true, amount: 0, title: "Sinov · Ariza" });
    expect([it0.trial, it0.price, it0.title]).toEqual([true, null, "Ariza"]);
    expect(bareTitle("Sinovdan o‘tgan")).toBe("Sinovdan o‘tgan");
    expect(attendanceStage("calling")).toBe("calling");
  });
  it("waits longer after each failure and names files safely", () => {
    expect([0, 1, 2, 9].map((n) => workDelay(n))).toEqual([4000, 8000, 16000, 30000]);
    expect(docFileName('Ariza: "A/B"', "docx")).toBe("Ariza A B .docx".replace(" .", "."));
  });
});
