import { chromium } from "playwright";

// The simulation window on a laptop screen (1366×768): starts small, can be
// moved by its header, resized at the corner, folded to its header, stays
// inside the canvas and is where it was after a reload.
// Usage: node scripts/smoke-simwindow.mjs [screenshot.png]
const url = process.env.URL || "http://localhost:4173/";
const shot = process.argv[2];
const check = (label, ok) => {
  console.log(`${ok ? "OK  " : "FAIL"} ${label}`);
  if (!ok) process.exitCode = 1;
};
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/opt/pw-browsers/chromium" });
const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.goto(url, { waitUntil: "networkidle" });
await page.waitForSelector(".djs-shape");
await page.evaluate(() => localStorage.removeItem("flowcraft.float.autosim"));

const open = async () => {
  await page.getByRole("button", { name: /Simulation/ }).first().click();
  await page.waitForSelector(".autosim");
};
const box = () => page.locator(".autosim").boundingBox();
const stage = await page.locator(".stage").boundingBox();
await open();
const b0 = await box();
check(`starts small on a laptop: ${Math.round(b0.width)}×${Math.round(b0.height)} of ${Math.round(stage.width)}×${Math.round(stage.height)}`, b0.width <= 330 && b0.height <= stage.height * 0.56);

// move by the header
const head = page.locator(".autosim-head");
const h = await head.boundingBox();
await page.mouse.move(h.x + 60, h.y + 12);
await page.mouse.down();
await page.mouse.move(h.x - 400, h.y - 150, { steps: 8 });
await page.mouse.up();
const b1 = await box();
check(`moved by the header: (${Math.round(b0.x)},${Math.round(b0.y)}) → (${Math.round(b1.x)},${Math.round(b1.y)})`, b1.x < b0.x - 300 && b1.y < b0.y - 100);

// cannot be dragged out of the canvas
await page.mouse.move(b1.x + 60, b1.y + 12);
await page.mouse.down();
await page.mouse.move(-500, -500, { steps: 5 });
await page.mouse.up();
const b2 = await box();
check(`stays inside the canvas: (${Math.round(b2.x)},${Math.round(b2.y)})`, b2.x >= stage.x && b2.y >= stage.y);

// resize at the corner
const c = await page.locator(".float-resize").boundingBox();
await page.mouse.move(c.x + 8, c.y + 8);
await page.mouse.down();
await page.mouse.move(c.x + 160, c.y - 80, { steps: 8 });
await page.mouse.up();
const b3 = await box();
check(`resized: ${Math.round(b2.width)}×${Math.round(b2.height)} → ${Math.round(b3.width)}×${Math.round(b3.height)}`, b3.width > b2.width + 100 && b3.height < b2.height - 50);
check("the list of ways still scrolls inside", (await page.locator(".autosim-paths").evaluate((el) => getComputedStyle(el).overflowY)) === "auto");

// fold
await page.getByRole("button", { name: "Einklappen" }).click();
const b4 = await box();
check(`folded to its header: height ${Math.round(b4.height)}`, b4.height < 60 && (await page.locator(".autosim-paths").count()) === 0);
await page.getByRole("button", { name: "Ausklappen" }).click();
check("unfolded again", (await page.locator(".autosim-paths").count()) === 1);

// remembered after a reload
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector(".djs-shape");
await open();
const b5 = await box();
check(`same place and size after a reload: (${Math.round(b5.x)},${Math.round(b5.y)}) ${Math.round(b5.width)}×${Math.round(b5.height)}`, Math.abs(b5.x - b3.x) < 3 && Math.abs(b5.y - b3.y) < 3 && Math.abs(b5.width - b3.width) < 3);
// double click on the header: back to the default place
await page.locator(".autosim-head strong").dblclick();
const b6 = await box();
check("double click: back to the default place", Math.abs(b6.x - b0.x) < 3 && Math.abs(b6.y - b0.y) < 3);
// the buttons in the header still work (not taken as a drag)
await page.getByRole("button", { name: "Einklappen" }).click();
check("header buttons are not swallowed by dragging", (await page.locator(".autosim.folded").count()) === 1);
if (shot) await page.screenshot({ path: shot });
check(errors.length ? `browser errors: ${errors.join(" | ")}` : "no browser errors", !errors.length);
await browser.close();
