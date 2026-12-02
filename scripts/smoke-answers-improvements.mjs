import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import { SSE_HEADERS, claudeSse } from "./lib/claude-sse.mjs";

// Answering the AI's questions updates the improvement suggestions (AI mocked):
// the edit request carries the open suggestions; the AI's answer drops the one
// the change resolved and adds a new one; a dismissed one stays dismissed;
// "Verwerfen" brings the earlier list back.
// Usage: node scripts/smoke-answers-improvements.mjs graph.json
const url = process.env.URL || "http://localhost:4173/";
const base = JSON.parse(readFileSync(process.argv[2], "utf8"));
const check = (label, ok) => {
  console.log(`${ok ? "OK  " : "FAIL"} ${label}`);
  if (!ok) process.exitCode = 1;
};
const task = base.nodes.find((n) => /Task$/.test(n.type));
const q = { about: "Frist", question: "Bis wann muss die Rechnung visiert sein?", options: ["5 Tage", "10 Tage"], elements: [] };
const generated = {
  ...base,
  ambiguities: [q],
  improvements: [
    { kind: "best-practice", title: "Frist für das Visum ergänzen", description: "Ohne Frist bleibt die Rechnung liegen.", elements: [task.id] },
    { kind: "automatisierung", title: "Erfassung automatisieren", description: "DocuWare liest die Rechnung ein.", elements: [task.id] },
    { kind: "optimierung", title: "Doppelte Prüfung streichen", description: "Zweimal dasselbe geprüft.", elements: [] },
  ],
};
let editBody;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/opt/pw-browsers/chromium" });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.route("**/api/generate", (route) => {
  const body = JSON.parse(route.request().postData() ?? "{}");
  let graph = generated;
  if (body.mode === "edit") {
    editBody = body;
    // the "AI" models the deadline: that suggestion is resolved, a new one appears, the rest stays
    const kept = body.graph.improvements.filter((x) => !x.title.startsWith("Frist"));
    graph = {
      ...body.graph,
      nodes: body.graph.nodes.map((n) => (n.name === task.name ? { ...n, name: `${n.name} (5 Tage)` } : n)),
      ambiguities: [],
      assumptions: [],
      improvements: [...kept, { kind: "best-practice", title: "Eskalation bei Fristablauf", description: "Nach 5 Tagen an die Leitung.", elements: [] }],
    };
  }
  route.fulfill({ status: 200, headers: SSE_HEADERS, body: claudeSse(graph) });
});
const titles = () => page.locator(".improvement b").allTextContents();
const state = () => page.evaluate(() => [...document.querySelectorAll(".improvement")].map((li) => `${li.querySelector("b").textContent}${li.classList.contains("dismissed") ? " (verworfen)" : li.classList.contains("applied") ? " (umgesetzt)" : ""}`));

await page.goto(url, { waitUntil: "networkidle" });
await page.waitForSelector(".bjs-canvas .djs-shape");
await page.locator(".ai-generate textarea").first().fill("gemockt");
await page.getByText("BPMN-Entwurf generieren").click();
await page.waitForSelector(".preview-bar");
await page.getByText("✓ Übernehmen").click();
await page.getByText("Überprüfung", { exact: true }).click();
check(`3 suggestions: ${(await titles()).join(" | ")}`, (await titles()).length === 3);
await page.locator(".improvement", { hasText: "Doppelte Prüfung" }).getByText("Verwerfen").click();
const before = await state();

await page.locator(".q-options .chip", { hasText: "5 Tage" }).click();
await page.locator(".submit-answers").click();
await page.waitForSelector(".preview-bar");
const sent = editBody.graph.improvements.map((x) => x.title);
check(`the open suggestions went to the AI (not the dismissed one): ${sent.join(" | ")}`, sent.length === 2 && !sent.includes("Doppelte Prüfung streichen"));
const after = await state();
check(`updated after the answer: ${after.join(" | ")}`,
  !after.some((t) => t.startsWith("Frist")) && after.includes("Eskalation bei Fristablauf") && after.includes("Erfassung automatisieren") && after.includes("Doppelte Prüfung streichen (verworfen)"));
await page.getByText("↩ Verwerfen").click();
await page.waitForTimeout(300);
check(`"Verwerfen" brings the earlier list back: ${(await state()).join(" | ")}`, JSON.stringify(await state()) === JSON.stringify(before));
check(errors.length ? `browser errors: ${errors.join(" | ")}` : "no browser errors", !errors.length);
await browser.close();
