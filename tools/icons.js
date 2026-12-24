// Ritar appikonerna av samma figur som i Android-appen. Kräver Playwright: node tools/icons.js
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="18 18 72 72" fill="none" stroke-linecap="round" stroke-linejoin="round">
<rect x="18" y="18" width="72" height="72" fill="#0D47A1"/>
<path d="M31,40 V31 H40 M68,31 H77 V40 M77,68 V77 H68 M40,77 H31 V68" stroke="#90CAF9" stroke-width="3.5"/>
<g transform="translate(-2.5 .8)" stroke="#fff">
<path d="M37,61 L67.5,72.1" stroke-width="3.6"/><path d="M53,65.5 L59,56.5 L48,51.5" stroke-width="6.5"/>
<path d="M48,51.5 L59,42.5" stroke-width="8"/><path d="M59,43.5 L66,51" stroke-width="4"/>
<path d="M66,51 L45,59" stroke-width="1.8"/><circle cx="65.5" cy="38.5" r="4.8" fill="#E53935" stroke="none"/></g></svg>`;

const browser = await chromium.launch();
for (const size of [180, 192, 512]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>body{margin:0}svg{display:block;width:100vw}</style>${svg}`);
  await page.screenshot({ path: new URL(`../icons/icon-${size}.png`, import.meta.url).pathname });
}
await browser.close();
