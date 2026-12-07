import { chromium } from "playwright";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

// The capture form in the app: the download link serves the short Word form;
// filled in like an employee would (an answer, two lines of the flow in plain
// language) and uploaded with "Word / PDF / Foto laden", it reaches the text
// field with what was written — examples and filling hints gone.
// Usage: node scripts/smoke-capture-template.mjs [workDir]
const require = createRequire(import.meta.url);
const JSZip = require("jszip");
const url = process.env.URL || "http://localhost:4173/";
const work = process.argv[2] ?? ".";
const check = (label, ok) => {
  console.log(`${ok ? "OK  " : "FAIL"} ${label}`);
  if (!ok) process.exitCode = 1;
};
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/opt/pw-browsers/chromium" });
const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 }, acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.goto(url, { waitUntil: "networkidle" });
await page.waitForSelector(".djs-shape");

// download
const [dl] = await Promise.all([page.waitForEvent("download"), page.getByText("📋 Vorlage Prozessaufnahme (Word)").click()]);
const template = readFileSync(await dl.path());
check(`template downloaded: ${dl.suggestedFilename()}, ${Math.round(template.length / 1024)} KB`, dl.suggestedFilename() === "FlowCraft-Prozessaufnahme.docx" && template.length > 5000);

// fill it in like an employee: the answer under "Was startet ihn?" and the first lines of the flow
const zip = await JSZip.loadAsync(template);
let xml = await zip.file("word/document.xml").async("string");
const PARA = /<w:p(?: [^>]*)?>(?:(?!<\/w:p>).)*<\/w:p>/gs;
const write = (para, text) => para.replace(/<\/w:p>$/, `<w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`);
const hasText = (p) => /<w:t(?: [^>]*)?>[^<]+<\/w:t>/.test(p);
const paras = xml.match(PARA) ?? [];
const replaced = new Map();
const q = paras.findIndex((p) => p.includes("Was startet ihn?"));
const answerAt = paras.findIndex((p, i) => i > q && !hasText(p));
replaced.set(answerAt, write(paras[answerAt], "Rechnung trifft per Mail ein (meist PDF)"));
const steps = [
  "Kreditorenbuchhaltung erfasst die Rechnung im DocuWare.",
  "Visumsverantwortlicher prüft sie. Wenn sie stimmt, visiert er im Abacus, sonst zurück an den Lieferanten.",
];
paras.forEach((p, i) => {
  if (steps.length && p.includes("<w:numPr>") && !hasText(p)) replaced.set(i, write(p, steps.shift()));
});
let k = 0;
xml = xml.replace(PARA, (p) => replaced.get(k++) ?? p);
zip.file("word/document.xml", xml);
const filled = `${work}/Prozessaufnahme-ausgefuellt.docx`;
writeFileSync(filled, await zip.generateAsync({ type: "nodebuffer" }));
check(`filled in an answer and ${replaced.size - 1} flow lines`, replaced.size === 3);

// upload
await page.locator(".ai-generate input[type=file]").setInputFiles(filled);
await page.waitForFunction(() => (document.querySelector(".ai-generate textarea")?.value ?? "").includes("So läuft es ab"), null, { timeout: 15000 });
const text = await page.locator(".ai-generate textarea").inputValue();
check("questions and sections arrive", ["Was startet ihn?", "So läuft es ab", "Was läuft heute schlecht?", "Was ist unklar?"].every((s) => text.includes(s)));
check("the answer arrives under its question", /Was startet ihn\?[^\n]*\n+Rechnung trifft per Mail ein \(meist PDF\)/.test(text.replace(/\*/g, "")));
const flow = text.split("\n").filter((l) => /^\d+\./.test(l));
check(`the flow arrives as a numbered list: ${flow.join(" / ")}`, flow.length === 2 && flow[0].startsWith("1. Kreditorenbuchhaltung") && flow[1].includes("Wenn sie stimmt"));
check("examples and filling hints are not sent", !text.includes("Beispiel:") && !text.includes("z. B. Kreditorenrechnung"));
check(errors.length ? `browser errors: ${errors.join(" | ")}` : "no browser errors", !errors.length);
await browser.close();
