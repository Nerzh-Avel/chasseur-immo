// Génère les icônes PNG de la PWA à partir de app/public/icons/icon.svg (Chromium/Playwright).
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)(process.env.PW_PATH ?? "playwright");
import { readFileSync } from "node:fs";

const svg = readFileSync("app/public/icons/icon.svg", "utf8");
const b = await chromium.launch();
const page = await b.newPage({ deviceScaleFactor: 1 });
async function shot(size: number, file: string, html: string) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${html}</body></html>`);
  await page.screenshot({ path: file, omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
}
const img = (s: number) => svg.replace("<svg ", `<svg width="${s}" height="${s}" `);
await shot(192, "app/public/icons/icon-192.png", img(192));
await shot(512, "app/public/icons/icon-512.png", img(512));
await shot(180, "app/public/icons/apple-touch-icon.png", img(180).replace('rx="112"', 'rx="0"'));
// Maskable : fond plein, pictogramme dans la zone sûre (80 %)
await shot(512, "app/public/icons/icon-maskable-512.png", `<div style="width:512px;height:512px;background:#1f4a40;display:grid;place-items:center">${img(410).replace('rx="112"', 'rx="0"')}</div>`);
// Badge monochrome (Android)
await shot(96, "app/public/icons/badge-96.png", `<svg width="96" height="96" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11 12 4l9 7"/><path d="M5.5 9.5V20h13V9.5"/><circle cx="12" cy="13.5" r="2.6"/><path d="m14 15.5 2.5 2.5"/></svg>`);
await b.close();
console.log("icônes générées");
