// Site scanner (adapted from Breakpoint QA): opens a live site at several screen sizes in real browsers and records
// ranked findings in findings.json. The desktop app and the command line both call scan().
const fs = require('fs');
const path = require('path');
const catalog = require('./catalog');
const pageChecks = require('./pagechecks');
const { launchChromium, launchWebkit } = require('./browser');
const { dismissOverlays } = require('./overlays');
const { checkMobileMenu } = require('./menu');
const a11y = require('./a11y');
const settingsLib = require('./settings');

const SEV_ORDER = { high: 0, medium: 1, low: 2 };
const EVIDENCE_CHECKS = new Set(['h-overflow', 'h-overflow-masked', 'text-overlap', 'text-overflow', 'text-clipped',
  'img-stretched', 'img-broken', 'img-blurry', 'img-alt-empty', 'tap-small', 'text-small', 'link-placeholder']);
const SIZE_INDEPENDENT = new Set(['img-alt-missing', 'img-alt-empty', 'img-heavy', 'resource-failed', 'js-error', 'console-error',
  'link-broken-internal', 'link-broken-external', 'link-placeholder', 'title-missing', 'meta-description-missing', 'h1-missing',
  'h1-multiple', 'lang-missing', 'og-image-missing', 'favicon-missing', 'noindex', 'input-unlabeled', 'lcp-poor', 'lcp-slow',
  'page-heavy', 'webflow-badge']);
const SKIP_EXT = /\.(pdf|jpe?g|png|gif|webp|avif|svg|zip|mp4|mov|webm|mp3|docx?|xlsx?|pptx?|csv|xml|json|ico|woff2?)$/i;
const BOT_TEXT = /just a moment|verify you are human|verifying you are human|attention required|checking your browser|access denied|are you a robot|enable javascript and cookies to continue|ddos protection/i;

const bareHost = (h) => h.replace(/^www\./i, '').toLowerCase();
const sameSite = (a, b) => {
  try {
    return bareHost(new URL(a).host) === bareHost(new URL(b).host);
  } catch (e) {
    return false;
  }
};
const stripHash = (u) => {
  try {
    const x = new URL(u);
    x.hash = '';
    return x.href;
  } catch (e) {
    return u;
  }
};
const pathOf = (u) => {
  try {
    const x = new URL(u);
    return x.pathname + x.search;
  } catch (e) {
    return u;
  }
};
const slug = (u) => (pathOf(u).replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'home').slice(0, 40);

function normaliseUrl(u) {
  u = String(u || '').trim();
  if (!u) throw new Error('Enter a website address.');
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  const x = new URL(u); // throws on a malformed address
  if (!/^https?:$/.test(x.protocol)) throw new Error('Only http and https addresses can be scanned.');
  return x.href;
}

function reportFolderName(url) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  return bareHost(new URL(url).host).replace(/[^a-z0-9.-]/gi, '_') + '-' + stamp;
}

async function gotoPage(page, url) {
  let response = null;
  try {
    response = await page.goto(url, { waitUntil: 'load', timeout: 45000 });
  } catch (e) {
    // A page that never fires "load" (long-polling, heavy video) can still be checked once the DOM is there.
    const ready = await page.evaluate(() => document.readyState).catch(() => 'none');
    if (ready === 'none' || ready === 'loading') throw e;
  }
  await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
  return response;
}

async function autoScroll(page) {
  await page.evaluate(async () => {
    const step = Math.max(300, Math.floor(window.innerHeight * 0.8));
    let last = -1;
    for (let i = 0; i < 80; i++) {
      window.scrollBy({ top: step, behavior: 'instant' });
      await new Promise((r) => setTimeout(r, 110));
      if (window.scrollY === last) break;
      last = window.scrollY;
    }
    window.scrollTo({ left: 0, top: 0, behavior: 'instant' });
    await new Promise((r) => setTimeout(r, 350));
  }).catch(() => {});
}

// Webflow's site password page posts a field named "pass" to /.wf_auth.
async function isPasswordPage(page) {
  return page.evaluate(() => !!document.querySelector('form[action*=".wf_auth"], input[name="pass"][type="password"]')).catch(() => false);
}

async function unlock(page, password) {
  const field = 'input[name="pass"], input[type="password"]';
  await page.fill(field, password);
  await Promise.all([
    page.waitForNavigation({ timeout: 30000 }).catch(() => {}),
    page.press(field, 'Enter')
  ]);
  await page.waitForLoadState('load', { timeout: 20000 }).catch(() => {});
  return !(await isPasswordPage(page));
}

async function detectBlock(page) {
  return page.evaluate((src) => {
    const re = new RegExp(src, 'i');
    const bodyText = document.body ? document.body.innerText : '';
    const challenge = document.querySelector('iframe[src*="challenges.cloudflare.com"], iframe[src*="hcaptcha"], iframe[src*="recaptcha/api2/bframe"], #challenge-form, #cf-challenge-running');
    if (challenge) return 'The site showed a bot-check (captcha) page instead of its content.';
    if (re.test(document.title + ' ' + bodyText.slice(0, 3000)) && bodyText.length < 2500) return 'The site showed a "verify you are human" or access-denied page instead of its content.';
    return '';
  }, BOT_TEXT.source).catch(() => '');
}

// Picks which pages to scan: the start page, then links from it in order of appearance,
// keeping only one page per folder (one blog post stands in for the whole blog template).
async function discoverPages(browser, startUrl, max, password, log) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ignoreHTTPSErrors: true });
  const page = await context.newPage();
  let finalUrl = startUrl;
  let hrefs = [];
  let storageState = null;
  let blocked = '';
  let passwordProtected = false;
  try {
    const res = await gotoPage(page, startUrl);
    if (await isPasswordPage(page)) {
      passwordProtected = true;
      if (!password) {
        const err = new Error('This site is password protected. Enter the site password in the scan options and try again.');
        err.code = 'PASSWORD_REQUIRED';
        throw err;
      }
      log('Site is password protected, unlocking ...');
      if (!(await unlock(page, password))) {
        const err = new Error('The site password was not accepted.');
        err.code = 'PASSWORD_WRONG';
        throw err;
      }
      await gotoPage(page, startUrl);
    } else if (res && res.status() >= 400) {
      blocked = await detectBlock(page);
      if (!blocked) throw new Error('the page returned error ' + res.status());
    }
    if (!blocked) blocked = await detectBlock(page);
    finalUrl = stripHash(page.url());
    hrefs = await page.evaluate(() => Array.from(document.querySelectorAll('a[href]')).map((a) => a.href));
    storageState = await context.storageState();
  } finally {
    await context.close();
  }
  const pages = [finalUrl];
  const seen = new Set([finalUrl.replace(/\/$/, '')]);
  const folders = new Set();
  for (const h of hrefs) {
    if (pages.length >= max) break;
    if (!/^https?:/i.test(h) || !sameSite(h, finalUrl)) continue;
    const u = new URL(stripHash(h));
    if (u.search || SKIP_EXT.test(u.pathname)) continue;
    const key = u.href.replace(/\/$/, '');
    if (seen.has(key)) continue;
    seen.add(key);
    const parts = u.pathname.split('/').filter(Boolean);
    if (parts.length >= 2) {
      if (folders.has(parts[0])) continue;
      folders.add(parts[0]);
    }
    pages.push(u.href);
  }
  return { pages, storageState, blocked, passwordProtected };
}

async function cropEvidence(page, rect, file) {
  const pad = 36;
  try {
    const doc = await page.evaluate((r) => {
      const d = document.createElement('div');
      d.id = '__qa_highlight';
      d.style.cssText = 'position:absolute;left:' + r.x + 'px;top:' + r.y + 'px;width:' + Math.max(4, r.w) + 'px;height:' + Math.max(4, r.h) +
        'px;outline:3px solid #e11d48;outline-offset:3px;z-index:2147483647;pointer-events:none;background:rgba(225,29,72,.06)';
      document.documentElement.appendChild(d);
      return { w: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), h: Math.max(document.documentElement.scrollHeight, document.body.scrollHeight) };
    }, rect);
    // Clip is in page coordinates (fullPage), so no scrolling is needed and off-screen parts are visible.
    const x = Math.max(0, Math.min(rect.x - pad, doc.w - 60));
    const y = Math.max(0, Math.min(rect.y - pad, doc.h - 60));
    const clip = { x, y, width: Math.max(60, Math.min(doc.w - x, rect.w + pad * 2, 1400)), height: Math.max(60, Math.min(doc.h - y, rect.h + pad * 2, 900)) };
    await page.screenshot({ path: file, type: 'jpeg', quality: 72, fullPage: true, clip });
    return true;
  } catch (e) {
    return false;
  } finally {
    await page.evaluate(() => {
      const d = document.getElementById('__qa_highlight');
      if (d) d.remove();
    }).catch(() => {});
  }
}

async function checkLink(url, ua, cookie) {
  const headers = { 'user-agent': ua, accept: 'text/html,application/xhtml+xml,*/*;q=0.8' };
  if (cookie) headers.cookie = cookie;
  let last = { error: 'unknown' };
  for (const method of ['HEAD', 'GET']) {
    try {
      const res = await fetch(url, { method, redirect: 'follow', headers, signal: AbortSignal.timeout(15000) });
      if (res.body) res.body.cancel().catch(() => {});
      last = { status: res.status };
      if (method === 'HEAD' && res.status >= 400) continue; // many servers reject HEAD; confirm with GET
      return last;
    } catch (e) {
      last = { error: (e.cause && e.cause.code) || e.name || 'error' };
    }
  }
  return last;
}

async function pool(items, size, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) {
      const item = items[i++];
      await fn(item);
    }
  }));
}

/**
 * Runs a scan. Options:
 *   url, maxPages, outDir | reportsDir, links, webkit, cookies, menu, a11y, password,
 *   viewports, webkitViewports, browserChannel, onProgress(event), shouldStop()
 * Returns the report folder. findings.json is written there; call render() to build the report.
 */
async function scan(opts) {
  const s = settingsLib.load();
  const o = Object.assign({
    maxPages: s.scan.maxPages, links: s.scan.links, webkit: s.scan.webkit, cookies: s.scan.cookies, menu: s.scan.menu, a11y: s.scan.a11y,
    viewports: s.viewports, webkitViewports: s.webkitViewports, browserChannel: s.browserChannel, reportsDir: s.reportsDir
  }, opts);
  const emit = (e) => { try { if (o.onProgress) o.onProgress(e); } catch (err) { /* ignore UI errors */ } };
  const log = (text) => emit({ type: 'log', text });
  const stopped = () => !!(o.shouldStop && o.shouldStop());

  const startUrl = normaliseUrl(o.url);
  const maxPages = Math.max(1, Math.min(50, parseInt(o.maxPages || 5, 10)));
  const outDir = path.resolve(o.outDir || path.join(o.reportsDir, reportFolderName(startUrl)));
  fs.mkdirSync(path.join(outDir, 'screenshots'), { recursive: true });
  fs.mkdirSync(path.join(outDir, 'evidence'), { recursive: true });
  emit({ type: 'folder', dir: outDir });

  const browser = await launchChromium(o.browserChannel);
  const chromeVersion = browser.version();
  const mobileUA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/' + chromeVersion + ' Mobile Safari/537.36';
  const desktopUA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/' + chromeVersion + ' Safari/537.36';

  let wk = null;
  let webkitVersion = '';
  try {
    emit({ type: 'phase', phase: 'discover' });
    log('Finding pages on ' + startUrl + ' ...');
    let found;
    try {
      found = await discoverPages(browser, startUrl, maxPages, o.password, log);
    } catch (e) {
      if (e.code) throw e;
      throw new Error('Could not open ' + startUrl + ': ' + String(e.message).split('\n')[0]);
    }
    const pageUrls = found.pages;
    const siteUrl = pageUrls[0];
    if (found.blocked) log('Warning: ' + found.blocked);

    if (o.webkit) {
      try {
        wk = await launchWebkit();
        webkitVersion = wk.version();
      } catch (e) {
        log('Safari engine skipped: ' + e.message);
      }
    }
    const runs = o.viewports.map((vp, i) => ({ engine: 'chromium', vp, once: i === 0 }));
    if (wk) o.webkitViewports.forEach((vp) => runs.push({ engine: 'webkit', vp, once: false }));
    const totalSteps = runs.length * pageUrls.length;
    emit({ type: 'plan', pages: pageUrls, runs: runs.map((r) => ({ engine: r.engine, width: r.vp.width, label: r.vp.label })), total: totalSteps });
    log('Scanning ' + pageUrls.length + ' page(s) at ' + o.viewports.length + ' screen sizes' + (wk ? ' + ' + o.webkitViewports.length + ' in Safari\'s engine' : '') + ':');
    pageUrls.forEach((p) => log('  ' + p));

    const groups = new Map();
    const dynamicMeta = {};
    const pagesInfo = pageUrls.map((url) => ({ url, title: '', error: '' }));
    const folds = [];
    const menuShots = [];
    const overlays = [];
    const menuResults = [];
    const links = new Map();
    const perf = [];
    const facts = { isWebflow: false };
    let a11yRan = false;
    let evidenceSeq = 0;
    let done = 0;

    const metaOf = (check) => catalog[check] || dynamicMeta[check];
    const groupFor = (check, el) => {
      const cat = metaOf(check);
      if (!cat) return null;
      const key = cat.perElement ? check + '|' + ((el && (el.key || el.selector)) || '') : check;
      let g = groups.get(key);
      if (!g) {
        g = { check, key, pages: new Set(), viewports: new Set(), webkitViewports: new Set(), engines: new Set(), elements: new Map(), details: new Set(), evidence: [], count: 0 };
        groups.set(key, g);
      }
      return g;
    };
    const record = (check, el, where, detail) => {
      const g = groupFor(check, el);
      if (!g) return null;
      g.pages.add(where.page);
      g.engines.add(where.engine || 'chromium');
      if (where.engine === 'webkit') g.webkitViewports.add(where.width);
      else g.viewports.add(where.width);
      if (detail) g.details.add((pageUrls.length > 1 ? pathOf(where.page) + ': ' : '') + detail);
      if (el) {
        const ek = el.key || el.selector + '|' + el.text;
        if (!g.elements.has(ek)) g.elements.set(ek, Object.assign({}, el, { page: where.page }));
      }
      return g;
    };
    const addEvidence = async (g, page, rect, check, where) => {
      if (!g || g.evidence.length >= 2 || !rect) return;
      const file = 'evidence/e' + String(++evidenceSeq).padStart(3, '0') + '-' + check.replace(/[^a-z0-9-]/gi, '_') + '-' + (where.engine === 'webkit' ? 'safari-' : '') + where.width + '.jpg';
      if (await cropEvidence(page, rect, path.join(outDir, file))) {
        g.evidence.push({ file, caption: where.width + 'px wide' + (where.engine === 'webkit' ? ' (Safari engine)' : '') + ' · ' + pathOf(where.page) });
      }
    };
    const addOverlays = (acts, where) => acts.forEach((a) => overlays.push(Object.assign({ page: where.page, width: where.width, engine: where.engine }, a)));

    let currentEngine = null;
    for (const run of runs) {
      if (stopped()) break;
      const { vp, once, engine } = run;
      const isMobile = vp.width <= 991;
      const b = engine === 'webkit' ? wk : browser;
      const ua = engine === 'webkit'
        ? (isMobile ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' : undefined)
        : (isMobile ? mobileUA : desktopUA);
      if (engine !== currentEngine) {
        currentEngine = engine;
        emit({ type: 'phase', phase: engine });
      }
      const context = await b.newContext({
        viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 1, isMobile, hasTouch: isMobile,
        userAgent: ua, ignoreHTTPSErrors: true, storageState: found.storageState || undefined
      });
      for (let pi = 0; pi < pageUrls.length; pi++) {
        if (stopped()) break;
        const url = pageUrls[pi];
        if (pagesInfo[pi].error) {
          done++;
          continue;
        }
        const where = { page: url, width: vp.width, engine };
        emit({ type: 'step', state: 'start', page: url, pageIndex: pi, width: vp.width, engine, done, total: totalSteps });
        const page = await context.newPage();
        let weight = 0;
        let requests = 0;
        const pending = [];
        page.on('pageerror', (e) => {
          const msg = String(e.message || e).split('\n')[0].slice(0, 220);
          record('js-error', { selector: '', text: msg, key: msg.slice(0, 120) }, where);
        });
        page.on('console', (m) => {
          if (m.type() !== 'error') return;
          const msg = m.text().split('\n')[0].slice(0, 220);
          if (/Failed to load resource|net::ERR_/i.test(msg)) return; // covered by the network checks
          record('console-error', { selector: '', text: msg, key: msg.slice(0, 120) }, where);
        });
        page.on('response', (res) => {
          if (res.status() < 400) return;
          const type = res.request().resourceType();
          const rurl = res.url();
          let host = '';
          try { host = new URL(rurl).host; } catch (e) { return; }
          const ours = sameSite(rurl, siteUrl) || /website-files\.com|webflow\.com/i.test(host);
          if (type === 'stylesheet' || type === 'script' || type === 'font' || (type === 'image' && ours)) {
            record('resource-failed', { selector: '', text: '', url: rurl.slice(0, 200), key: rurl, note: type + ', error ' + res.status() }, where);
          }
        });
        if (once) {
          page.on('requestfinished', (req) => {
            pending.push(req.sizes().then((sz) => {
              weight += sz.responseBodySize || 0;
              requests++;
              if (req.resourceType() === 'image' && sz.responseBodySize >= 500 * 1024) {
                record('img-heavy', { selector: '', text: '', url: req.url().slice(0, 200), key: req.url(), note: Math.round(sz.responseBodySize / 1024) + ' KB' }, where);
              }
            }).catch(() => {}));
          });
        }
        let ok = true;
        try {
          const response = await gotoPage(page, url);
          if (response && response.status() >= 400 && !(pi === 0 && found.blocked)) throw new Error('page returned error ' + response.status());
          if (once) {
            const lcp = await page.evaluate(() => new Promise((resolve) => {
              let v = 0;
              try {
                new PerformanceObserver((l) => {
                  for (const e of l.getEntries()) v = Math.max(v, e.startTime);
                }).observe({ type: 'largest-contentful-paint', buffered: true });
              } catch (e) { /* not supported */ }
              setTimeout(() => resolve(Math.round(v)), 500);
            })).catch(() => 0);
            if (lcp > 4000) record('lcp-poor', null, where, (lcp / 1000).toFixed(1) + ' seconds');
            else if (lcp > 2500) record('lcp-slow', null, where, (lcp / 1000).toFixed(1) + ' seconds');
            perf.push({ page: url, lcpMs: lcp });
          }
          if (o.cookies) addOverlays(await dismissOverlays(page), where);
          await autoScroll(page);
          if (o.cookies) addOverlays(await dismissOverlays(page), where); // pop-ups that appear after scrolling or a delay
          const base = String(pi + 1).padStart(2, '0') + '-' + slug(url) + '-' + (engine === 'webkit' ? 'safari-' : '') + vp.width;
          const foldFile = 'screenshots/' + base + '-fold.jpg';
          await page.screenshot({ path: path.join(outDir, foldFile), type: 'jpeg', quality: 62 }).catch(() => {});
          folds.push({ pageIndex: pi, page: url, width: vp.width, engine, file: foldFile });

          const result = await page.evaluate(pageChecks, { width: vp.width, once, isMobile });
          if (once) {
            pagesInfo[pi].title = result.facts.title || '';
            if (result.facts.isWebflow) facts.isWebflow = true;
            for (const l of result.facts.links || []) {
              const href = stripHash(l.href);
              if (!/^https?:/i.test(href)) continue;
              if (!links.has(href)) links.set(href, { text: l.text, selector: l.selector, foundOn: url });
            }
          }
          await page.screenshot({ path: path.join(outDir, 'screenshots/' + base + '-full.jpg'), type: 'jpeg', quality: 55, fullPage: true }).catch(() => {});

          for (const f of result.findings) {
            if (!f.elements.length) {
              record(f.check, null, where, f.detail);
              continue;
            }
            let g = null;
            for (const el of f.elements) {
              g = record(f.check, el, where, '');
              if (g && catalog[f.check].perElement && EVIDENCE_CHECKS.has(f.check)) await addEvidence(g, page, el.rect, f.check, where);
            }
            if (g && !catalog[f.check].perElement) {
              g.count = Math.max(g.count, f.count);
              if (EVIDENCE_CHECKS.has(f.check)) await addEvidence(g, page, f.elements[0].rect, f.check, where);
            }
          }

          if (once && o.a11y) {
            try {
              const violations = await a11y.runAxe(page);
              a11yRan = true;
              for (const v of violations) {
                const { check, meta } = a11y.toCheck(v);
                dynamicMeta[check] = meta;
                let g = null;
                for (const n of v.nodes) g = record(check, { selector: n.selector, text: n.text, note: n.note, key: n.selector }, where, '');
                if (g) {
                  g.count = Math.max(g.count, v.count);
                  const first = v.nodes.find((n) => n.rect && n.rect.w > 0 && n.rect.h > 0);
                  if (first) await addEvidence(g, page, first.rect, check, where);
                }
              }
            } catch (e) {
              log('Accessibility check skipped on ' + pathOf(url) + ': ' + String(e.message).split('\n')[0]);
            }
          }

          // The navigation is shared across pages, so the mobile menu is tested on the first page.
          if (o.menu && pi === 0 && vp.width <= 767) {
            const shot = 'screenshots/' + base + '-menu.jpg';
            const m = await checkMobileMenu(page, path.join(outDir, shot));
            if (m) {
              menuResults.push({ width: vp.width, engine, opened: m.opened, closed: m.closed, links: m.links, unreachable: m.unreachable });
              if (m.screenshot) menuShots.push({ width: vp.width, engine, file: shot });
              const el = { selector: m.button.selector, text: '', key: m.button.selector };
              const shotEvidence = (g) => {
                if (g && m.screenshot && g.evidence.length < 2) g.evidence.push({ file: shot, caption: 'Menu open at ' + vp.width + 'px' + (engine === 'webkit' ? ' (Safari engine)' : '') });
              };
              if (!m.opened) {
                const g = record('menu-no-open', Object.assign({ note: 'tapped the menu button, no menu links appeared' }, el), where, '');
                await addEvidence(g, page, m.button.rect, 'menu-no-open', where);
              } else {
                if (m.unreachable > 0) {
                  shotEvidence(record('menu-cut-off', Object.assign({ note: m.unreachable + ' of ' + m.links + ' menu links cannot be reached' + (m.unreachableText.length ? ': ' + m.unreachableText.join(', ') : '') }, el), where, ''));
                }
                if (m.closed === false) {
                  shotEvidence(record('menu-no-close', Object.assign({ note: 'menu stayed open after tapping the button again and pressing Escape' }, el), where, ''));
                }
              }
            }
          }

          if (once) {
            await Promise.all(pending);
            const p = perf.find((x) => x.page === url);
            if (p) Object.assign(p, { bytes: weight, requests });
            if (weight > 5 * 1024 * 1024) record('page-heavy', null, where, (weight / 1048576).toFixed(1) + ' MB downloaded');
          }
          log('  ' + (engine === 'webkit' ? 'Safari ' : '') + String(vp.width).padStart(4) + 'px  ' + pathOf(url) + '  ok');
        } catch (e) {
          ok = false;
          const msg = String(e.message).split('\n')[0];
          if (once) pagesInfo[pi].error = msg;
          log('  ' + (engine === 'webkit' ? 'Safari ' : '') + String(vp.width).padStart(4) + 'px  ' + pathOf(url) + '  FAILED: ' + msg);
        } finally {
          await page.close().catch(() => {});
        }
        done++;
        emit({ type: 'step', state: ok ? 'done' : 'failed', page: url, pageIndex: pi, width: vp.width, engine, done, total: totalSteps });
      }
      await context.close().catch(() => {});
    }

    // ---------- Link check ----------
    let linkCheck = null;
    if (o.links && !stopped()) {
      emit({ type: 'phase', phase: 'links' });
      const all = Array.from(links.entries()).filter(([href]) => !pageUrls.includes(href));
      const internal = all.filter(([h]) => sameSite(h, siteUrl)).slice(0, 200);
      const external = all.filter(([h]) => !sameSite(h, siteUrl)).slice(0, 80);
      const todo = internal.concat(external);
      log('Checking ' + todo.length + ' links ...');
      const cookie = found.storageState
        ? found.storageState.cookies.filter((c) => sameSite('https://' + c.domain.replace(/^\./, ''), siteUrl)).map((c) => c.name + '=' + c.value).join('; ')
        : '';
      let unverified = 0;
      let checked = 0;
      const flag = (href, info, isInternal, status) => record(isInternal ? 'link-broken-internal' : 'link-broken-external',
        { selector: info.selector, text: info.text, url: href.slice(0, 200), key: href, note: href.slice(0, 120) + ' returns error ' + status },
        { page: info.foundOn, width: o.viewports[0].width, engine: 'chromium' });
      const recheck = [];
      await pool(todo, 6, async ([href, info]) => {
        if (stopped()) return;
        const isInternal = sameSite(href, siteUrl);
        const res = await checkLink(href, desktopUA, isInternal ? cookie : '');
        const dead = res.status === 404 || res.status === 410 || (isInternal && (res.status >= 500 || (found.passwordProtected && res.status >= 400)));
        if (dead && isInternal) recheck.push([href, info]);
        else if (dead) flag(href, info, false, res.status);
        else if (!res.status || res.status >= 400) unverified++;
        emit({ type: 'links', checked: ++checked, total: todo.length });
      });
      // Some servers answer scripts differently from browsers, so a dead internal link only counts
      // once the real browser also gets an error page.
      if (recheck.length && !stopped()) {
        const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, userAgent: desktopUA, ignoreHTTPSErrors: true, storageState: found.storageState || undefined });
        const page = await ctx.newPage();
        for (const [href, info] of recheck.slice(0, 25)) {
          try {
            const response = await page.goto(href, { waitUntil: 'domcontentloaded', timeout: 25000 });
            const status = response ? response.status() : 0;
            if (status >= 400) flag(href, info, true, status);
            else if (!status) unverified++;
          } catch (e) {
            unverified++;
          }
        }
        unverified += Math.max(0, recheck.length - 25);
        await ctx.close();
      }
      linkCheck = { checked: todo.length, unverified };
    }

    if (stopped()) {
      const err = new Error('Scan stopped.');
      err.code = 'STOPPED';
      throw err;
    }

    // ---------- Assemble ----------
    emit({ type: 'phase', phase: 'assemble' });
    const list = Array.from(groups.values()).map((g) => {
      const cat = metaOf(g.check);
      const elements = Array.from(g.elements.values()).map((e) => {
        const copy = Object.assign({}, e);
        delete copy.key;
        delete copy.rect;
        return copy;
      });
      return {
        check: g.check, key: g.key, severity: cat.severity, category: cat.group, title: cat.title, why: cat.why, fix: cat.fix,
        verify: !!cat.verify, sizeIndependent: SIZE_INDEPENDENT.has(g.check),
        pages: Array.from(g.pages), viewports: Array.from(g.viewports), webkitViewports: Array.from(g.webkitViewports),
        safariOnly: g.engines.size === 1 && g.engines.has('webkit'),
        details: Array.from(g.details), elements, count: Math.max(elements.length, cat.perElement ? 0 : g.count), evidence: g.evidence
      };
    }).sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity] || a.category.localeCompare(b.category) || a.title.localeCompare(b.title));
    list.forEach((g, i) => {
      g.num = i + 1;
      g.id = 'F' + (i + 1);
    });

    const hit = new Set(list.map((g) => g.check));
    const skipped = new Set(o.links ? [] : ['link-broken-internal', 'link-broken-external']);
    if (!o.menu || !menuResults.length) ['menu-no-open', 'menu-cut-off', 'menu-no-close'].forEach((k) => skipped.add(k));
    const passed = Object.keys(catalog)
      .filter((k) => !hit.has(k) && !skipped.has(k) && !(k === 'lcp-slow' && hit.has('lcp-poor')) && !(k === 'lcp-poor' && hit.has('lcp-slow')) && k !== 'h-overflow-masked')
      .map((k) => catalog[k].title);
    if (a11yRan && !list.some((g) => g.check.startsWith('a11y:'))) passed.push('WCAG 2.1 AA automated accessibility rules');

    const data = {
      tool: 'webflow-caretaker', version: require('../../package.json').version, url: siteUrl, scannedAt: new Date().toISOString(),
      browser: 'Chrome ' + chromeVersion, webkit: webkitVersion ? 'WebKit ' + webkitVersion : '', isWebflow: facts.isWebflow,
      staging: /\.webflow\.io$/i.test(new URL(siteUrl).host), passwordProtected: found.passwordProtected, blocked: found.blocked,
      pages: pagesInfo, viewports: o.viewports, webkitViewports: wk ? o.webkitViewports : [], perf, linkCheck, folds, menuShots,
      menu: menuResults, overlays: overlays.slice(0, 20), a11y: a11yRan,
      options: { maxPages, links: !!o.links, webkit: !!wk, cookies: !!o.cookies, menu: !!o.menu, a11y: !!o.a11y },
      passed, groups: list
    };
    fs.writeFileSync(path.join(outDir, 'findings.json'), JSON.stringify(data, null, 2));
    return outDir;
  } finally {
    if (wk) await wk.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

module.exports = { scan, normaliseUrl, bareHost, pathOf, sameSite };
