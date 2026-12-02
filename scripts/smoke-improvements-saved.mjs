import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import { SSE_HEADERS, claudeSse } from "./lib/claude-sse.mjs";

// Improvement suggestions not yet decided are saved with the process and
// shown again when it is opened (AI mocked): one dismissed, two left open →
// another process → the library marks "💡 2 offen" → opening it shows the
// review with the suggestions (also after a reload) → "Umsetzen" still works.
// Usage: node scripts/smoke-improvements-saved.mjs graph.json [screenshot.png]
const url = process.env.URL || "http://localhost:4173/";
const base = JSON.parse(readFileSync(process.argv[2], "utf8"));
const shot = process.argv[3];
const check = (label, ok) => {
  console.log(`${ok ? "OK  " : "FAIL"} ${label}`);
  if (!ok) process.exitCode = 1;
};
const task = base.nodes.find((n) => /Task$/.test(n.type));
const withIdeas = {
  ...base,
  title: "Rechnung verarbeiten",
  improvements: [
    { kind: "automatisierung", title: "Erfassung automatisieren", description: "DocuWare liest die Rechnung ein.", elements: [task.id] },
    { kind: "best-practice", title: "Frist für das Visum ergänzen", description: "Ohne Frist bleibt die Rechnung liegen.", elements: [] },
    { kind: "optimierung", title: "Doppelte Prüfung streichen", description: "Zweimal dasselbe geprüft.", elements: [] },
  ],
};
let next = withIdeas;
let editBody;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/opt/pw-browsers/chromium" });
const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("dialog", (d) => d.accept());
await page.route("**/api/generate", (r) => {
  const body = JSON.parse(r.request().postData() ?? "{}");
  let g = next;
  if (body.mode === "edit") {
    editBody = body;
    g = { ...body.graph, nodes: body.graph.nodes.map((n) => (n.name === task.name ? { ...n, type: "serviceTask" } : n)), assumptions: [], ambiguities: [], improvements: body.graph.improvements.filter((x) => !x.title.startsWith("Erfassung")) };
  }
  r.fulfill({ status: 200, headers: SSE_HEADERS, body: claudeSse(g) });
});
await page.goto(url, { waitUntil: "networkidle" });
await page.waitForSelector(".djs-shape");
await page.evaluate(() => new Promise((res) => { localStorage.clear(); const r = indexedDB.deleteDatabase("flowcraft"); r.onsuccess = r.onerror = r.onblocked = () => res(); }));
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector(".djs-shape");

const generate = async (text) => {
  await page.getByText("KI-Modellierung", { exact: true }).click();
  await page.locator(".ai-generate textarea").first().fill(text);
  await page.getByText("BPMN-Entwurf generieren").click();
  await page.waitForSelector(".preview-bar");
  await page.getByText("✓ Übernehmen").click();
};
const reviewShown = async () => (await page.locator(".ai-tabs button.on, .tabs button.on").first().textContent().catch(() => "")) || "";
const ideaState = () => page.evaluate(() => [...document.querySelectorAll(".improvement")].map((li) => `${li.querySelector("b").textContent}${li.classList.contains("dismissed") ? " (verworfen)" : li.classList.contains("applied") ? " (umgesetzt)" : ""}`));

await generate("Rechnungen …");
await page.getByText("Überprüfung", { exact: true }).click();
await page.locator(".improvement", { hasText: "Doppelte Prüfung" }).getByText("Verwerfen").click();
await page.keyboard.press("Control+s");
await page.waitForSelector(".toast");
await page.locator(".toast").click();

// another process
next = { ...base, title: "Ferienantrag", improvements: [] };
await page.getByText("＋ Neu").click();
await page.waitForFunction(() => document.querySelector(".doc-name")?.textContent === "Neuer Prozess");
await generate("Ferien …");
await page.keyboard.press("Control+s");
await page.waitForSelector(".toast");
await page.locator(".toast").click();
check("the other process has no suggestions", (await page.locator(".improvement").count()) === 0);

// the library shows what is still open
await page.getByText("📁 Bibliothek").click();
await page.waitForSelector(".lib-row");
await page.waitForFunction(() => document.querySelectorAll(".lib-list .lib-row").length >= 2);
const badge = await page.locator(".lib-row", { hasText: "Rechnung verarbeiten" }).locator(".lib-ideas").textContent().catch(() => "");
check(`library marks open suggestions: "${badge}"`, badge.includes("2 offen"));
check("no mark where none are open", (await page.locator(".lib-row", { hasText: "Ferienantrag" }).locator(".lib-ideas").count()) === 0);

// open it: the suggestions are shown right away
await page.locator(".lib-row", { hasText: "Rechnung verarbeiten" }).getByRole("button", { name: "Öffnen" }).click();
await page.waitForSelector(".improvement");
check(`opened: review tab shown with the suggestions: ${(await ideaState()).join(" | ")}`,
  (await page.locator(".ai-review").count()) === 1 && JSON.stringify(await ideaState()) === JSON.stringify(["Erfassung automatisieren", "Frist für das Visum ergänzen", "Doppelte Prüfung streichen (verworfen)"]));
await page.waitForTimeout(400);
check("suggestions scrolled into view", await page.locator(".review-block.improvements").isVisible());
await page.getByText("KI-Modellierung", { exact: true }).click();
const msg = await page.locator(".msg.assistant").last().textContent();
check(`chat says so: ${msg}`, msg.includes("2 offene") && msg.includes("Überprüfung"));

// also after a reload (the last process is reopened quietly)
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector(".improvement", { timeout: 10000 }).catch(() => {});
check(`after a reload still shown: ${(await ideaState()).join(" | ")}`, (await ideaState()).length === 3 && (await page.locator(".ai-review").count()) === 1);
if (shot) await page.screenshot({ path: shot });

// and can be decided now
await page.getByText("Überprüfung", { exact: true }).click();
await page.locator(".improvement", { hasText: "Erfassung" }).getByText("Umsetzen").click();
await page.waitForSelector(".preview-bar");
check(`"Umsetzen" sends it to the AI: ${editBody?.instruction?.slice(0, 60)}…`, editBody?.instruction?.includes("Erfassung automatisieren"));
await page.getByText("✓ Übernehmen").click();
check(`decided: ${(await ideaState()).join(" | ")}`, (await ideaState()).includes("Erfassung automatisieren (umgesetzt)"));
check(errors.length ? `browser errors: ${errors.join(" | ")}` : "no browser errors", !errors.length);
await browser.close();
