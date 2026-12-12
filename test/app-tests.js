'use strict';
/*
 * Offline tests for the v2 parts: publish guard, before/after screenshot rules, preview email with
 * images, weekly report, install helpers and the local dashboard's security. Touches no website,
 * no mailbox and no real data: everything runs in a throwaway folder.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const ROOT = path.join(__dirname, '..');
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'caretaker-app-test-'));
process.env.CARETAKER_HOME = HOME;
process.env.CARETAKER_NOW = '2026-11-20T10:00:00.000Z';

const ct = require(path.join(ROOT, 'bin', 'caretaker.js'));
const sc = require(path.join(ROOT, 'lib', 'sitecheck.js'));

let passed = 0; let failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log(`  ok    ${name}`); } else { failed++; console.log(`  FAIL  ${name}${detail ? '  -> ' + detail : ''}`); }
}
function refuses(name, fn, mention) {
  try { fn(); ok(name, false, 'it was allowed'); } catch (e) {
    ok(name, e instanceof ct.UserError && (!mention || e.message.toLowerCase().includes(mention.toLowerCase())), e.message);
  }
}
async function refusesAsync(name, fn, mention) {
  try { await fn(); ok(name, false, 'it was allowed'); } catch (e) {
    ok(name, e instanceof ct.UserError && (!mention || e.message.toLowerCase().includes(mention.toLowerCase())), e.message);
  }
}

(async () => {
  console.log('\nInstall');
  const created = ct.initData({ 'owner-name': 'Sam Owner', 'owner-email': 'Sam <SAM@example.com>' });
  ok('setup creates config.json and clients.json in the data folder', created.includes('config.json') && created.includes('clients.json'));
  ok('owner details are saved and the email is cleaned', ct.loadConfig().ownerName === 'Sam Owner' && ct.loadConfig().ownerGmail === 'sam@example.com');
  ok('running setup again keeps existing files', ct.initData({}).length === 0);
  const tplText = fs.readFileSync(path.join(ROOT, 'templates', 'config.json'), 'utf8');
  ok('the config template holds no personal email address', !/@[a-z0-9-]+\.[a-z]{2,}/i.test(tplText));

  const old = fs.mkdtempSync(path.join(os.tmpdir(), 'caretaker-old-'));
  fs.mkdirSync(path.join(old, 'jobs'));
  fs.writeFileSync(path.join(old, 'jobs', 'J-20261101-01.json'), JSON.stringify({ id: 'J-20261101-01', clientId: 'acme', state: 'cancelled', round: 1, createdAt: '2026-11-01T00:00:00Z', source: { subject: 'old', messageId: 'old-1' }, history: [], approvals: [], evidence: {} }));
  const mig = ct.cmdMigrate(old);
  ok('migrate copies job files from an old install', mig.copied.includes('jobs/J-20261101-01.json'));

  const CLIENTS = [
    { id: 'acme', name: 'Acme Dental', contactFirstName: 'Dana', emails: ['dana@acme.example'], siteId: 'aaaaaaaaaaaaaaaaaaaaaaaa',
      stagingUrl: 'https://acme.webflow.io', liveDomains: ['www.acme.example'], plan: { name: 'Care', requestsPerMonth: 4 }, active: true },
  ];
  ct.saveClients(CLIENTS);

  console.log('\nPublishing sends everything: stricter guard');
  const job = ct.cmdNew({ from: 'dana@acme.example', thread: 't1', message: 'm1', subject: 'Price', request: 'Change $12 to $49' }).job;
  ct.cmdPlan(job.id, { changes: [{ kind: 'static-text', where: 'Home, price', target: { pageId: 'p' }, before: 'Plans start at $12', after: 'Plans start at $49' }],
    previewPaths: ['/pricing'], otherPendingChanges: ['About page edited after the last publish'] });
  refuses('approval is refused while other unpublished changes are not acknowledged', () => ct.cmdApprove(job.id, { step: 'stage', words: 'yes' }), 'other unpublished changes');
  const appr = ct.cmdApprove(job.id, { step: 'stage', words: 'yes, the about page can go too', 'ack-pending': 'true' });
  ok('approval with --ack-pending true is recorded with what was acknowledged', appr.approvals[0].acknowledgedPending[0].includes('About page'));
  const job2 = ct.cmdNew({ from: 'dana@acme.example', thread: 't2', message: 'm2', subject: 'Re: Hours', request: 'Change hours' }).job;
  ct.cmdPlan(job2.id, { changes: [{ kind: 'static-text', where: 'Footer', target: { pageId: 'p' }, before: '9-5', after: '8-6' }] });
  ok('approval without pending changes needs no acknowledgement', ct.cmdApprove(job2.id, { step: 'stage', words: 'ok' }).approvals.length === 1);

  console.log('\nBefore/after screenshots');
  ok('before text defaults to the planned "before" value', ct.defaultShotText(ct.loadJob(job.id), 'before') === 'Plans start at $12');
  ok('after text defaults to the planned "after" value', ct.defaultShotText(ct.loadJob(job.id), 'after') === 'Plans start at $49');
  const job3 = ct.cmdNew({ from: 'dana@acme.example', thread: 't3', message: 'm3', subject: 'X', request: 'Y' }).job;
  await refusesAsync('a screenshot is refused before there is a plan', () => ct.main(['shot', job3.id, 'before']), 'save a plan first');
  await refusesAsync('an "after" screenshot is refused before the change is on staging', () => ct.main(['shot', job.id, 'after']), 'on staging');
  await refusesAsync('an unknown phase is refused', () => ct.main(['shot', job.id, 'sideways']), 'before|after');

  console.log('\nPreview email with pictures');
  const shotDir = path.join(HOME, 'shots', job.id, 'round-1'); fs.mkdirSync(shotDir, { recursive: true });
  const files = {};
  for (const ph of ['before', 'after']) for (const vp of ['desktop', 'mobile']) {
    files[ph + vp] = path.join(shotDir, `${ph}-${vp}.jpg`); fs.writeFileSync(files[ph + vp], Buffer.from(ph + vp));
  }
  const j = ct.loadJob(job.id);
  j.shots = { 1: { before: { files: [{ viewport: 'desktop', file: files.beforedesktop, found: true }, { viewport: 'mobile', file: files.beforemobile, found: true }] },
    after: { files: [{ viewport: 'desktop', file: files.afterdesktop, found: true }, { viewport: 'mobile', file: files.aftermobile, found: true }] } } };
  ct.writeJson(path.join(HOME, 'jobs', job.id + '.json'), j);
  const plain = ct.cmdEmail(job.id, 'preview');
  ok('without --attach-dir the email has no pictures and says how to add them', !plain.htmlBody && /attach-dir/.test(plain.imagesNote));
  const attachDir = fs.mkdtempSync(path.join(os.tmpdir(), 'caretaker-attach-'));
  const em = ct.cmdEmail(job.id, 'preview', { 'attach-dir': attachDir });
  ok('pictures are copied into the attach folder and referenced from there', em.attachments && em.attachments.every((a) => a.content.includes(attachDir.replace(/\\/g, '/'))));
  ok('preview email keeps a plain-text body', typeof em.body === 'string' && em.body.includes('acme.webflow.io/pricing'));
  ok('preview email has an HTML version with four inline pictures', em.htmlBody && ['cid:att0', 'cid:att1', 'cid:att2', 'cid:att3'].every((c) => em.htmlBody.includes(c)));
  ok('attachments are Gmail file references (sha256:<hex>:<path>)', em.attachments.length === 4 && em.attachments.every((a) => /^sha256:[0-9a-f]{64}:.+\.jpg$/.test(a.content) && a.inline));
  ok('the subject is a reply subject', em.subject === 'Re: Price');
  ok('an existing "Re:" is not doubled', ct.cmdEmail(job2.id, 'clarify', { question: 'Which page?' }).subject === 'Re: Hours');
  ok('--no-images true gives the plain email only', !ct.cmdEmail(job.id, 'preview', { 'no-images': 'true', 'attach-dir': attachDir }).htmlBody);
  const evil = ct.emailWithImages('Hello <script>alert(1)</script>\n\nSee https://acme.webflow.io/x', j.shots[1]);
  ok('email HTML escapes text from the template', !evil.htmlBody.includes('<script>') && evil.htmlBody.includes('<a href="https://acme.webflow.io/x">'));

  console.log('\nWeekly report');
  const jobsForWeek = [
    { clientId: 'acme', state: 'closed', receivedAt: '2026-11-18T09:00:00Z', evidence: { livePublishedAt: '2026-11-19T09:00:00Z' }, source: { subject: '<img src=x onerror=alert(1)>' },
      plan: { changes: [{ kind: 'static-text', where: 'Home', before: 'a', after: 'b' }] } },
    { clientId: 'acme', state: 'closed', receivedAt: '2026-10-01T09:00:00Z', evidence: { livePublishedAt: '2026-10-02T09:00:00Z' }, source: { subject: 'old' }, plan: { changes: [] } },
    { clientId: 'acme', state: 'preview_sent', receivedAt: '2026-11-19T09:00:00Z', evidence: {}, source: { subject: 'Pending' } },
  ];
  const act = sc.weekActivity(jobsForWeek, 'acme', '2026-11-20T10:00:00Z');
  ok('weekly activity counts only changes made live in the last 7 days', act.live.length === 1);
  ok('weekly activity lists requests still in progress', act.open.length === 1);
  const html = sc.weeklyHtml({ client: CLIENTS[0], config: ct.loadConfig(), activity: act, comparison: null,
    meta: { url: 'https://www.acme.example', score: 82, counts: { high: 1, medium: 2, low: 3 }, compare: null, finishedAt: '2026-11-20T10:00:00Z' } });
  ok('weekly report escapes email subjects', !html.includes('<img src=x') && html.includes('&lt;img src=x'));
  ok('first weekly report says it is the baseline', html.includes('First check'));
  ok('site checks use the live domain when there is one', sc.siteUrlFor(CLIENTS[0]) === 'https://www.acme.example');
  ok('site checks use staging when there is no custom domain', sc.siteUrlFor({ ...CLIENTS[0], liveDomains: [] }) === 'https://acme.webflow.io');
  try { sc.scheduleWeekly({ day: 'XYZ' }); ok('bad schedule day is refused', false); } catch (e) { ok('bad schedule day is refused', /day must be/.test(e.message)); }
  try { sc.scheduleWeekly({ day: 'MON', time: '25:00' }); ok('bad schedule time is refused', false); } catch (e) { ok('bad schedule time is refused', /time must/.test(e.message)); }

  console.log('\nDashboard security');
  const srv = await require(path.join(ROOT, 'dashboard', 'server.js')).start({ port: 47990, open: false });
  const req = (p, o = {}) => new Promise((resolve) => {
    const r = http.request({ host: '127.0.0.1', port: srv.port, path: p, method: o.method || 'GET',
      headers: Object.assign({ host: `127.0.0.1:${srv.port}` }, o.headers || {}) }, (res) => {
      let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => resolve({ status: res.statusCode, body: d }));
    });
    if (o.body) r.write(o.body);
    r.end();
  });
  const K = { 'x-caretaker-key': srv.token };
  ok('listens on this computer only', srv.url.startsWith('http://127.0.0.1:'));
  ok('the page needs the key', (await req('/')).status === 401);
  ok('the API needs the key', (await req('/api/state')).status === 401);
  ok('a wrong key is refused', (await req('/api/state', { headers: { 'x-caretaker-key': 'x'.repeat(srv.token.length) } })).status === 401);
  ok('requests for another host name are refused (DNS rebinding)', (await req('/api/state', { headers: Object.assign({ host: 'evil.example' }, K) })).status === 403);
  const st = await req('/api/state', { headers: K });
  const state = JSON.parse(st.body);
  ok('state loads with the key', st.status === 200 && state.clients.length === 1 && state.kpis.you >= 1);
  ok('the job list shows who each job waits on', state.jobs.some((x) => x.on === 'you'));
  ok('job detail loads', (await req('/api/jobs/' + job.id, { headers: K })).status === 200);
  ok('files outside the data folder are not served', (await req('/files/..%2F..%2Fwindows%2Fwin.ini', { headers: K })).status === 404);
  ok('screenshots inside the data folder are served', (await req(`/files/shots/${job.id}/round-1/before-desktop.jpg`, { headers: K })).status === 200);
  ok('POST without JSON content type is refused', (await req('/api/settings', { method: 'POST', headers: K, body: '{}' })).status === 415);
  const J = Object.assign({ 'content-type': 'application/json' }, K);
  const bad = await req('/api/clients', { method: 'POST', headers: J, body: JSON.stringify({ id: 'Bad Id', name: '', emails: 'nope' }) });
  ok('an invalid client is refused with the reasons', bad.status === 400 && /id must be/.test(bad.body));
  const dup = await req('/api/clients', { method: 'POST', headers: J, body: JSON.stringify({ id: 'other', name: 'Other', emails: 'dana@acme.example', siteId: 'b'.repeat(24), stagingUrl: 'https://other.webflow.io', liveDomains: '' }) });
  ok('an email already used by another client is refused', dup.status === 400 && /also listed/.test(dup.body));
  const good = await req('/api/clients', { method: 'POST', headers: J, body: JSON.stringify({ id: 'bloom', name: 'Bloom', emails: 'a@bloom.example, b@bloom.example', siteId: 'c'.repeat(24), stagingUrl: 'https://bloom.webflow.io/', liveDomains: 'https://www.bloom.example/', requestsPerMonth: '6' }) });
  const saved = ct.loadClients().find((c) => c.id === 'bloom');
  ok('a valid client is saved, cleaned up and flagged for a watcher update', good.status === 200 && JSON.parse(good.body).emailsChanged && saved.liveDomains[0] === 'www.bloom.example' && saved.plan.requestsPerMonth === 6 && saved.stagingUrl === 'https://bloom.webflow.io');
  const noApprove = await req('/api/jobs/' + job.id + '/approve', { method: 'POST', headers: J, body: '{}' });
  ok('the dashboard has no way to approve a job', noApprove.status === 404);
  srv.server.close();

  console.log(`\n${passed} passed, ${failed} failed (${passed + failed} checks)`);
  fs.rmSync(HOME, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
