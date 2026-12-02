import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import { SSE_HEADERS, claudeSse } from "./lib/claude-sse.mjs";

// Words are never broken in the middle (AI mocked): long system names under
// data stores ("TPG ProjectPowerPack") and long German compounds in tasks
// ("Genehmigungsprozess"), as bpmn-js really draws them; flows end at shapes.
// Usage: node scripts/smoke-labels.mjs graph.json [screenshot.png]
const url = process.env.URL || "http://localhost:4173/";
const graph = JSON.parse(readFileSync(process.argv[2], "utf8"));
const shot = process.argv[3];
const check = (label, ok) => {
  console.log(`${ok ? "OK  " : "FAIL"} ${label}`);
  if (!ok) process.exitCode = 1;
};
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/opt/pw-browsers/chromium" });
const page = await browser.newPage({ viewport: { width: 1600, height: 950 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.route("**/api/generate", (r) => r.fulfill({ status: 200, headers: SSE_HEADERS, body: claudeSse(graph) }));
await page.goto(url, { waitUntil: "networkidle" });
await page.waitForSelector(".djs-shape");
await page.locator(".ai-generate textarea").fill("Prozess");
await page.getByText("BPMN-Entwurf generieren").click();
await page.waitForSelector(".preview-bar");
await page.getByText("✓ Übernehmen").click();
await page.waitForTimeout(300);

const known = [graph.title, ...graph.nodes.map((n) => n.name), ...graph.nodes.flatMap((n) => n.systems), ...graph.lanes.map((l) => l.name), ...graph.flows.map((f) => f.condition), ...(graph.pools ?? []).map((p) => p.name)]
  .join(" ")
  .split(/\s+/);
const broken = await page.evaluate((known) => {
  const ok = new Set(known);
  const res = [];
  for (const t of document.querySelectorAll(".djs-element text tspan")) for (const w of t.textContent.trim().split(/\s+/)) if (w && !ok.has(w)) res.push(w);
  return [...new Set(res)];
}, known);
check(broken.length ? `words broken in the middle: ${broken.join(", ")}` : "no word broken in the middle", !broken.length);
const longName = graph.nodes.flatMap((n) => n.systems).find((s) => s.length > 15);
if (longName) {
  const lines = await page.evaluate((name) => {
    const g = [...document.querySelectorAll(".djs-element")].find((e) => [...e.querySelectorAll("tspan")].map((t) => t.textContent).join(" ") .replace(/\s+/g, " ").trim() === name);
    return g ? g.querySelectorAll("tspan").length : -1;
  }, longName);
  check(`"${longName}" drawn in ${lines} line(s)`, lines >= 1 && lines <= 2);
}
check("no errors in the diagram check", (await page.locator(".validation li.error").count()) === 0);
if (shot) await page.screenshot({ path: shot });
check(errors.length ? `browser errors: ${errors.join(" | ")}` : "no browser errors", !errors.length);
await browser.close();
