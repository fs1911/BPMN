// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import mammoth from "mammoth";
import { htmlToMarkdown } from "../src/core/convert/html-to-markdown";
import { stripCaptureExamples } from "../src/ui/import/document";
import { GRAPH_SYSTEM_PROMPT } from "../src/core/ai/graph-schema";

/**
 * The short capture form employees fill in (public/vorlagen/FlowCraft-Prozessaufnahme.docx,
 * built by scripts/make-capture-template.cjs): four questions, the flow as a
 * numbered list in plain language, problems/ideas, open questions. Read
 * exactly as FlowCraft reads an uploaded Word file, the AI gets the questions
 * and what was written — no examples, no filling hints.
 */
const FILE = "public/vorlagen/FlowCraft-Prozessaufnahme.docx";

async function asMarkdown(): Promise<string> {
  // the project has no Node type definitions: load fs untyped (tests run in Node)
  const fsModule = "node:fs";
  const { readFileSync } = await import(/* @vite-ignore */ fsModule);
  const { value: html } = await mammoth.convertToHtml({ buffer: readFileSync(FILE) });
  return stripCaptureExamples(htmlToMarkdown(html));
}

describe("capture form (Prozessaufnahme)", () => {
  it("reaches the AI with its questions and sections", async () => {
    const md = await asMarkdown();
    for (const s of ["Prozessaufnahme", "Wie heisst der Prozess?", "Was startet ihn?", "Wann ist er fertig?", "Wer arbeitet mit, welche Programme?", "So läuft es ab", "Was läuft heute schlecht? Ideen?", "Was ist unklar?"])
      expect(md, s).toContain(s);
  });

  it("examples and filling hints stay out", async () => {
    const md = await asMarkdown();
    expect(md).not.toContain("Beispiel:");
    expect(md).not.toContain("Visumsverantwortlicher prüft die Rechnung");
    expect(md).not.toContain("z. B. Kreditorenrechnung verarbeiten");
    expect(md).not.toContain("Medienbrüche");
  });

  it("filled in: what employees wrote survives, including their own brackets", () => {
    const filled = [
      "**Was startet ihn?**",
      "",
      "*(z. B. Rechnung trifft ein · jeden Freitag · Kunde fragt an)*",
      "",
      "Rechnung trifft per Mail ein (meist PDF)",
      "",
      "*Beispiel: Kreditorenbuchhaltung erfasst die Rechnung im DocuWare.*",
      "",
      "1. Kreditorenbuchhaltung erfasst die Rechnung im DocuWare.",
      "2. Visum prüft. Wenn ok, visieren, sonst zurück an Lieferant.",
      "| *Bsp.* | *Rechnung erfassen* | *Kreditorenbuchhaltung* |",
      "|   |   |  |",
    ].join("\n");
    expect(stripCaptureExamples(filled).split("\n").filter(Boolean)).toEqual([
      "**Was startet ihn?**",
      "Rechnung trifft per Mail ein (meist PDF)",
      "1. Kreditorenbuchhaltung erfasst die Rechnung im DocuWare.",
      "2. Visum prüft. Wenn ok, visieren, sonst zurück an Lieferant.",
    ]);
  });

  it("the AI knows the form: plain language to events and gateways", () => {
    expect(GRAPH_SYSTEM_PROMPT).toMatch(/titled "Prozessaufnahme" is the FlowCraft capture form, written by employees in plain language/);
    expect(GRAPH_SYSTEM_PROMPT).toMatch(/"Wenn …, dann …, sonst …" \/ "falls" \/ "ob" is a decision/);
    expect(GRAPH_SYSTEM_PROMPT).toMatch(/"Zurück zu …" \/ "nochmals" is a rework loop/);
    expect(GRAPH_SYSTEM_PROMPT).toMatch(/"Was läuft heute schlecht\? Ideen\?": not part of the graph/);
    expect(GRAPH_SYSTEM_PROMPT).toMatch(/Text in brackets under a question is a filling hint, never an answer/);
    // copies of the earlier table form still work
    expect(GRAPH_SYSTEM_PROMPT).toMatch(/Earlier copies of the form used tables/);
  });
});
