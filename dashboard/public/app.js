'use strict';
(() => {
  const KEY = new URLSearchParams(location.search).get('k') || '';
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const file = (rel) => rel ? `files/${rel.split('/').map(encodeURIComponent).join('/')}?k=${encodeURIComponent(KEY)}` : '';
  const ago = (iso) => {
    if (!iso) return '';
    const s = (Date.now() - Date.parse(iso)) / 1000;
    if (s < 90) return 'just now'; if (s < 3600) return Math.round(s / 60) + ' min ago';
    if (s < 86400) return Math.round(s / 3600) + ' h ago'; if (s < 86400 * 30) return Math.round(s / 86400) + ' days ago';
    return new Date(iso).toLocaleDateString();
  };
  const date = (iso) => iso ? new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '';
  const scoreColor = (v) => v >= 85 ? 'var(--ok)' : v >= 65 ? 'var(--warn)' : 'var(--bad)';
  const ring = (v) => v == null ? '<div class="score" style="--v:0">–</div>' : `<div class="score" style="--v:${v};--c:${scoreColor(v)}">${v}</div>`;
  const ON_LABEL = { you: 'Waiting on you', client: 'Waiting on client', agent: 'Agent next', done: 'Done' };

  async function api(path, body) {
    const res = await fetch(path, body === undefined ? { headers: { 'x-caretaker-key': KEY } }
      : { method: 'POST', headers: { 'x-caretaker-key': KEY, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || res.statusText);
    return data;
  }

  let S = null; let view = 'overview'; let jobFilter = 'open'; let timer = null;

  function banner(html, kind = 'info') { $('#banner').innerHTML = html ? `<div class="note ${kind}">${html}</div>` : ''; }

  async function load() {
    try { S = await api('api/state'); } catch (e) { banner('Could not load: ' + esc(e.message), 'err'); return; }
    $('#ver').textContent = 'v' + S.version;
    $('#owner').textContent = S.owner.name ? `${S.owner.name}${S.owner.gmail ? ' · ' + S.owner.gmail : ''}` : '';
    if (!S.owner.gmail && view !== 'settings') banner('Add your name and the Gmail address your Gmail connector uses in <a data-go="settings">Settings</a>.', 'warn');
    render();
    clearTimeout(timer);
    const running = S.clients.some((c) => c.run && c.run.status === 'running');
    timer = setTimeout(load, running ? 3000 : 20000);
  }

  function render() {
    const v = { overview, jobs, clients, reports, settings }[view];
    $('#title').textContent = { overview: 'Overview', jobs: 'Requests', clients: 'Clients', reports: 'Reports', settings: 'Settings' }[view];
    $('#view').innerHTML = v();
    document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('on', a.dataset.view === view));
  }

  // ---------- views ----------
  function overview() {
    const k = S.kpis;
    const mine = S.jobs.filter((j) => j.on === 'you');
    const health = S.clients.filter((c) => c.active !== false);
    return `
    <div class="grid k4">
      <div class="card kpi you"><b>${k.you}</b><span>Waiting on you</span></div>
      <div class="card kpi"><b>${k.client}</b><span>Waiting on clients</span></div>
      <div class="card kpi"><b>${k.liveThisMonth}</b><span>Changes live this month</span></div>
      <div class="card kpi"><b>${k.clients}</b><span>Active clients</span></div>
    </div>
    <div class="grid c2 mt">
      <div class="card"><h3>Needs you <small>run /caretaker in Claude Code to act</small></h3>
        ${mine.length ? `<ul class="list">${mine.map(jobLi).join('')}</ul>` : '<div class="empty">Nothing is waiting on you.</div>'}
        ${S.jobs.filter((j) => j.on === 'client').length ? `<h3 class="mt">Waiting on clients</h3><ul class="list">${S.jobs.filter((j) => j.on === 'client').map(jobLi).join('')}</ul>` : ''}
      </div>
      <div class="card"><h3>Site health</h3>
        ${health.length ? `<ul class="list">${health.map((c) => `<li><div class="row" style="min-width:0;flex-wrap:nowrap">${ring(c.lastCheck && c.lastCheck.score)}
          <div style="min-width:0"><div class="t">${esc(c.name)}</div><div class="s">${c.lastCheck ? 'Checked ' + ago(c.lastCheck.at) : 'Not checked yet'}</div></div></div>
          ${runButton(c, true)}</li>`).join('')}</ul>` : '<div class="empty">No clients yet. <a data-go="clients">Add one</a>.</div>'}
        <p class="meta mt">Weekly reports: ${S.weekly.scheduled ? 'on' + (S.weekly.next ? ', next ' + esc(S.weekly.next) : '') : 'off'} · <a data-go="settings">change</a></p>
      </div>
    </div>`;
  }

  function jobLi(j) {
    return `<li class="click" data-job="${esc(j.id)}" style="cursor:pointer"><div style="min-width:0"><div class="t">${esc(j.subject || j.request)}</div>
      <div class="s">${esc(j.clientName)} · ${esc(j.id)} · ${ago(j.updatedAt || j.receivedAt)}</div></div><span class="pill ${j.on}">${esc(j.state.replace(/_/g, ' '))}</span></li>`;
  }

  function jobs() {
    const f = { open: (j) => j.open, you: (j) => j.on === 'you', client: (j) => j.on === 'client', all: () => true }[jobFilter];
    const rows = S.jobs.filter(f);
    const chip = (id, label) => `<span class="chip ${jobFilter === id ? 'on' : ''}" data-filter="${id}">${label}</span>`;
    return `<div class="chips">${chip('open', 'Open')}${chip('you', 'Waiting on you')}${chip('client', 'Waiting on client')}${chip('all', 'All')}</div>
    <div class="card" style="padding:4px 8px">${rows.length ? `<table><thead><tr><th>Request</th><th>Client</th><th>Status</th><th>Received</th></tr></thead><tbody>
    ${rows.map((j) => `<tr class="click" data-job="${esc(j.id)}"><td><b>${esc(j.subject || '')}</b><div class="meta">${esc((j.request || '').slice(0, 110))}</div></td>
      <td>${esc(j.clientName)}</td><td><span class="pill ${j.on}">${esc(j.state.replace(/_/g, ' '))}</span><div class="meta">${esc(ON_LABEL[j.on])}</div></td>
      <td class="meta">${date(j.receivedAt)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No requests here.</div>'}</div>`;
  }

  function runButton(c, small) {
    if (c.run && c.run.status === 'running') return `<button class="ghost ${small ? 'sm' : ''}" disabled>Checking…</button>`;
    return `<button class="ghost ${small ? 'sm' : ''}" data-run="${esc(c.id)}" data-kind="check">Run check</button>`;
  }

  function clients() {
    return `<div class="row sp" style="margin-bottom:14px"><span class="muted">${S.clients.length} client(s). Mail from addresses not listed here is never acted on.</span>
      <button data-edit-client="">+ Add client</button></div>
    ${S.clients.length ? `<div class="grid clients">${S.clients.map(clientCard).join('')}</div>` : '<div class="card empty">No clients yet.</div>'}`;
  }

  function clientCard(c) {
    const u = c.usage; const pct = u.cap ? Math.min(100, Math.round(u.used / u.cap * 100)) : 0;
    const lc = c.lastCheck; const run = c.run;
    return `<div class="card">
      <div class="cl-head">${ring(lc && lc.score)}<div style="min-width:0"><b>${esc(c.name)} ${c.active === false ? '<span class="pill">paused</span>' : ''}${c.isTestClient ? ' <span class="pill">test</span>' : ''}</b>
        <a href="${esc(c.siteUrl)}" target="_blank" rel="noopener">${esc(c.siteUrl.replace(/^https:\/\//, ''))}</a></div></div>
      <div class="meta">${esc((c.emails || []).join(', '))}</div>
      <div class="mt"><div class="row sp meta"><span>Requests this month</span><span>${u.used}${u.cap ? ' of ' + u.cap : ''}</span></div>
        <div class="bar ${u.cap && u.used > u.cap ? 'over' : ''}"><i style="width:${u.cap ? pct : 0}%"></i></div></div>
      <div class="meta mt">${lc ? `Last ${esc(lc.kind)}: ${ago(lc.at)} · ${lc.counts ? `${lc.counts.high || 0} high, ${lc.counts.medium || 0} medium, ${lc.counts.low || 0} low` : ''}` : 'No site check yet.'}</div>
      <div class="row mt">${runButton(c, true)}
        ${run && run.status === 'running' ? '' : `<button class="ghost sm" data-run="${esc(c.id)}" data-kind="weekly">Weekly report now</button>`}
        ${lc && lc.pdf ? `<a class="btn ghost sm" href="${file(lc.pdf)}" target="_blank">Report PDF</a>` : ''}
        ${lc && lc.weekly ? `<a class="btn ghost sm" href="${file(lc.weekly)}" target="_blank">Weekly PDF</a>` : ''}
        <button class="ghost sm" data-edit-client="${esc(c.id)}">Edit</button></div>
      ${run ? `<div class="log">${run.status === 'running' ? 'Running ' + esc(run.kind) + ' …\n' : run.status === 'failed' ? 'Failed: ' + esc((run.result && run.result.error) || '') + '\n' : 'Finished.\n'}${esc(run.log.join('\n'))}</div>` : ''}
    </div>`;
  }

  function reports() {
    const opts = S.clients.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
    const month = new Date().toISOString().slice(0, 7);
    return `<div class="card"><h3>Site checks and weekly reports</h3>
      ${S.reports.length ? `<table><thead><tr><th>When</th><th>Client</th><th>Type</th><th>Score</th><th>Issues</th><th>Since last</th><th></th></tr></thead><tbody>
      ${S.reports.map((r) => `<tr><td class="meta">${date(r.at)}</td><td>${esc(r.clientName)}</td><td><span class="pill">${esc(r.kind)}</span></td>
        <td><b style="color:${scoreColor(r.score)}">${esc(r.score)}</b></td>
        <td class="meta">${r.counts ? `${r.counts.high || 0} / ${r.counts.medium || 0} / ${r.counts.low || 0}` : ''}</td>
        <td class="meta">${r.compare ? `${r.compare.fixed} fixed, ${r.compare.added} new` : 'baseline'}</td>
        <td class="row" style="justify-content:flex-end">${r.weekly ? `<a class="btn ghost sm" target="_blank" href="${file(r.weekly)}">Weekly</a>` : ''}
          ${r.pdf ? `<a class="btn ghost sm" target="_blank" href="${file(r.pdf)}">PDF</a>` : ''}${r.html ? `<a class="btn ghost sm" target="_blank" href="${file(r.html)}">HTML</a>` : ''}</td></tr>`).join('')}
      </tbody></table>` : '<div class="empty">No reports yet. Use “Run check” on a client.</div>'}</div>
      <div class="card mt"><h3>Monthly care report <small>what was done and how fast, to send with the invoice</small></h3>
        <div class="row"><select id="mr-client" style="max-width:260px">${opts}</select><input id="mr-month" type="month" value="${month}" style="max-width:180px">
        <button class="ghost" id="mr-go">Show</button><button class="ghost" id="mr-copy" hidden>Copy</button></div><div id="mr-out"></div></div>`;
  }

  function settings() {
    const b = S.brand || {};
    return `<div class="grid c2"><div class="card"><h3>You</h3>
      <div class="f2"><div><label>Your name (signs client emails)</label><input id="s-name" value="${esc(S.owner.name)}"></div>
      <div><label>Gmail the connector uses</label><input id="s-gmail" value="${esc(S.owner.gmail)}" placeholder="you@gmail.com"><div class="hint">Clients email this address.</div></div></div>
      <h3 class="mt">Report branding</h3>
      <div class="f2"><div><label>Business name</label><input id="s-bname" value="${esc(b.name || '')}"></div>
      <div><label>Tagline</label><input id="s-btag" value="${esc(b.tagline || '')}"></div>
      <div><label>Accent colour</label><input id="s-bacc" type="color" value="${esc(b.accent || '#4f46e5')}" style="height:38px;padding:3px"></div></div>
      <div class="row mt"><button id="s-save">Save</button><span id="s-msg" class="meta"></span></div></div>
      <div class="card"><h3>Weekly reports</h3>
        <p class="meta" style="margin-top:0">Runs a site check on every active client on this computer and writes a one-page weekly PDF. The computer must be on at that time. Sending them to clients happens in Claude, with your approval.</p>
        <p>Status: <b>${S.weekly.scheduled ? 'On' : 'Off'}</b>${S.weekly.next ? ` · next run ${esc(S.weekly.next)}` : ''}</p>
        <div class="f2"><div><label>Day</label><select id="w-day">${['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'].map((d) => `<option>${d}</option>`).join('')}</select></div>
        <div><label>Time</label><input id="w-time" type="time" value="09:00"></div></div>
        <div class="row mt"><button id="w-on">${S.weekly.scheduled ? 'Update schedule' : 'Turn on'}</button>${S.weekly.scheduled ? '<button class="ghost" id="w-off">Turn off</button>' : ''}<span id="w-msg" class="meta"></span></div>
        <h3 class="mt">Data folder</h3><p class="meta" style="word-break:break-all;margin:0"><code>${esc(S.home)}</code><br>Clients, request history, screenshots and reports. Updates to the app never touch it.</p>
      </div></div>`;
  }

  // ---------- job drawer ----------
  async function openJob(id) {
    $('#drawer').hidden = false; $('#drawer-body').innerHTML = '<p class="muted">Loading…</p>';
    let j; try { j = await api('api/jobs/' + id); } catch (e) { $('#drawer-body').innerHTML = `<div class="note err">${esc(e.message)}</div>`; return; }
    const client = S.clients.find((c) => c.id === j.clientId) || { name: j.clientId };
    const str = (v) => typeof v === 'string' ? v : JSON.stringify(v, null, 2);
    const changes = j.plan ? j.plan.changes.map((c) => `<div class="mt"><b>${esc(c.where)}</b> <span class="pill">${esc(c.kind)}</span>
      ${c.kind === 'cms-create' ? `<div class="diff"><div class="a" style="grid-column:1/3"><small>ADD</small>${esc(str(c.after))}</div></div>`
        : `<div class="diff"><div class="b"><small>BEFORE</small>${esc(str(c.before))}</div><div class="a"><small>AFTER</small>${esc(str(c.after))}</div></div>`}</div>`).join('') : '<p class="muted">Not planned yet.</p>';
    const rounds = Object.keys(j.shots || {}).sort((a, b) => b - a);
    const shotHtml = rounds.length ? rounds.map((r) => {
      const s = j.shots[r]; const vp = ['desktop', 'mobile'];
      return `<div class="mt"><div class="row sp"><b>Screenshots${rounds.length > 1 ? ' · round ' + esc(r) : ''}</b>
        <span class="seg" data-seg="${esc(r)}">${vp.map((v, i) => `<button class="${i ? '' : 'on'}" data-vp="${v}">${v}</button>`).join('')}</span></div>
        ${vp.map((v, i) => `<div class="shots mt" data-shots="${esc(r)}-${v}" ${i ? 'hidden' : ''}>
          ${['before', 'after'].map((ph) => { const f = s[ph] && s[ph].files.find((x) => x.viewport === v); return `<figure><figcaption>${ph === 'before' ? 'Before' : 'After (staging)'}${f && !f.found ? ' · text not found, top of page' : ''}</figcaption>
          ${f ? `<a href="${file(f.file)}" target="_blank"><img loading="lazy" src="${file(f.file)}" alt="${ph} ${v}"></a>` : '<div class="empty">Not taken yet</div>'}</figure>`; }).join('')}</div>`).join('')}</div>`;
    }).join('') : '';
    $('#drawer-body').innerHTML = `
      <div class="meta">${esc(client.name)} · ${esc(j.id)} · round ${esc(j.round)}</div>
      <h2 style="margin:4px 0 6px">${esc(j.source.subject)}</h2>
      <span class="pill">${esc(j.state.replace(/_/g, ' '))}</span> <span class="meta">${esc(j.waiting)}</span>
      <div class="quote">${esc(j.request)}</div>
      <div class="card"><h3>Planned changes</h3>${changes}
        ${j.plan && j.plan.otherPendingChanges && j.plan.otherPendingChanges.length ? `<div class="note warn mt">Other unpublished changes on the site that a publish also sends:<br>${j.plan.otherPendingChanges.map(esc).join('<br>')}</div>` : ''}
        ${shotHtml}</div>
      <div class="grid c2 mt"><div class="card"><h3>History</h3><ul class="timeline">${(j.history || []).map((h) => `<li><b>${esc(h.to.replace(/_/g, ' '))}</b> <span class="meta">${date(h.at)}</span>
        ${h.evidence && h.evidence.reason ? `<div class="meta">${esc(h.evidence.reason)}</div>` : ''}</li>`).join('')}</ul></div>
      <div class="card"><h3>Your approvals</h3>${(j.approvals || []).length ? `<ul class="list">${j.approvals.map((a) => `<li><div><div class="t">${a.step === 'stage' ? 'Staging + preview' : 'Go live'} · round ${esc(a.round)}</div>
        <div class="s">“${esc(a.ownerWords)}” · ${date(a.at)}</div></div></li>`).join('')}</ul>` : '<div class="empty">None yet.</div>'}</div></div>`;
  }

  // ---------- client modal ----------
  function editClient(id) {
    const c = S.clients.find((x) => x.id === id) || { emails: [], liveDomains: [], plan: { requestsPerMonth: 8 }, active: true, weeklyReport: true };
    const isNew = !id;
    $('#modal').hidden = false;
    $('#modal-body').innerHTML = `<h2 style="margin-top:0">${isNew ? 'Add client' : 'Edit ' + esc(c.name)}</h2>
      ${isNew ? '<div class="note info">The Webflow connector must be able to see this site. In claude.ai: Settings, Connectors, Webflow, reconnect and tick the site. You can also add clients by typing <code>/caretaker add-client</code> in Claude Code, which looks up the site for you.</div>' : ''}
      <div class="f2"><div><label>Client name</label><input id="c-name" value="${esc(c.name || '')}"></div>
      <div><label>ID</label><input id="c-id" value="${esc(c.id || '')}" ${isNew ? '' : 'disabled'} placeholder="acme-dental"><div class="hint">Lowercase letters, numbers, dashes.</div></div>
      <div><label>Contact first name</label><input id="c-first" value="${esc(c.contactFirstName || '')}"></div>
      <div><label>Requests per month in their plan</label><input id="c-cap" type="number" min="0" value="${esc((c.plan && c.plan.requestsPerMonth) || '')}"></div></div>
      <label>Email addresses they write from</label><input id="c-emails" value="${esc((c.emails || []).join(', '))}" placeholder="dana@acme.com, office@acme.com">
      <label>Webflow site ID</label><input id="c-site" value="${esc(c.siteId || '')}" placeholder="24 characters"><div class="hint">Webflow: Site settings, General, Site ID. Or let /caretaker add-client find it.</div>
      <div class="f2"><div><label>Staging address</label><input id="c-staging" value="${esc(c.stagingUrl || '')}" placeholder="https://name.webflow.io"></div>
      <div><label>Live domains</label><input id="c-live" value="${esc((c.liveDomains || []).join(', '))}" placeholder="www.acme.com (empty if none)"></div></div>
      <div class="row mt"><label style="margin:0;display:flex;gap:6px;align-items:center;font-weight:500"><input type="checkbox" id="c-weekly" style="width:auto" ${c.weeklyReport !== false ? 'checked' : ''}> Weekly report</label>
      <label style="margin:0 0 0 14px;display:flex;gap:6px;align-items:center;font-weight:500"><input type="checkbox" id="c-active" style="width:auto" ${c.active !== false ? 'checked' : ''}> Active</label></div>
      <div id="c-err"></div><div class="row mt"><button id="c-save">${isNew ? 'Add client' : 'Save'}</button><button class="ghost" data-close>Cancel</button></div>`;
    $('#c-save').onclick = async () => {
      const body = { id: isNew ? $('#c-id').value.trim() : c.id, name: $('#c-name').value.trim(), contactFirstName: $('#c-first').value.trim(),
        emails: $('#c-emails').value, siteId: $('#c-site').value.trim(), stagingUrl: $('#c-staging').value.trim(), liveDomains: $('#c-live').value,
        requestsPerMonth: $('#c-cap').value, weeklyReport: $('#c-weekly').checked, active: $('#c-active').checked };
      try {
        const r = await api('api/clients', body);
        $('#modal').hidden = true;
        if (r.emailsChanged) banner('Client saved. Their email addresses changed, so update the inbox watcher: type <code>/caretaker watcher</code> in Claude Code.', 'warn');
        await load();
      } catch (e) { $('#c-err').innerHTML = `<div class="note err mt" style="white-space:pre-wrap">${esc(e.message)}</div>`; }
    };
  }

  // ---------- events ----------
  document.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-view],[data-go],[data-job],[data-filter],[data-run],[data-edit-client],[data-close],[data-vp],#refresh,#s-save,#w-on,#w-off,#mr-go,#mr-copy');
    if (!t) return;
    if (t.dataset.view || t.dataset.go) { view = t.dataset.view || t.dataset.go; banner(''); render(); return; }
    if (t.dataset.job) return openJob(t.dataset.job);
    if (t.dataset.filter) { jobFilter = t.dataset.filter; render(); return; }
    if (t.dataset.close !== undefined) { $('#drawer').hidden = true; $('#modal').hidden = true; return; }
    if (t.dataset.editClient !== undefined) return editClient(t.dataset.editClient);
    if (t.dataset.vp) {
      const seg = t.closest('[data-seg]'); const r = seg.dataset.seg;
      seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === t));
      ['desktop', 'mobile'].forEach((v) => { const el = document.querySelector(`[data-shots="${r}-${v}"]`); if (el) el.hidden = v !== t.dataset.vp; });
      return;
    }
    if (t.dataset.run) {
      t.disabled = true;
      try { await api('api/checks', { clientId: t.dataset.run, kind: t.dataset.kind }); } catch (err) { banner(esc(err.message), 'err'); }
      return load();
    }
    if (t.id === 'refresh') return load();
    if (t.id === 's-save') {
      try {
        await api('api/settings', { ownerName: $('#s-name').value, ownerGmail: $('#s-gmail').value,
          brand: { name: $('#s-bname').value, tagline: $('#s-btag').value, accent: $('#s-bacc').value } });
        $('#s-msg').textContent = 'Saved.'; banner(''); load();
      } catch (err) { $('#s-msg').textContent = err.message; }
      return;
    }
    if (t.id === 'w-on' || t.id === 'w-off') {
      try {
        await api('api/schedule', t.id === 'w-off' ? { off: true } : { day: $('#w-day').value, time: $('#w-time').value });
        load();
      } catch (err) { $('#w-msg').textContent = err.message; }
      return;
    }
    if (t.id === 'mr-go') {
      try {
        const r = await api(`api/monthly?client=${encodeURIComponent($('#mr-client').value)}&month=${encodeURIComponent($('#mr-month').value)}`);
        $('#mr-out').innerHTML = `<pre class="report mt">${esc(r.text)}</pre>`; $('#mr-copy').hidden = false; $('#mr-copy').dataset.text = r.text;
      } catch (err) { $('#mr-out').innerHTML = `<div class="note err mt">${esc(err.message)}</div>`; }
      return;
    }
    if (t.id === 'mr-copy') { navigator.clipboard.writeText(t.dataset.text || ''); t.textContent = 'Copied'; }
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { $('#drawer').hidden = true; $('#modal').hidden = true; } });

  load();
})();
