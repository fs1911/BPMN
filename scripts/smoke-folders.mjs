import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import { SSE_HEADERS, claudeSse } from "./lib/claude-sse.mjs";

// Folders in the library (AI mocked):
// create a folder and a sub-folder, rename; a process generated while a
// folder is chosen is filed there and stays there when saved again; move a
// process with "Verschieben nach…" and by dragging; search shows the path;
// deleting a folder keeps its processes (one level up); all of it survives a
// reload and goes into the backup file.
// Usage: node scripts/smoke-folders.mjs graph.json [screenshot.png]
const url = process.env.URL || "http://localhost:4173/";
const graph = JSON.parse(readFileSync(process.argv[2], "utf8"));
const shot = process.argv[3];
const check = (label, ok) => {
  console.log(`${ok ? "OK  " : "FAIL"} ${label}`);
  if (!ok) process.exitCode = 1;
};
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/opt/pw-browsers/chromium" });
const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 }, acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("dialog", (d) => d.accept());
let title = "Rechnung verarbeiten";
await page.route("**/api/generate", (r) => r.fulfill({ status: 200, headers: SSE_HEADERS, body: claudeSse({ ...graph, title }) }));
await page.goto(url, { waitUntil: "networkidle" });
await page.waitForSelector(".djs-shape");
await page.evaluate(() => new Promise((res) => { localStorage.clear(); const r = indexedDB.deleteDatabase("flowcraft"); r.onsuccess = r.onerror = r.onblocked = () => res(); }));
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector(".djs-shape");

const lib = async () => {
  if (!(await page.locator(".lib-dialog").count())) await page.getByText("📁 Bibliothek").click();
  await page.waitForSelector(".lib-dialog");
};
const closeLib = () => page.locator(".lib-close").click();
const tree = () => page.locator(".lib-tree-item").allTextContents();
const rows = () => page.locator(".lib-list .lib-name").allTextContents();
const generate = async (t) => {
  title = t;
  await page.locator(".ai-generate textarea").first().fill(t);
  await page.getByText("BPMN-Entwurf generieren").click();
  await page.waitForSelector(".preview-bar");
  await page.getByText("✓ Übernehmen").click();
  await page.keyboard.press("Control+s");
  await page.waitForSelector(".toast");
  await page.locator(".toast").click();
};

// one process at the top level
await generate("Ferienantrag");

// folders
await lib();
await page.getByRole("button", { name: "＋ Ordner" }).click();
await page.locator(".lib-rename").fill("Finanzen");
await page.keyboard.press("Enter");
await page.waitForTimeout(200);
check(`folder created and named: ${(await tree()).join(" | ")}`, (await tree()).some((t) => t.includes("Finanzen")));
await page.locator(".lib-tree-item", { hasText: "Finanzen" }).click();
await page.getByRole("button", { name: "＋ Ordner" }).click();
await page.locator(".lib-rename").fill("Kreditoren");
await page.keyboard.press("Enter");
await page.waitForTimeout(200);
check(`sub-folder inside: ${(await page.locator(".lib-crumbs").textContent()).trim()} → ${(await rows()).join(", ")}`, (await rows()).some((r) => r.includes("Kreditoren")));
await page.locator(".lib-tree-item", { hasText: "Kreditoren" }).click();
check(`breadcrumb: ${(await page.locator(".lib-crumbs").textContent()).trim()}`, (await page.locator(".lib-crumbs").textContent()).includes("Bibliothek › Finanzen › Kreditoren"));

// a generated process lands in the chosen folder and stays there when saved again
await closeLib();
await generate("Rechnung verarbeiten");
await generate("Zahlungslauf durchführen");
await lib();
await page.waitForFunction(() => document.querySelectorAll(".lib-list .lib-name").length >= 2, null, { timeout: 5000 }).catch(() => {});
check(`generated processes filed in "Kreditoren": ${(await rows()).join(", ")}`, (await rows()).length === 2 && (await rows()).some((r) => r.startsWith("Zahlungslauf")));
await closeLib();
await page.keyboard.press("Control+s"); // saved again (unchanged)
await page.waitForSelector(".toast");
await page.locator(".toast").click();
await lib();
await page.waitForFunction(() => document.querySelectorAll(".lib-list .lib-name").length >= 2, null, { timeout: 5000 }).catch(() => {});
check("still in the folder after saving again", (await rows()).length === 2);

// move with "Verschieben nach…"
await page.locator(".lib-row", { hasText: "Rechnung verarbeiten" }).locator(".lib-move").selectOption({ label: "  Finanzen" });
await page.waitForTimeout(300);
check(`moved out with "Verschieben nach": ${(await rows()).join(", ")}`, (await rows()).length === 1);
await page.locator(".lib-tree-item", { hasText: "Finanzen" }).click();
check(`now in "Finanzen": ${(await rows()).join(", ")}`, (await rows()).some((r) => r.startsWith("Rechnung verarbeiten")));

// drag a process onto a folder in the tree
await page.locator(".lib-tree-item", { hasText: "Bibliothek" }).click();
await page.locator(".lib-row", { hasText: "Ferienantrag" }).dragTo(page.locator(".lib-tree-item", { hasText: "Kreditoren" }));
await page.waitForTimeout(300);
check(`dragged onto "Kreditoren": top level now ${(await rows()).join(", ") || "(only folders)"}`, !(await rows()).some((r) => r.startsWith("Ferienantrag")));
await page.locator(".lib-tree-item", { hasText: "Kreditoren" }).click();
check(`… and it is there: ${(await rows()).join(", ")}`, (await rows()).some((r) => r.startsWith("Ferienantrag")));

// search across folders shows the path
await page.locator(".lib-tools input").fill("ferien");
const hit = await page.locator(".lib-row", { hasText: "Ferienantrag" }).locator(".lib-date").textContent();
check(`search shows where it is: ${hit}`, hit.includes("Bibliothek › Finanzen › Kreditoren"));
await page.locator(".lib-tools input").fill("");

// survives a reload
await closeLib();
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector(".djs-shape");
await lib();
await page.waitForFunction(() => document.querySelectorAll(".lib-list .lib-name").length >= 2, null, { timeout: 5000 }).catch(() => {});
check(`after a reload the chosen folder is open again: ${(await page.locator(".lib-crumbs").textContent()).trim()}`, (await page.locator(".lib-crumbs").textContent()).includes("Kreditoren"));
check(`… with its processes: ${(await rows()).join(", ")}`, (await rows()).length === 2);
if (shot) await page.screenshot({ path: shot });

// backup carries folders
const [dl] = await Promise.all([page.waitForEvent("download"), page.getByText("Bibliothek sichern").click()]);
const backup = JSON.parse(readFileSync(await dl.path(), "utf8"));
check(`backup: ${backup.folders?.length} folders, processes keep their folder`, backup.folders?.length === 2 && backup.processes.filter((p) => p.folderId).length === 3);

// deleting a folder keeps its processes (one level up)
await page.locator(".lib-tree-item", { hasText: "Finanzen" }).click();
await page.locator(".lib-row.lib-folder", { hasText: "Kreditoren" }).getByRole("button", { name: "Löschen" }).click();
await page.waitForTimeout(400);
check(`"Kreditoren" deleted, its processes now in "Finanzen": ${(await rows()).join(", ")}`, !(await tree()).some((t) => t.includes("Kreditoren")) && (await rows()).length === 3);
check(errors.length ? `browser errors: ${errors.join(" | ")}` : "no browser errors", !errors.length);
await browser.close();
