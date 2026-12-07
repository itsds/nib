// Renders public/icon/{16,32,48,128}.png from the SVG below.
// Run once after changing the design: `node scripts/make-icons.mjs`
import { mkdir } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <rect width="128" height="128" rx="28" fill="#3949ab"/>
  <path d="M64 16 L94 58 Q99 66 92 75 L64 112 L36 75 Q29 66 34 58 Z" fill="#ffffff"/>
  <path d="M64 112 L64 70" stroke="#3949ab" stroke-width="5" stroke-linecap="round"/>
  <circle cx="64" cy="62" r="8" fill="#3949ab"/>
</svg>`;

const browser = await chromium.launch();
const page = await browser.newPage();
await mkdir('public/icon', { recursive: true });
for (const size of [16, 32, 48, 128]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`,
  );
  await page.screenshot({ path: `public/icon/${size}.png`, omitBackground: true });
}
await browser.close();
console.log('Icons written to public/icon/');
