// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import mammoth from "mammoth";
import { htmlToMarkdown } from "../src/core/convert/html-to-markdown";
import { stripCaptureExamples } from "../src/ui/import/document";
import { GRAPH_SYSTEM_PROMPT } from "../src/core/ai/graph-schema";

/**
 * The capture form employees fill in (public/vorlagen/FlowCraft-Prozessaufnahme.docx,
 * built by scripts/make-capture-template.cjs): read exactly as FlowCraft reads
 * an uploaded Word file, it must reach the AI as clear tables — headers kept,
 * examples and empty rows gone, no filling hint taken for an answer.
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
  it("reaches the AI with every section and its table headers", async () => {
    const md = await asMarkdown();
    expect(md).toContain("Prozessaufnahme");
    for (const section of ["1 Steckbrief", "2 Ablauf", "3 Entscheidungen", "4 Warten, Fristen und Ausnahmen", "5 Übergaben", "6 Probleme und Ideen", "7 Offene Fragen"])
      expect(md, section).toContain(`# ${section}`);
    const plain = md.replace(/\*/g, "");
    expect(plain).toMatch(/\| *Nr *\| *Tätigkeit \(Gegenstand \+ Verb\) *\| *Wer\? \(Rolle\) *\| *System *\| *Weiter mit *\|/);
    expect(plain).toMatch(/\| *Nr *\| *Frage *\| *Antwort → weiter mit *\|/);
  });

  it("examples and empty rows are dropped; hints stay out of the answers", async () => {
    const md = await asMarkdown();
    expect(md).not.toMatch(/Bsp\./);
    expect(md).not.toContain("Rechnung visieren");
    expect(md.replace(/ /g, " ")).not.toMatch(/^\|(\s*\|)+\s*$/m);
    // a Steckbrief row: the hint sits with the label, the answer cell is empty
    const zweck = md.split("\n").find((l) => l.includes("Zweck"))!;
    expect(zweck).toMatch(/Wozu gibt es den Prozess/);
    expect(zweck.split("|").map((c) => c.replace(/ /g, "").trim()).filter(Boolean)).toHaveLength(1);
  });

  it("filled in: the rows employees wrote survive", () => {
    const filled = [
      "| Nr | Tätigkeit (Gegenstand + Verb) | Wer? (Rolle) | System | Weiter mit |",
      "| --- | --- | --- | --- | --- |",
      "| *Bsp.* | *Rechnung erfassen* | *Kreditorenbuchhaltung* | *DocuWare* | *2* |",
      "| 1 | Bestellung erfassen | Einkauf | Abacus | E1 |",
      "|   |   |  |  |  |",
      "| Bsp. 2 | Kein Visum nach 5 Tagen | Erinnerung |",
    ].join("\n");
    expect(stripCaptureExamples(filled).split("\n")).toEqual([
      "| Nr | Tätigkeit (Gegenstand + Verb) | Wer? (Rolle) | System | Weiter mit |",
      "| --- | --- | --- | --- | --- |",
      "| 1 | Bestellung erfassen | Einkauf | Abacus | E1 |",
    ]);
  });

  it("the AI knows the form: flows from 'Weiter mit', decisions, deadlines, ideas, examples ignored", () => {
    expect(GRAPH_SYSTEM_PROMPT).toMatch(/titled "Prozessaufnahme" is the FlowCraft capture form/);
    expect(GRAPH_SYSTEM_PROMPT).toMatch(/"Weiter mit" gives the flows exactly/);
    expect(GRAPH_SYSTEM_PROMPT).toMatch(/"3 Entscheidungen": each row is an exclusiveGateway/);
    expect(GRAPH_SYSTEM_PROMPT).toMatch(/"6 Probleme und Ideen": not part of the graph/);
    expect(GRAPH_SYSTEM_PROMPT).toMatch(/starts with "Bsp\." are examples/);
    expect(GRAPH_SYSTEM_PROMPT).toMatch(/bracketed text under a label is a filling hint, never an answer/);
  });
});
