'use strict';
// Site checks and weekly reports. Runs the bundled scanner (adapted from Breakpoint QA) on a
// client's site, applies the built-in offline review, compares with that client's previous check,
// and writes report.html / report.pdf. A weekly report adds a one-page summary (weekly.pdf):
// site health, what changed since last week, and the care work done in the last 7 days.
// Pure Node: no Claude, no connectors. It only reads public pages.
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { execFileSync } = require('child_process');
const P = require('./paths');
const { scan } = require('./engine/scanner');
const { autoReview } = require('./engine/reviewer');
const { compare, saveCompare } = require('./engine/compare');
const { render } = require('./engine/render');
const history = require('./engine/history');
const { launchChromium } = require('./engine/browser');

const readJson = (f, fb = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, '')); } catch (e) { return fb; } };
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function siteUrlFor(client) {
  if (client.liveDomains && client.liveDomains.length) return 'https://' + client.liveDomains[0].replace(/^https?:\/\//, '').replace(/\/$/, '');
  return client.stagingUrl.replace(/\/$/, '');
}
const clientReportsDir = (clientId) => path.join(P.REPORTS_DIR, clientId);

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
}

// Every report of one client (or all clients), newest first, with its meta.json.
function listReports(clientId) {
  const ids = clientId ? [clientId] : (fs.existsSync(P.REPORTS_DIR) ? fs.readdirSync(P.REPORTS_DIR) : []);
  const out = [];
  for (const id of ids) {
    for (const r of history.list(clientReportsDir(id))) {
      const meta = readJson(path.join(r.dir, 'meta.json'), {});
      out.push(Object.assign({}, r, { clientId: id, kind: meta.kind || 'check', meta,
        hasWeekly: fs.existsSync(path.join(r.dir, 'weekly.pdf')) || fs.existsSync(path.join(r.dir, 'weekly.html')) }));
    }
  }
  return out.sort((a, b) => String(b.scannedAt).localeCompare(String(a.scannedAt)));
}

function brandFrom(config) {
  const b = config.brand || {};
  return {
    id: 'caretaker', label: b.name || config.ownerName || '', name: b.name || config.ownerName || '',
    tagline: b.tagline || 'Website care', logo: '', accent: b.accent || '#4f46e5',
    ctaHeading: '', ctaText: '', ctaLinkLabel: '', ctaUrl: '', tiers: [],
  };
}

/**
 * runCheck(client, config, { kind: 'check'|'weekly', pages, jobs, onProgress }) -> result
 */
async function runCheck(client, config, o = {}) {
  const kind = o.kind === 'weekly' ? 'weekly' : 'check';
  const emit = (e) => { try { if (o.onProgress) o.onProgress(e); } catch (err) { /* ignore */ } };
  const url = siteUrlFor(client);
  const base = clientReportsDir(client.id);
  fs.mkdirSync(base, { recursive: true });
  const previous = history.list(base)[0] || null;
  const outDir = path.join(base, `${stamp()}-${kind}`);
  const startedAt = new Date().toISOString();
  const sc = config.siteChecks || {};
  emit({ type: 'log', text: `Checking ${url} (${kind}) ...` });

  const dir = await scan({
    url, outDir, reportsDir: base, maxPages: o.pages || sc.pages || 5,
    links: sc.links !== false, a11y: sc.a11y !== false, menu: true, cookies: true, webkit: false,
    browserChannel: config.browserChannel || 'auto', password: client.sitePassword || undefined,
    onProgress: emit,
  });
  const data = readJson(path.join(dir, 'findings.json'));
  const brand = brandFrom(config);
  fs.writeFileSync(path.join(dir, 'review.json'), JSON.stringify(autoReview(data, brand), null, 2));

  let comparison = null;
  if (previous && fs.existsSync(path.join(previous.dir, 'findings.json'))) {
    comparison = compare(previous.dir, dir);
    saveCompare(dir, comparison);
  }
  emit({ type: 'log', text: 'Building the PDF report ...' });
  const result = await render(dir, { brand, pdf: true, browserChannel: config.browserChannel });

  const meta = {
    clientId: client.id, clientName: client.name, kind, url, startedAt, finishedAt: new Date().toISOString(),
    score: result.score, counts: result.counts, total: result.total,
    compare: comparison ? { baseline: comparison.baseline.folder, previousScore: comparison.baseline.score,
      fixed: comparison.fixed.length, added: comparison.added.length, remaining: comparison.remaining.length } : null,
  };
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2));

  if (kind === 'weekly') {
    emit({ type: 'log', text: 'Building the weekly summary ...' });
    const w = await renderWeekly({ dir, client, config, meta, comparison, jobs: o.jobs || [] });
    meta.weeklyPdf = w.pdf; meta.weeklyHtml = w.html;
    fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2));
  }
  emit({ type: 'done', dir, pdf: result.pdf });
  return Object.assign({ dir, pdf: result.pdf, html: result.html }, meta);
}

// Care work in the last 7 days, from the job ledger.
function weekActivity(jobs, clientId, endIso) {
  const end = Date.parse(endIso); const start = end - 7 * 864e5;
  const mine = jobs.filter((j) => j.clientId === clientId);
  const inWeek = (iso) => iso && Date.parse(iso) >= start && Date.parse(iso) <= end;
  return {
    received: mine.filter((j) => inWeek(j.receivedAt || j.createdAt)),
    live: mine.filter((j) => j.state === 'closed' && inWeek(j.evidence && j.evidence.livePublishedAt)),
    open: mine.filter((j) => !['closed', 'cancelled', 'reverted'].includes(j.state)),
    from: new Date(start).toISOString(), to: new Date(end).toISOString(),
  };
}

function weeklyHtml({ client, config, meta, comparison, activity }) {
  const brand = brandFrom(config);
  const d = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const delta = meta.compare ? meta.score - meta.compare.previousScore : null;
  const deltaTxt = delta == null ? 'First check: this is the baseline.' : delta === 0 ? 'Same as last check.' : `${delta > 0 ? '+' : ''}${delta} since last check.`;
  const c = meta.counts || {};
  const changeLine = (ch) => ch.kind === 'cms-create' ? `${esc(ch.where)}: added` : ch.kind === 'image' ? `${esc(ch.where)}: image replaced` : `${esc(ch.where)}: updated`;
  const jobsList = (arr) => arr.length ? arr.map((j) => `<li><b>${esc(j.source.subject)}</b>${j.plan ? '<ul>' + j.plan.changes.map((ch) => `<li>${changeLine(ch)}</li>`).join('') + '</ul>' : ''}</li>`).join('') : '<li class="none">None this week.</li>';
  const issueList = (arr, cls) => arr.slice(0, 8).map((g) => `<li class="${cls}">${esc(g.title || g.check)}${g.severity ? ` <span class="sev ${esc(g.severity)}">${esc(g.severity)}</span>` : ''}</li>`).join('') || '<li class="none">None.</li>';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(client.name)}: weekly site report</title>
<style>
:root{--a:${esc(brand.accent)};--ink:#0f172a;--mut:#64748b;--line:#e2e8f0}
*{box-sizing:border-box}body{font:14px/1.55 -apple-system,Segoe UI,Inter,Roboto,sans-serif;color:var(--ink);margin:0;padding:32px 36px}
header{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:3px solid var(--a);padding-bottom:14px;margin-bottom:22px}
h1{font-size:24px;margin:0}h2{font-size:15px;margin:26px 0 8px;text-transform:uppercase;letter-spacing:.06em;color:var(--mut)}
.sub{color:var(--mut)}.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}
.kpi{border:1px solid var(--line);border-radius:10px;padding:12px 14px}.kpi b{display:block;font-size:26px;line-height:1.1}
.kpi span{color:var(--mut);font-size:12px}.score b{color:var(--a)}ul{margin:0;padding-left:18px}li{margin:3px 0}
.none{color:var(--mut);list-style:none;margin-left:-18px}.cols{display:grid;grid-template-columns:1fr 1fr;gap:24px}
.sev{font-size:11px;padding:1px 6px;border-radius:99px;background:#f1f5f9;color:#475569}.sev.high{background:#fee2e2;color:#b91c1c}
.sev.medium{background:#fef3c7;color:#92400e}.fixed{color:#047857}footer{margin-top:30px;color:var(--mut);font-size:12px;border-top:1px solid var(--line);padding-top:10px}
</style></head><body>
<header><div><h1>${esc(client.name)}</h1><div class="sub">Weekly site report · ${d(activity.from)} to ${d(activity.to)}</div></div>
<div class="sub" style="text-align:right">${esc(brand.name)}<br>${esc(meta.url)}</div></header>
<div class="kpis">
<div class="kpi score"><b>${esc(meta.score)}</b><span>Site health score (of 100)<br>${esc(deltaTxt)}</span></div>
<div class="kpi"><b>${esc(c.high || 0)}</b><span>High-priority issues</span></div>
<div class="kpi"><b>${activity.live.length}</b><span>Changes made live this week</span></div>
<div class="kpi"><b>${activity.open.length}</b><span>Requests in progress</span></div>
</div>
<h2>Care work this week</h2><ul>${jobsList(activity.live)}</ul>
${activity.open.length ? `<h2>In progress</h2><ul>${activity.open.map((j) => `<li>${esc(j.source.subject)} <span class="sub">(${esc(j.state.replace(/_/g, ' '))})</span></li>`).join('')}</ul>` : ''}
<h2>Site health since last check</h2>
${comparison ? `<div class="cols"><div><b>Fixed (${comparison.fixed.length})</b><ul>${issueList(comparison.fixed, 'fixed')}</ul></div>
<div><b>New (${comparison.added.length})</b><ul>${issueList(comparison.added, '')}</ul></div></div>`
    : '<p class="sub">This is the first check, so there is nothing to compare with yet. Next week\'s report will show what was fixed and what is new.</p>'}
<p>Issues found now: ${esc(c.high || 0)} high, ${esc(c.medium || 0)} medium, ${esc(c.low || 0)} low. The full report with screenshots of each issue is attached as <b>report.pdf</b>.</p>
<footer>Automated check of the public site at 7 screen sizes in Chrome. It does not test logins, forms being submitted or other browsers. Generated ${d(meta.finishedAt)}.</footer>
</body></html>`;
}

async function renderWeekly({ dir, client, config, meta, comparison, jobs }) {
  const activity = weekActivity(jobs, client.id, meta.finishedAt);
  const html = path.join(dir, 'weekly.html');
  fs.writeFileSync(html, weeklyHtml({ client, config, meta, comparison, activity }));
  const pdf = path.join(dir, 'weekly.pdf');
  const browser = await launchChromium(config.browserChannel);
  try {
    const page = await browser.newPage();
    await page.goto(pathToFileURL(html).href, { waitUntil: 'load' });
    await page.pdf({ path: pdf, format: 'A4', printBackground: true, margin: { top: '10mm', bottom: '10mm', left: '8mm', right: '8mm' } });
  } finally {
    await browser.close();
  }
  return { html, pdf };
}

// ---------- weekly schedule (local, on this computer) ----------
const TASK_NAME = 'Webflow Caretaker weekly reports';
const CRON_MARK = '# webflow-caretaker-weekly';
const launcherFile = () => path.join(P.HOME, 'run-weekly.js');

// The plugin folder moves when the plugin updates, so the scheduler runs a small launcher in the
// data folder. Setup and the dashboard rewrite it to point at the current plugin folder.
function writeLauncher() {
  fs.mkdirSync(P.HOME, { recursive: true });
  const target = path.join(P.ROOT, 'bin', 'caretaker.js');
  fs.writeFileSync(launcherFile(), `// Written by Webflow Caretaker. Runs the weekly reports with the current plugin version.\n`
    + `process.argv = [process.argv[0], ${JSON.stringify(target)}, 'weekly', '--all'];\nrequire(${JSON.stringify(target)});\n`);
  return launcherFile();
}

const DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
function scheduleWeekly({ day = 'MON', time = '09:00' } = {}) {
  day = String(day).toUpperCase().slice(0, 3);
  if (!DAYS.includes(day)) throw new Error('day must be one of ' + DAYS.join(', '));
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('time must look like 09:00');
  const launcher = writeLauncher();
  if (process.platform === 'win32') {
    execFileSync('schtasks', ['/Create', '/TN', TASK_NAME, '/SC', 'WEEKLY', '/D', day, '/ST', time,
      '/TR', `"${process.execPath}" "${launcher}"`, '/F'], { stdio: 'pipe', windowsHide: true });
  } else {
    const [hh, mm] = time.split(':').map(Number);
    let cron = '';
    try { cron = execFileSync('crontab', ['-l'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString(); } catch (e) { /* none yet */ }
    const lines = cron.split('\n').filter((l) => l && !l.includes(CRON_MARK));
    lines.push(`${mm} ${hh} * * ${DAYS.indexOf(day)} "${process.execPath}" "${launcher}" ${CRON_MARK}`);
    execFileSync('crontab', ['-'], { input: lines.join('\n') + '\n' });
  }
  return { scheduled: true, day, time, launcher };
}

function unscheduleWeekly() {
  if (process.platform === 'win32') {
    try { execFileSync('schtasks', ['/Delete', '/TN', TASK_NAME, '/F'], { stdio: 'pipe', windowsHide: true }); } catch (e) { return { scheduled: false, note: 'No weekly task was set up.' }; }
  } else {
    let cron = '';
    try { cron = execFileSync('crontab', ['-l'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString(); } catch (e) { return { scheduled: false }; }
    execFileSync('crontab', ['-'], { input: cron.split('\n').filter((l) => l && !l.includes(CRON_MARK)).join('\n') + '\n' });
  }
  return { scheduled: false };
}

function weeklyStatus() {
  try {
    if (process.platform === 'win32') {
      const out = execFileSync('schtasks', ['/Query', '/TN', TASK_NAME, '/FO', 'LIST', '/V'], { stdio: 'pipe', windowsHide: true }).toString();
      const next = (out.match(/Next Run Time:\s*(.+)/) || [])[1];
      return { scheduled: true, next: next ? next.trim() : '' };
    }
    const cron = execFileSync('crontab', ['-l'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString();
    const line = cron.split('\n').find((l) => l.includes(CRON_MARK));
    return line ? { scheduled: true, cron: line.replace(CRON_MARK, '').trim() } : { scheduled: false };
  } catch (e) {
    return { scheduled: false };
  }
}

module.exports = { runCheck, listReports, siteUrlFor, weekActivity, weeklyHtml, scheduleWeekly, unscheduleWeekly, weeklyStatus, writeLauncher, brandFrom };
