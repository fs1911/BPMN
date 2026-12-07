// Builds the Word template for capturing a process (public/vorlagen/…docx).
// Employees fill it in; uploaded in FlowCraft ("Word / PDF / Foto laden"),
// the AI models it. Each table maps to what the AI needs (see the rule
// "Prozessaufnahme" in src/core/ai/graph-schema.ts) — change both together.
// Usage: node scripts/make-capture-template.cjs [out.docx]
const fs = require("node:fs");
const {
  AlignmentType, BorderStyle, Document, Footer, Header, HeadingLevel, LevelFormat, Packer, PageNumber, PageOrientation,
  Paragraph, ShadingType, Table, TableCell, TableRow, TextRun, VerticalAlign, WidthType,
} = require("docx");

const OUT = process.argv[2] ?? "public/vorlagen/FlowCraft-Prozessaufnahme.docx";
const FONT = "Arial";
const ACCENT = "2F6DF6";
const HEAD_FILL = "DBE7FF";
const EXAMPLE = "7A8594";
// A4 landscape: 16838 × 11906 DXA, margins 1.5 cm (850) → content width 15138
const CONTENT = 16838 - 2 * 850;
const border = { style: BorderStyle.SINGLE, size: 4, color: "B8C2D0" };
const borders = { top: border, bottom: border, left: border, right: border };

const p = (text, opts = {}) =>
  new Paragraph({ spacing: { after: opts.after ?? 80 }, children: [].concat(text).map((t) => (typeof t === "string" ? new TextRun({ text: t, ...opts.run }) : t)) });
const bullet = (text) => new Paragraph({ numbering: { reference: "bullets", level: 0 }, spacing: { after: 40 }, children: [].concat(text).map((t) => (typeof t === "string" ? new TextRun(t) : t)) });
const b = (text) => new TextRun({ text, bold: true });
const h1 = (text) => new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(text)] });
// the hint above a table stays on the page of its table
const hint = (text) => new Paragraph({ keepNext: true, spacing: { after: 100 }, children: [new TextRun({ text, italics: true, color: "5B6675", size: 19 })] });

function cell(text, width, { head = false, example = false, fill } = {}) {
  return new TableCell({
    borders,
    width: { size: width, type: WidthType.DXA },
    shading: head || fill ? { fill: fill ?? HEAD_FILL, type: ShadingType.CLEAR, color: "auto" } : undefined,
    margins: { top: 60, bottom: 60, left: 100, right: 100 },
    verticalAlign: VerticalAlign.TOP,
    children: String(text)
      .split("\n")
      .map((line) => new Paragraph({ spacing: { after: 0 }, children: [new TextRun({ text: line, bold: head, italics: example, color: example ? EXAMPLE : undefined, size: head ? 19 : 20 })] })),
  });
}

/** table with a header row, example rows (grey, Nr "Bsp.") and empty rows to fill in */
function table(columns, { examples = [], empty = 6 } = {}) {
  const total = columns.reduce((s, c) => s + c.w, 0);
  const widths = columns.map((c) => Math.round((c.w / total) * CONTENT));
  widths[widths.length - 1] += CONTENT - widths.reduce((s, w) => s + w, 0);
  const rows = [
    new TableRow({ tableHeader: true, cantSplit: true, children: columns.map((c, i) => cell(c.title, widths[i], { head: true })) }),
    ...examples.map((r) => new TableRow({ cantSplit: true, children: r.map((v, i) => cell(v, widths[i], { example: true })) })),
    ...Array.from({ length: empty }, () => new TableRow({ cantSplit: true, height: { value: 420, rule: "atLeast" }, children: widths.map((w) => cell("", w)) })),
  ];
  return new Table({ width: { size: CONTENT, type: WidthType.DXA }, columnWidths: widths, rows });
}

/**
 * two-column form: label with its hint (grey, small) | empty answer cell.
 * The hint stays out of the answer cell: an unanswered field must read as
 * empty, not as the hint.
 */
function form(fields) {
  const widths = [Math.round(CONTENT * 0.34), CONTENT - Math.round(CONTENT * 0.34)];
  const label = (text, help) =>
    new TableCell({
      borders,
      width: { size: widths[0], type: WidthType.DXA },
      shading: { fill: HEAD_FILL, type: ShadingType.CLEAR, color: "auto" },
      margins: { top: 60, bottom: 60, left: 100, right: 100 },
      children: [
        new Paragraph({ spacing: { after: 0 }, children: [new TextRun({ text, bold: true, size: 19 })] }),
        ...(help ? [new Paragraph({ spacing: { after: 0 }, children: [new TextRun({ text: `(${help})`, italics: true, color: "5B6675", size: 16 })] })] : []),
      ],
    });
  return new Table({
    width: { size: CONTENT, type: WidthType.DXA },
    columnWidths: widths,
    rows: fields.map(([text, help]) => new TableRow({ cantSplit: true, height: { value: 460, rule: "atLeast" }, children: [label(text, help), cell("", widths[1])] })),
  });
}

const spacer = () => new Paragraph({ spacing: { after: 120 }, children: [] });

const children = [
  new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun("Prozessaufnahme")] }),
  p([new TextRun({ text: "Ein Formular pro Prozess. ", bold: true }), "Ausfüllen in Stichworten – ganze Sätze sind nicht nötig. Graue Beispiele dürfen stehen bleiben oder überschrieben werden; sie werden beim Einlesen ignoriert. Fehlen Zeilen: in der letzten Zelle einer Tabelle die Tabulatortaste drücken."]),
  p(["Danach in FlowCraft unter ", b("KI-Modellierung → „Word / PDF / Foto laden“"), " hochladen. Die KI zeichnet daraus das BPMN-Diagramm und stellt Rückfragen, wo etwas fehlt."]),

  h1("So füllen Sie es richtig aus"),
  bullet([b("Ein Schritt = eine Tätigkeit einer Rolle. "), "„Rechnung prüfen“ – nicht „Rechnung prüfen und weiterleiten“. Zwei Rollen = zwei Schritte."]),
  bullet([b("Tätigkeit als „Gegenstand + Verb“: "), "„Bestellung erfassen“, „Offerte freigeben“."]),
  bullet([b("Rolle statt Person: "), "„Kreditorenbuchhaltung“, „Projektleiter“ – keine Namen."]),
  bullet([b("„Weiter mit“ immer ausfüllen: "), "Nummer des nächsten Schritts, „E1“ für eine Entscheidung, „Ende: …“ mit dem Ergebnis, oder mehrere Nummern mit „gleichzeitig“ (z. B. „4 + 5 gleichzeitig“)."]),
  bullet([b("Entscheidungen als Frage "), "mit allen möglichen Antworten und wohin es jeweils weitergeht – auch „Nein“."]),
  bullet([b("Systeme beim Schritt nennen, "), "in dem sie benutzt werden (Abacus, DocuWare, Sorba, A3 …)."]),
  bullet([b("Den heutigen Ablauf beschreiben, "), "nicht den gewünschten. Verbesserungsideen gehören in Teil 6."]),

  h1("1  Steckbrief"),
  form([
    ["Prozessname", "Gegenstand + Verb, z. B. „Kreditorenrechnung verarbeiten“"],
    ["Zweck", "Wozu gibt es den Prozess? Ein Satz."],
    ["Geltungsbereich", "Für wen / wo gilt er? Gesellschaften, Standorte, Abteilungen"],
    ["Prozesseigner", "Rolle, die für den Prozess verantwortlich ist"],
    ["Auslöser (Start)", "Was startet den Prozess? Ereignis („Rechnung trifft ein“), Termin („jeden Freitag“) oder Anfrage"],
    ["Ergebnis(se) (Ende)", "Womit ist er fertig? Alle möglichen Ausgänge, z. B. „Rechnung bezahlt“, „Rechnung zurückgewiesen“"],
    ["Beteiligte Rollen", "Alle Rollen/Abteilungen, die im Ablauf etwas tun"],
    ["Systeme / Programme", "z. B. Abacus, DocuWare, Sorba, A3, Excel"],
    ["Externe Partner", "Kunde, Lieferant, Bank, Behörde … – nur wer Informationen schickt oder erhält"],
    ["Häufigkeit / Menge", "z. B. 300 Rechnungen pro Monat (optional)"],
    ["Ausgefüllt von / Datum", ""],
  ]),

  h1("2  Ablauf"),
  hint("Ein Schritt pro Zeile, in der Reihenfolge, in der gearbeitet wird. „Weiter mit“: Nummer des nächsten Schritts, „E1“ für eine Entscheidung aus Teil 3, „Ende: <Ergebnis>“, oder „4 + 5 gleichzeitig“."),
  table(
    [
      { title: "Nr", w: 5 },
      { title: "Tätigkeit (Gegenstand + Verb)", w: 26 },
      { title: "Wer? (Rolle)", w: 17 },
      { title: "System", w: 13 },
      { title: "Weiter mit", w: 12 },
      { title: "Dokumente / Daten", w: 15 },
      { title: "Bemerkung (Frist, Dauer …)", w: 17 },
    ],
    {
      examples: [
        ["Bsp.", "Rechnung erfassen", "Kreditorenbuchhaltung", "DocuWare", "2", "Rechnung (PDF)", ""],
        ["Bsp.", "Rechnung visieren", "Visumsverantwortlicher", "Abacus", "E1", "", "innert 5 Tagen"],
      ],
      empty: 14,
    },
  ),

  h1("3  Entscheidungen"),
  hint("Jede Stelle, an der es je nach Situation anders weitergeht. Im Ablauf bei „Weiter mit“ die Nummer (E1, E2 …) eintragen."),
  table(
    [
      { title: "Nr", w: 6 },
      { title: "Frage", w: 30 },
      { title: "Antwort → weiter mit", w: 40 },
      { title: "Wer entscheidet?", w: 24 },
    ],
    { examples: [["Bsp.", "Rechnung korrekt?", "Ja → 4\nNein → 3", "Visumsverantwortlicher"]], empty: 5 },
  ),

  h1("4  Warten, Fristen und Ausnahmen"),
  hint("Was kann während eines Schritts passieren oder ausbleiben? Antwort fehlt, Frist läuft ab, Fehler, Abbruch."),
  table(
    [
      { title: "Bei Schritt", w: 10 },
      { title: "Was passiert / bleibt aus?", w: 35 },
      { title: "Was wird dann gemacht? (weiter mit)", w: 55 },
    ],
    { examples: [["Bsp. 2", "Kein Visum nach 5 Tagen", "Erinnerung an Visumsverantwortlichen, weiter mit 2"]], empty: 4 },
  ),

  h1("5  Übergaben an andere Prozesse und Partner"),
  hint("Was wird an wen geschickt oder kommt von wem? Auch andere interne Prozesse (z. B. „geht an Zahlungslauf“)."),
  table(
    [
      { title: "Bei Schritt", w: 10 },
      { title: "Was (Information, Dokument)?", w: 35 },
      { title: "An / von wem?", w: 30 },
      { title: "Wie? (Mail, Post, System)", w: 25 },
    ],
    { examples: [["Bsp. 3", "Rückweisung mit Begründung", "an Lieferant", "Mail"]], empty: 4 },
  ),

  h1("6  Probleme und Ideen"),
  hint("Was läuft heute schlecht, dauert lange, wird doppelt gemacht oder von Hand abgetippt? Ideen zur Verbesserung oder Automatisierung. Wird im Diagramm nicht eingebaut, sondern als Vorschlag gezeigt."),
  table(
    [
      { title: "Bei Schritt", w: 10 },
      { title: "Problem heute", w: 45 },
      { title: "Idee / Vorschlag", w: 45 },
    ],
    { examples: [["Bsp. 1", "Rechnungsdaten werden von Hand ins Abacus abgetippt", "Automatisch aus DocuWare übernehmen"]], empty: 4 },
  ),

  h1("7  Offene Fragen"),
  hint("Was ist unklar oder wird unterschiedlich gemacht?"),
  table([{ title: "Frage", w: 70 }, { title: "Wer kann sie beantworten?", w: 30 }], { empty: 3 }),

  h1("Vor dem Abgeben prüfen"),
  bullet("Es ist genau ein Prozess beschrieben (eigener Auslöser, eigenes Ergebnis)."),
  bullet("Auslöser und alle Ergebnisse stehen im Steckbrief."),
  bullet("Jeder Schritt hat eine Rolle und „Weiter mit“."),
  bullet("Jede Entscheidung hat eine Frage und für jede Antwort ein „weiter mit“."),
  bullet("Jeder Weg endet mit „Ende: …“."),
  bullet("Systeme stehen beim Schritt, in dem sie benutzt werden."),
];

const doc = new Document({
  creator: "FlowCraft",
  title: "Prozessaufnahme",
  description: "Vorlage zur Aufnahme eines Prozesses für FlowCraft",
  styles: {
    default: { document: { run: { font: FONT, size: 20 } } },
    paragraphStyles: [
      { id: "Title", name: "Title", basedOn: "Normal", run: { font: FONT, size: 40, bold: true, color: ACCENT }, paragraph: { spacing: { before: 0, after: 160 }, keepNext: true } },
      { id: "Heading1", name: "Heading 1", basedOn: "Normal", next: "Normal", quickFormat: true, run: { font: FONT, size: 26, bold: true, color: "1C2530" }, paragraph: { spacing: { before: 280, after: 100 }, keepNext: true, outlineLevel: 0 } },
    ],
  },
  numbering: { config: [{ reference: "bullets", levels: [{ level: 0, format: LevelFormat.BULLET, text: "•", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 400, hanging: 260 } } } }] }] },
  sections: [
    {
      properties: { page: { size: { width: 11906, height: 16838, orientation: PageOrientation.LANDSCAPE }, margin: { top: 850, bottom: 850, left: 850, right: 850 } } },
      headers: { default: new Header({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: "Prozessaufnahme für FlowCraft", color: "8A94A3", size: 16 })] })] }) },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: "Seite ", color: "8A94A3", size: 16 }), new TextRun({ children: [PageNumber.CURRENT], color: "8A94A3", size: 16 })] })] }) },
      children: children.flatMap((c) => (c instanceof Table ? [c, spacer()] : [c])),
    },
  ],
});

Packer.toBuffer(doc).then((buf) => {
  fs.writeFileSync(OUT, buf);
  console.log(`${OUT}: ${Math.round(buf.length / 1024)} KB`);
});
