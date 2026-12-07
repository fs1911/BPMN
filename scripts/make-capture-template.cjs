// Builds the Word form for capturing a process (public/vorlagen/…docx).
// Deliberately short: employees tell their process line by line in plain
// language; BPMN (gateways, events) is the AI's job. Uploaded in FlowCraft
// ("Word / PDF / Foto laden") it is modelled by the rule "Prozessaufnahme"
// in src/core/ai/graph-schema.ts — change both together.
// Usage: node scripts/make-capture-template.cjs [out.docx]
const fs = require("node:fs");
const { AlignmentType, BorderStyle, Document, Footer, LevelFormat, Packer, PageNumber, Paragraph, TextRun } = require("docx");

const OUT = process.argv[2] ?? "public/vorlagen/FlowCraft-Prozessaufnahme.docx";
const FONT = "Arial";
const ACCENT = "2F6DF6";
const GREY = "6B7787";

const run = (text, o = {}) => new TextRun({ text, ...o });
const para = (children, o = {}) => new Paragraph({ spacing: { after: o.after ?? 80, before: o.before ?? 0 }, keepNext: o.keepNext, children: [].concat(children).map((c) => (typeof c === "string" ? run(c) : c)) });
/** a section heading */
const h = (text) => new Paragraph({ spacing: { before: 280, after: 60 }, keepNext: true, children: [run(text, { bold: true, size: 26, color: "1C2530" })] });
/** grey help line under a heading (in brackets: never read as an answer) */
const help = (text) => para(run(`(${text})`, { italics: true, color: GREY, size: 18 }), { keepNext: true, after: 60 });
/** an empty line to write on (underlined) */
const line = () =>
  new Paragraph({ spacing: { after: 0, before: 120 }, border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: "B8C2D0", space: 1 } }, children: [run("")] });
/** one of the four short questions: question, help, two lines to write on */
const question = (q, hint) => [para(run(q, { bold: true }), { before: 160, after: 0, keepNext: true }), help(hint), line()];
/** an empty numbered line of the flow */
// (no line under each: Word merges the borders of consecutive paragraphs into one box)
const step = () => new Paragraph({ numbering: { reference: "steps", level: 0 }, spacing: { after: 0, before: 160 }, children: [run("")] });
const example = (text) => para(run(text, { italics: true, color: GREY, size: 19 }), { after: 20 });

const children = [
  para(run("Prozessaufnahme", { bold: true, size: 40, color: ACCENT }), { after: 60 }),
  para([run("Erzählen Sie den Ablauf so, wie er heute läuft – in Stichworten, eine Zeile pro Schritt. "), run("Aus dem Text zeichnet FlowCraft das Diagramm.", { color: GREY })], { after: 60 }),
  para(run("Ausgefüllt von / Datum:", { color: GREY, size: 18 }), { after: 60 }),

  ...question("Wie heisst der Prozess?", "z. B. Kreditorenrechnung verarbeiten"),
  ...question("Was startet ihn?", "z. B. Rechnung trifft ein · jeden Freitag · Kunde fragt an"),
  ...question("Wann ist er fertig? (alle möglichen Ergebnisse)", "z. B. Rechnung bezahlt · Rechnung zurückgewiesen"),
  ...question("Wer arbeitet mit, welche Programme?", "z. B. Kreditorenbuchhaltung, Visumsverantwortlicher · Abacus, DocuWare"),

  h("So läuft es ab"),
  para([run("Eine Zeile pro Schritt: "), run("Wer macht was (womit)", { bold: true }), run(". Gibt es Varianten: "), run("Wenn …, dann …, sonst …", { bold: true }), run(". Muss etwas wiederholt werden: "), run("zurück zu …", { bold: true }), run(".")], { after: 40, keepNext: true }),
  example("Beispiel:  Kreditorenbuchhaltung erfasst die Rechnung im DocuWare."),
  example("Beispiel:  Visumsverantwortlicher prüft die Rechnung. Wenn sie stimmt, visiert er sie im Abacus, sonst geht sie zurück an den Lieferanten."),
  example("Beispiel:  Wenn nach 5 Tagen kein Visum da ist, erinnert die Buchhaltung den Visumsverantwortlichen."),
  // more lines: Enter at the end of the list continues the numbering
  ...Array.from({ length: 10 }, step),

  h("Was läuft heute schlecht? Ideen?"),
  help("Doppelte Arbeit, Abtippen, Warten, Medienbrüche – wird als Vorschlag gezeigt, nicht ins Diagramm eingebaut"),
  line(),
  line(),

  h("Was ist unklar?"),
  help("Fragen, die noch jemand beantworten muss"),
  line(),
];

const doc = new Document({
  creator: "FlowCraft",
  title: "Prozessaufnahme",
  description: "Kurzformular zur Aufnahme eines Prozesses für FlowCraft",
  styles: { default: { document: { run: { font: FONT, size: 21 } } } },
  numbering: {
    config: [{ reference: "steps", levels: [{ level: 0, format: LevelFormat.DECIMAL, text: "%1.", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 440, hanging: 440 } } } }] }],
  },
  sections: [
    {
      // A4 portrait, 2 cm margins
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 } } },
      footers: {
        default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [run("Prozessaufnahme für FlowCraft · Seite ", { color: "8A94A3", size: 16 }), new TextRun({ children: [PageNumber.CURRENT], color: "8A94A3", size: 16 })] })] }),
      },
      children,
    },
  ],
});

Packer.toBuffer(doc).then((buf) => {
  fs.writeFileSync(OUT, buf);
  console.log(`${OUT}: ${Math.round(buf.length / 1024)} KB`);
});
