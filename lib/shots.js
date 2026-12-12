'use strict';
// Before/after screenshots of a change. For each screen size it opens the page, finds the
// changed text, scrolls it into the middle of the screen, outlines it and takes a screenshot.
// If the text is not on the page (for example a CMS field shown on another page), it takes the
// top of the page instead and says so.
const fs = require('fs');
const path = require('path');
const { launchChromium } = require('./engine/browser');
const { dismissOverlays } = require('./engine/overlays');

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'mobile', width: 390, height: 844, isMobile: true, deviceScaleFactor: 2 },
];

// Picks a short, distinctive piece of the text to search for: long texts are matched by their start.
function needle(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  return t.length > 60 ? t.slice(0, 60).replace(/\s+\S*$/, '') : t;
}

function bust(url) {
  const u = new URL(url);
  u.searchParams.set('caretaker', String(Date.now()));
  return u.href;
}

// Runs inside the page: finds the smallest visible element whose text contains the needle.
function findAndMark(n) {
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const want = norm(n);
  let best = null;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
  while (walker.nextNode()) {
    const el = walker.currentNode;
    if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE'].includes(el.tagName)) continue;
    if (!norm(el.innerText).includes(want)) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') continue;
    if (!best || el.innerText.length <= best.innerText.length) best = el;
  }
  if (!best) return false;
  best.scrollIntoView({ block: 'center', inline: 'nearest' });
  best.style.setProperty('outline', '3px solid #ff3b6b', 'important');
  best.style.setProperty('outline-offset', '4px', 'important');
  best.style.setProperty('border-radius', '2px', 'important');
  return true;
}

/**
 * capture({ url, text, outDir, prefix, browserChannel }) ->
 *   { url, text, shots: [{ viewport, file, found }] }
 */
async function capture(o) {
  if (!o.url) throw new Error('capture needs a url');
  fs.mkdirSync(o.outDir, { recursive: true });
  const n = needle(o.text);
  const browser = await launchChromium(o.browserChannel);
  const shots = [];
  try {
    for (const vp of VIEWPORTS) {
      const ctx = await browser.newContext({
        viewport: { width: vp.width, height: vp.height }, isMobile: !!vp.isMobile,
        deviceScaleFactor: vp.deviceScaleFactor || 1, hasTouch: !!vp.isMobile,
      });
      const page = await ctx.newPage();
      try {
        await page.goto(bust(o.url), { waitUntil: 'load', timeout: 45000 });
        await page.waitForTimeout(800);
        await dismissOverlays(page);
        let found = false;
        if (n) found = await page.evaluate(findAndMark, n).catch(() => false);
        await page.waitForTimeout(found ? 700 : 200);
        const file = path.join(o.outDir, `${o.prefix || 'shot'}-${vp.name}.jpg`);
        await page.screenshot({ path: file, type: 'jpeg', quality: 72 });
        shots.push({ viewport: vp.name, file, found });
      } finally {
        await ctx.close();
      }
    }
  } finally {
    await browser.close();
  }
  return { url: o.url, text: n, shots };
}

module.exports = { capture, needle, VIEWPORTS };
