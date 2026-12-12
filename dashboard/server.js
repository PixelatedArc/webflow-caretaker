'use strict';
// Local dashboard for Webflow Caretaker. Listens on 127.0.0.1 only and requires a random key
// that is created each time it starts (it is in the address the browser opens). It reads the
// job ledger and the reports, manages clients and runs site checks. It deliberately has no way
// to approve, edit, publish or email anything: those stay in Claude, with your approval.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, exec } = require('child_process');
const P = require('../lib/paths');
const ct = require('../bin/caretaker');
const sc = require('../lib/sitecheck');

const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.pdf': 'application/pdf', '.svg': 'image/svg+xml', '.webp': 'image/webp' };
const WAIT_YOU = new Set(['new', 'needs_owner', 'planned', 'changes_requested', 'client_approved']);
const WAIT_CLIENT = new Set(['needs_client', 'preview_sent']);

const runs = new Map(); // clientId -> { kind, startedAt, log[], status, result }

function rel(file) { return file ? path.relative(P.HOME, file).split(path.sep).join('/') : ''; }
function safeRead(fn, fb) { try { return fn(); } catch (e) { return fb; } }

function state() {
  const cfg = safeRead(() => ct.loadConfig(), {});
  const clients = safeRead(() => ct.loadClients(), []);
  const jobs = safeRead(() => ct.allJobs(), []);
  const reports = safeRead(() => sc.listReports(), []);
  const month = new Date().toISOString().slice(0, 7);
  const name = (id) => (clients.find((c) => c.id === id) || { name: id }).name;
  const jobRows = jobs.map((j) => ({
    id: j.id, clientId: j.clientId, clientName: name(j.clientId), state: j.state, round: j.round,
    subject: j.source && j.source.subject, request: j.request, receivedAt: j.receivedAt, updatedAt: j.updatedAt,
    open: ct.OPEN_STATES.includes(j.state), waiting: ct.WAITING[j.state] || '',
    on: WAIT_YOU.has(j.state) ? 'you' : WAIT_CLIENT.has(j.state) ? 'client' : ct.OPEN_STATES.includes(j.state) ? 'agent' : 'done',
    hasShots: !!(j.shots && Object.keys(j.shots).length), changes: j.plan ? j.plan.changes.length : 0,
  })).reverse();
  const clientRows = clients.map((c) => {
    const last = reports.find((r) => r.clientId === c.id);
    return Object.assign({}, c, {
      siteUrl: safeRead(() => sc.siteUrlFor(c), ''),
      usage: { used: jobs.filter((j) => j.clientId === c.id && (j.createdAt || '').slice(0, 7) === month && j.state !== 'cancelled').length, cap: c.plan && c.plan.requestsPerMonth },
      lastCheck: last ? { at: last.scannedAt, score: last.score, counts: last.counts, kind: last.kind,
        pdf: last.hasPdf ? rel(path.join(last.dir, 'report.pdf')) : '', weekly: last.hasWeekly ? rel(path.join(last.dir, fs.existsSync(path.join(last.dir, 'weekly.pdf')) ? 'weekly.pdf' : 'weekly.html')) : '' } : null,
      run: runs.has(c.id) ? publicRun(runs.get(c.id)) : null,
    });
  });
  const open = jobRows.filter((j) => j.open);
  return {
    version: ct.VERSION, home: P.HOME,
    owner: { name: cfg.ownerName || '', gmail: cfg.ownerGmail || '' }, brand: cfg.brand || {},
    kpis: {
      open: open.length, you: open.filter((j) => j.on === 'you').length, client: open.filter((j) => j.on === 'client').length,
      liveThisMonth: jobs.filter((j) => j.state === 'closed' && (j.evidence && j.evidence.livePublishedAt || '').slice(0, 7) === month).length,
      clients: clients.filter((c) => c.active !== false).length,
    },
    clients: clientRows, jobs: jobRows,
    reports: reports.slice(0, 200).map((r) => ({
      clientId: r.clientId, clientName: name(r.clientId), kind: r.kind, at: r.scannedAt, url: r.url, score: r.score, counts: r.counts,
      compare: r.compare, folder: r.folder,
      pdf: r.hasPdf ? rel(path.join(r.dir, 'report.pdf')) : '', html: r.hasHtml ? rel(path.join(r.dir, 'report.html')) : '',
      weekly: r.hasWeekly ? rel(path.join(r.dir, fs.existsSync(path.join(r.dir, 'weekly.pdf')) ? 'weekly.pdf' : 'weekly.html')) : '',
    })),
    weekly: safeRead(() => sc.weeklyStatus(), { scheduled: false }),
  };
}

function publicRun(r) { return { kind: r.kind, startedAt: r.startedAt, status: r.status, log: r.log.slice(-6), result: r.result }; }

function jobDetail(id) {
  const j = ct.loadJob(id);
  const shots = {};
  for (const [round, phases] of Object.entries(j.shots || {})) {
    shots[round] = {};
    for (const [phase, s] of Object.entries(phases)) shots[round][phase] = Object.assign({}, s, { files: (s.files || []).map((f) => Object.assign({}, f, { file: rel(f.file) })) });
  }
  return Object.assign({}, j, { shots, waiting: ct.WAITING[j.state] || '' });
}

function startRun(clientId, kind) {
  if (runs.has(clientId) && runs.get(clientId).status === 'running') throw new ct.UserError('A check is already running for this client.');
  const client = ct.loadClients().find((c) => c.id === clientId);
  if (!client) throw new ct.UserError('Unknown client.');
  const r = { kind, startedAt: new Date().toISOString(), log: [], status: 'running', result: null };
  runs.set(clientId, r);
  const child = spawn(process.execPath, [path.join(P.ROOT, 'bin', 'caretaker.js'), kind === 'weekly' ? 'weekly' : 'check', clientId],
    { env: process.env, windowsHide: true });
  let out = '';
  child.stdout.on('data', (b) => { out += b; });
  child.stderr.on('data', (b) => String(b).split(/\r?\n/).filter(Boolean).forEach((l) => { r.log.push(l); if (r.log.length > 200) r.log.shift(); }));
  child.on('close', (code) => {
    r.status = code === 0 ? 'done' : 'failed';
    r.finishedAt = new Date().toISOString();
    r.result = safeRead(() => JSON.parse(out), { error: out.trim().slice(-400) || r.log.slice(-3).join(' ') });
  });
  return publicRun(r);
}

function upsertClient(input) {
  const clients = ct.loadClients();
  const c = Object.assign({}, input);
  c.emails = (Array.isArray(c.emails) ? c.emails : String(c.emails || '').split(/[,\s]+/)).map((e) => e.trim()).filter(Boolean);
  c.liveDomains = (Array.isArray(c.liveDomains) ? c.liveDomains : String(c.liveDomains || '').split(/[,\s]+/)).map((d) => d.trim().replace(/^https?:\/\//, '').replace(/\/$/, '')).filter(Boolean);
  if (c.stagingUrl) c.stagingUrl = String(c.stagingUrl).trim().replace(/\/$/, '');
  if (c.requestsPerMonth !== undefined) { c.plan = { name: (c.plan && c.plan.name) || 'Care', requestsPerMonth: Number(c.requestsPerMonth) || 0 }; delete c.requestsPerMonth; }
  const i = clients.findIndex((x) => x.id === c.id);
  const isNew = i < 0;
  const merged = isNew ? Object.assign({ cmsStagingIsolated: null, weeklyReport: true, active: true }, c) : Object.assign({}, clients[i], c);
  const next = clients.slice();
  if (isNew) next.push(merged); else next[i] = merged;
  const problems = ct.validateClients(next);
  if (problems.length) throw new ct.UserError(problems.join('\n'));
  ct.saveClients(next);
  return { client: merged, isNew, emailsChanged: isNew || JSON.stringify((clients[i] || {}).emails) !== JSON.stringify(merged.emails) };
}

function saveSettings(input) {
  const cfg = ct.loadConfig();
  if (input.ownerName !== undefined) cfg.ownerName = String(input.ownerName).trim();
  if (input.ownerGmail !== undefined) cfg.ownerGmail = String(input.ownerGmail).trim().toLowerCase();
  if (input.brand) cfg.brand = Object.assign({}, cfg.brand || {}, input.brand);
  if (input.emails) for (const k of Object.keys(cfg.emails)) if (typeof input.emails[k] === 'string') cfg.emails[k] = input.emails[k];
  ct.writeJson(P.CONFIG_FILE, cfg);
  return { ok: true };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 1e6) { reject(new Error('Too large')); req.destroy(); } });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(new ct.UserError('Invalid JSON')); } });
  });
}

function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}

function serveFile(res, file, root) {
  const resolved = path.resolve(root, file);
  if (!resolved.startsWith(path.resolve(root) + path.sep) || !fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) return send(res, 404, { error: 'Not found' });
  res.writeHead(200, { 'content-type': TYPES[path.extname(resolved).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  fs.createReadStream(resolved).pipe(res);
}

function handler(token, port) {
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  return async (req, res) => {
    try {
      // Blocks DNS-rebinding: only requests addressed to this computer are served.
      if (!hosts.has(req.headers.host)) return send(res, 403, { error: 'Forbidden host' });
      const u = new URL(req.url, `http://${req.headers.host}`);
      const given = req.headers['x-caretaker-key'] || u.searchParams.get('k');
      const keyOk = given && given.length === token.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(token));
      if (u.pathname === '/' || u.pathname === '/index.html') {
        if (!keyOk) return send(res, 401, '<p style="font:16px sans-serif;padding:40px">Open the dashboard from the address printed when it started (it contains a key).</p>', 'text/html; charset=utf-8');
        return serveFile(res, 'index.html', PUBLIC);
      }
      if (u.pathname.startsWith('/assets/')) return serveFile(res, u.pathname.slice('/assets/'.length), PUBLIC);
      if (!keyOk) return send(res, 401, { error: 'Missing or wrong key' });
      if (u.pathname.startsWith('/files/')) return serveFile(res, decodeURIComponent(u.pathname.slice('/files/'.length)), P.HOME);

      const m = req.method;
      if (m === 'POST' && req.headers['content-type'] !== 'application/json') return send(res, 415, { error: 'JSON only' });
      if (m === 'GET' && u.pathname === '/api/state') return send(res, 200, state());
      let mm;
      if (m === 'GET' && (mm = u.pathname.match(/^\/api\/jobs\/(J-\d{8}-\d{2,})$/))) return send(res, 200, jobDetail(mm[1]));
      if (m === 'GET' && u.pathname === '/api/monthly') return send(res, 200, { text: ct.cmdReport(u.searchParams.get('client'), u.searchParams.get('month') || undefined) });
      if (m === 'POST' && u.pathname === '/api/clients') return send(res, 200, upsertClient(await readBody(req)));
      if (m === 'POST' && u.pathname === '/api/settings') return send(res, 200, saveSettings(await readBody(req)));
      if (m === 'POST' && u.pathname === '/api/checks') { const b = await readBody(req); return send(res, 200, startRun(b.clientId, b.kind)); }
      if (m === 'POST' && u.pathname === '/api/schedule') { const b = await readBody(req); return send(res, 200, b.off ? sc.unscheduleWeekly() : sc.scheduleWeekly(b)); }
      return send(res, 404, { error: 'Not found' });
    } catch (e) {
      const user = e instanceof ct.UserError;
      return send(res, user ? 400 : 500, { error: user ? e.message : 'Something went wrong: ' + e.message });
    }
  };
}

function openBrowser(url) {
  const cmd = process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
  exec(cmd, { windowsHide: true }, () => {});
}

async function start(o = {}) {
  const cfg = safeRead(() => ct.loadConfig(), {});
  if (!fs.existsSync(P.CONFIG_FILE)) ct.initData({});
  safeRead(() => sc.writeLauncher(), null);
  const token = crypto.randomBytes(18).toString('base64url');
  let port = o.port || (cfg.dashboard && cfg.dashboard.port) || 4807;
  for (let i = 0; i < 15; i++, port++) {
    const server = http.createServer();
    const ok = await new Promise((resolve) => {
      server.once('error', () => resolve(false));
      server.listen(port, '127.0.0.1', () => resolve(true));
    });
    if (ok) {
      server.on('request', handler(token, port));
      const url = `http://127.0.0.1:${port}/?k=${token}`;
      if (o.open !== false) openBrowser(url);
      return { url, port, server, token };
    }
  }
  throw new Error('No free port found for the dashboard.');
}

module.exports = { start, state, upsertClient, handler };
