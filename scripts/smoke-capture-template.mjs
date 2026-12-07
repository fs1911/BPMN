import { chromium } from "playwright";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

// The capture form in the app: the download link serves the Word template;
// a filled-in copy uploaded with "Word / PDF / Foto laden" reaches the text
// field as tables — the employee's rows kept, examples and empty rows gone.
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

// "fill it in": write into the first empty cells of the Ablauf table, keep the examples
const zip = await JSZip.loadAsync(template);
let xml = await zip.file("word/document.xml").async("string");
const answers = ["1", "Bestellung erfassen", "Einkauf", "Abacus", "E1"];
let n = 0;
// the first table row after the "2  Ablauf" heading with no text at all (not a header, not an example)
const start = xml.indexOf("2  Ablauf");
const head = xml.slice(0, start);
let tail = xml.slice(start);
let done = false;
tail = tail.replace(/<w:tr(?: [^>]*)?>((?:(?!<\/w:tr>).)*)<\/w:tr>/gs, (row) => {
  if (done || /<w:t(?: [^>]*)?>[^<]+<\/w:t>/.test(row)) return row;
  done = true;
  // write one answer into each cell's paragraph
  return row.replace(/(<w:tc>(?:(?!<\/w:tc>).)*?<w:p(?: [^>]*)?>(?:<w:pPr>(?:(?!<\/w:pPr>).)*?<\/w:pPr>)?)((?:(?!<\/w:p>).)*?)(<\/w:p>)/gs, (m, a, _inner, c) =>
    n < answers.length ? `${a}<w:r><w:t>${answers[n++]}</w:t></w:r>${c}` : m,
  );
});
xml = head + tail;
zip.file("word/document.xml", xml);
const filled = `${work}/Prozessaufnahme-ausgefuellt.docx`;
writeFileSync(filled, await zip.generateAsync({ type: "nodebuffer" }));
check(`filled in ${n} cells of the Ablauf table`, n === answers.length);

// upload
await page.locator(".ai-generate input[type=file]").setInputFiles(filled);
await page.waitForFunction(() => (document.querySelector(".ai-generate textarea")?.value ?? "").includes("Ablauf"), null, { timeout: 15000 });
const text = await page.locator(".ai-generate textarea").inputValue();
check("sections arrive in the text field", ["Steckbrief", "Ablauf", "Entscheidungen", "Probleme und Ideen"].every((s) => text.includes(s)));
check(`the employee's row arrives: ${text.split("\n").find((l) => l.startsWith("|") && l.includes("Bestellung erfassen"))}`, /\|\s*1\s*\|\s*Bestellung erfassen\s*\|\s*Einkauf\s*\|\s*Abacus\s*\|\s*E1\s*\|/.test(text.replace(/\*/g, "")));
check("examples are not sent", !text.includes("Bsp.") && !text.includes("Rechnung visieren"));
check("no empty table rows", !/^\|([\s *]*\|)+[\s ]*$/m.test(text));
check(errors.length ? `browser errors: ${errors.join(" | ")}` : "no browser errors", !errors.length);
await browser.close();
