// Builds the client-facing report (one self-contained HTML file; the PDF is printed from it).
const fs = require('fs');
const path = require('path');

const SEV_ORDER = { high: 0, medium: 1, low: 2 };
const SEV_LABEL = { high: 'High', medium: 'Medium', low: 'Low' };

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function dataUri(file) {
  try {
    return 'data:image/jpeg;base64,' + fs.readFileSync(file).toString('base64');
  } catch (e) {
    return '';
  }
}

// Applies a review (built-in, AI or manual review.json) to the raw findings.
function applyReview(data, review) {
  const r = review || {};
  const dismissList = (r.dismiss || []).map((d) => (typeof d === 'string' ? { id: d, reason: '' } : d));
  const dismiss = new Set(dismissList.map((d) => d.id));
  const groups = data.groups
    .filter((g) => !dismiss.has(g.id))
    .map((g) => Object.assign({}, g, {
      severity: (r.severity && r.severity[g.id]) || g.severity,
      reviewNote: (r.notes && r.notes[g.id]) || ''
    }))
    .sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity] || a.num - b.num);
  const dismissedGroups = data.groups.filter((g) => dismiss.has(g.id)).map((g) => ({
    id: g.id, title: g.title, reason: (dismissList.find((d) => d.id === g.id) || {}).reason || ''
  }));
  return { groups, dismissed: dismissedGroups.length, dismissedGroups, reviewed: !!r.reviewed, by: r.by || (r.reviewed ? 'manual' : ''), summary: r.summary || '' };
}

function countBySeverity(groups) {
  const c = { high: 0, medium: 0, low: 0 };
  for (const g of groups) c[g.severity]++;
  return c;
}

// Heuristic, documented in the report: 100 minus capped penalties per severity.
function score(groups) {
  const c = countBySeverity(groups);
  return Math.max(0, 100 - Math.min(60, c.high * 12) - Math.min(25, c.medium * 5) - Math.min(15, c.low * 1));
}

function grade(sc) {
  if (sc >= 90) return 'Excellent';
  if (sc >= 75) return 'Good';
  if (sc >= 55) return 'Needs work';
  return 'Poor';
}

function pathOf(url) {
  try {
    const u = new URL(url);
    return u.pathname + u.search || '/';
  } catch (e) {
    return url;
  }
}

function safeColor(c) {
  return /^#[0-9a-f]{6}$/i.test(c || '') ? c : '#635bff';
}

function mix(hex, other, t) {
  const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const a = p(hex);
  const b = p(other);
  return '#' + a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, '0')).join('');
}

function safeImage(uri) {
  return /^data:image\/(png|jpe?g|svg\+xml|webp|gif);base64,[a-z0-9+/=]+$/i.test(uri || '') ? uri : '';
}

function scoreRing(sc, color) {
  const r = 52;
  const c = 2 * Math.PI * r;
  const off = c * (1 - sc / 100);
  return '<svg class="ring" viewBox="0 0 128 128" aria-hidden="true"><circle cx="64" cy="64" r="' + r + '" fill="none" stroke="rgba(255,255,255,.22)" stroke-width="10"/>' +
    '<circle cx="64" cy="64" r="' + r + '" fill="none" stroke="' + color + '" stroke-width="10" stroke-linecap="round" stroke-dasharray="' + c.toFixed(1) + '" stroke-dashoffset="' + off.toFixed(1) + '" transform="rotate(-90 64 64)"/></svg>';
}

function renderReport(data, review, brand, dir, comparison) {
  brand = brand || {};
  const { groups, dismissed, dismissedGroups, reviewed, by, summary } = applyReview(data, review);
  const counts = countBySeverity(groups);
  const total = groups.length;
  const sc = score(groups);
  const host = new URL(data.url).host;
  const date = new Date(data.scannedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const widths = data.viewports.map((v) => v.width).sort((a, b) => b - a);
  const wkWidths = (data.webkitViewports || []).map((v) => v.width).sort((a, b) => b - a);
  const accent = safeColor(brand.accent);
  const accentDark = mix(accent, '#0a2540', 0.55);
  const accentSoft = mix(accent, '#ffffff', 0.9);
  const logo = safeImage(brand.logo);
  const visionReviewed = by === 'ai';

  const autoSummary = total === 0
    ? 'The scan checked ' + data.pages.length + ' page(s) at ' + widths.length + ' screen sizes and found no issues.'
    : 'The scan checked ' + data.pages.length + ' page(s) at ' + widths.length + ' screen sizes and found ' + total +
      ' issue(s): ' + counts.high + ' high, ' + counts.medium + ' medium and ' + counts.low + ' low priority.';

  const card = (g) => {
    const els = g.elements || [];
    const shown = els.slice(0, 8);
    const elHtml = shown.map((e) => {
      const bits = [];
      if (e.selector) bits.push('<code>' + esc(e.selector) + '</code>');
      if (e.text) bits.push('<span class="q">“' + esc(e.text) + '”</span>');
      if (e.url && !e.selector) bits.push('<code>' + esc(e.url) + '</code>');
      else if (e.url && /^img-/.test(g.check)) bits.push('<span class="muted">' + esc(e.url.split('/').pop().split('?')[0].slice(0, 60)) + '</span>');
      if (e.note) bits.push('<span class="note">' + esc(e.note) + '</span>');
      if (e.page && data.pages.length > 1) bits.push('<span class="muted">on ' + esc(pathOf(e.page)) + '</span>');
      return '<li>' + bits.join(' ') + '</li>';
    }).join('');
    const more = g.count > shown.length ? '<li class="muted">and ' + (g.count - shown.length) + ' more</li>' : '';
    const details = (g.details || []).slice(0, 6).map((d) => '<li>' + esc(d) + '</li>').join('');
    const ev = (g.evidence || []).map((e) => {
      const uri = dataUri(path.join(dir, e.file));
      return uri ? '<figure><img src="' + uri + '" alt="Screenshot of the issue"><figcaption>' + esc(e.caption) + '</figcaption></figure>' : '';
    }).join('');
    const sizes = (g.viewports || []).slice().sort((a, b) => b - a);
    const wk = (g.webkitViewports || []).slice().sort((a, b) => b - a);
    const allSizes = sizes.length === widths.length;
    const pages = (g.pages || []).map(pathOf);
    let where = '<b>Where:</b> ' + (pages.length ? esc(pages.slice(0, 5).join(', ')) + (pages.length > 5 ? ' and ' + (pages.length - 5) + ' more pages' : '') : 'site-wide');
    if (!g.sizeIndependent) {
      if (sizes.length) where += ' &nbsp;·&nbsp; <b>Screen sizes:</b> ' + (allSizes ? 'all tested sizes' : sizes.map((s) => s + 'px').join(', '));
      if (wk.length) where += ' &nbsp;·&nbsp; <b>Safari engine:</b> ' + wk.map((s) => s + 'px').join(', ');
    }
    return '<article class="card sev-' + g.severity + '">' +
      '<header><span class="badge ' + g.severity + '">' + SEV_LABEL[g.severity] + '</span>' +
      (g.safariOnly ? '<span class="badge safari">Safari only</span>' : '') +
      '<h3>' + esc(g.title) + '</h3><span class="fid">' + esc(g.id) + '</span></header>' +
      '<p class="where">' + where + '</p>' +
      '<p>' + esc(g.why) + '</p>' +
      (g.reviewNote ? '<p class="rnote"><b>Reviewer note:</b> ' + esc(g.reviewNote) + '</p>' : '') +
      (details ? '<ul class="els">' + details + '</ul>' : '') +
      (elHtml ? '<ul class="els">' + elHtml + more + '</ul>' : '') +
      (ev ? '<div class="evidence">' + ev + '</div>' : '') +
      '<p class="fix"><b>How to fix:</b> ' + esc(g.fix) + '</p>' +
      (g.verify && !visionReviewed ? '<p class="verify">This check can flag intentional design. Confirm it in the screenshot before acting on it.</p>' : '') +
      '</article>';
  };

  const section = (sev) => {
    const list = groups.filter((g) => g.severity === sev);
    if (!list.length) return '';
    return '<section><h2><span class="dot ' + sev + '"></span>' + SEV_LABEL[sev] + ' priority <span class="count">' + list.length + '</span></h2>' + list.map(card).join('') + '</section>';
  };

  const fold = (f, label) => {
    const uri = dataUri(path.join(dir, f.file));
    return uri ? '<figure><img src="' + uri + '" alt="First screen at ' + f.width + 'px"><figcaption>' + esc(label) + '</figcaption></figure>' : '';
  };
  const homeFolds = (data.folds || []).filter((f) => f.pageIndex === 0);
  const foldHtml = homeFolds.filter((f) => f.engine !== 'webkit').sort((a, b) => b.width - a.width).map((f) => fold(f, f.width + 'px')).join('') +
    homeFolds.filter((f) => f.engine === 'webkit').sort((a, b) => b.width - a.width).map((f) => fold(f, 'Safari ' + f.width + 'px')).join('');
  const menuHtml = (data.menuShots || []).map((m) => fold(m, 'Menu open · ' + (m.engine === 'webkit' ? 'Safari ' : '') + m.width + 'px')).join('');

  let progress = '';
  if (comparison) {
    const b = comparison.baseline;
    const c = comparison.current;
    const bDate = new Date(b.scannedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    const li = (x) => '<li><span class="badge ' + x.severity + '">' + SEV_LABEL[x.severity] + '</span> ' + esc(x.title) + '</li>';
    progress = '<h2>Progress since ' + esc(bDate) + '</h2><div class="progress">' +
      '<div class="delta"><div><b>' + b.score + '</b><span>Score before</span></div><div class="arrow">→</div><div><b class="up">' + c.score + '</b><span>Score now</span></div>' +
      '<div><b>' + b.total + '</b><span>Issues before</span></div><div class="arrow">→</div><div><b class="up">' + c.total + '</b><span>Issues now</span></div></div>' +
      '<div class="pcols">' +
      '<div><h4 class="ok">Fixed <span class="count">' + comparison.fixed.length + '</span></h4><ul class="plist">' + (comparison.fixed.map(li).join('') || '<li class="muted">None yet</li>') + '</ul></div>' +
      '<div><h4>Still open <span class="count">' + comparison.remaining.length + '</span></h4><ul class="plist">' + (comparison.remaining.map(li).join('') || '<li class="muted">None</li>') + '</ul></div>' +
      '<div><h4 class="bad">New <span class="count">' + comparison.added.length + '</span></h4><ul class="plist">' + (comparison.added.map(li).join('') || '<li class="muted">None</li>') + '</ul></div>' +
      '</div></div>';
  }

  const passed = (data.passed || []).map((p) => '<li>' + esc(p) + '</li>').join('');
  const pagesList = data.pages.map((p) => '<li><code>' + esc(pathOf(p.url)) + '</code>' + (p.title ? ' ' + esc(p.title) : '') +
    (p.error ? ' <span class="note">could not be loaded: ' + esc(p.error) + '</span>' : '') + '</li>').join('');
  const cookieNote = (data.overlays || []).length
    ? 'A cookie banner or pop-up was accepted or closed before testing, the way a visitor would, so it does not cover the screenshots.' : '';
  const method = by === 'ai'
    ? 'Automated scan in real browsers, then an AI review of every screenshot.'
    : by === 'built-in' ? 'Automated scan in real browsers, checked against built-in review rules that remove common false alarms.'
      : reviewed ? 'Automated scan in real browsers, followed by a manual review of the screenshots.' : 'Automated scan in real browsers.';
  const notCovered = 'hover effects, animations, forms being submitted, logged-in areas and Firefox' + (data.webkit ? '' : ', Safari') + '. These need a hands-on check.';
  const ringColor = sc >= 75 ? '#3ce0a1' : sc >= 55 ? '#ffcb57' : '#ff7a8a';

  const css = `
:root{--ink:#0a2540;--body:#425466;--muted:#6b7c93;--line:#e6ebf1;--bg:#f6f9fc;--card:#fff;--high:#df1b41;--medium:#c26e00;--low:#2f6fda;--ok:#0e8a5f;--accent:${accent};--accent-dark:${accentDark};--accent-soft:${accentSoft}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--body);font:15px/1.6 "Segoe UI Variable Text","Segoe UI",-apple-system,BlinkMacSystemFont,Inter,Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased}
.wrap{max-width:940px;margin:0 auto;padding:28px 22px 56px}
h1,h2,h3,h4{color:var(--ink);letter-spacing:-.01em}
.hero{position:relative;overflow:hidden;border-radius:18px;color:#fff;padding:30px 32px 28px;background:var(--accent-dark)}
.hero:before{content:"";position:absolute;inset:-40% -10% auto auto;width:80%;height:180%;background:radial-gradient(closest-side,${accent} 0%,transparent 70%);opacity:.9;transform:rotate(-12deg)}
.hero:after{content:"";position:absolute;inset:auto auto -60% -20%;width:70%;height:140%;background:radial-gradient(closest-side,#00d4ff 0%,transparent 70%);opacity:.35}
.hero>*{position:relative;z-index:1}
.hero .row{display:flex;gap:24px;align-items:center;justify-content:space-between;flex-wrap:wrap}
.hero .kicker{font-size:12px;letter-spacing:.14em;text-transform:uppercase;opacity:.8;margin:0 0 6px;font-weight:600}
.hero h1{margin:0 0 6px;font-size:30px;line-height:1.15;color:#fff;overflow-wrap:anywhere}
.hero p{margin:0;opacity:.88}
.brand{display:flex;align-items:center;gap:12px;margin-bottom:18px}
.brand img{height:34px;max-width:160px;object-fit:contain;border-radius:6px;background:rgba(255,255,255,.92);padding:4px 6px}
.brand span{font-weight:600;font-size:14px;opacity:.95}
.scorebox{position:relative;width:128px;height:128px;flex:0 0 auto}
.scorebox .ring{width:128px;height:128px}
.scorebox .num{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center}
.scorebox b{font-size:34px;line-height:1;font-variant-numeric:tabular-nums}
.scorebox small{font-size:11px;letter-spacing:.08em;text-transform:uppercase;opacity:.85;margin-top:4px}
.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:16px 0 0}
.stat{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px 16px;box-shadow:0 1px 2px rgba(10,37,64,.04)}
.stat b{display:block;font-size:26px;line-height:1.1;color:var(--ink);font-variant-numeric:tabular-nums}
.stat span{color:var(--muted);font-size:13px}
.stat.high b{color:var(--high)}.stat.medium b{color:var(--medium)}.stat.low b{color:var(--low)}
h2{font-size:19px;margin:36px 0 12px;display:flex;align-items:center;gap:8px}
h2 .count,h4 .count{display:inline-block;min-width:24px;text-align:center;font-size:12px;background:var(--line);color:var(--ink);border-radius:20px;padding:1px 8px}
.dot{width:10px;height:10px;border-radius:50%;display:inline-block}.dot.high{background:var(--high)}.dot.medium{background:var(--medium)}.dot.low{background:var(--low)}
.summary{background:var(--card);border:1px solid var(--line);border-left:4px solid var(--accent);border-radius:14px;padding:16px 20px;margin-top:16px;color:var(--ink)}
.summary p{margin:0 0 8px}.summary p:last-child{margin:0}
.warn{background:#fff4e5;border:1px solid #ffd59a;color:#7a4b00;border-radius:12px;padding:12px 16px;margin-top:14px}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px 20px;margin:0 0 14px;break-inside:avoid;box-shadow:0 1px 2px rgba(10,37,64,.04);border-top:3px solid var(--line)}
.card.sev-high{border-top-color:var(--high)}.card.sev-medium{border-top-color:var(--medium)}.card.sev-low{border-top-color:var(--low)}
.card header{display:flex;align-items:center;gap:8px;margin-bottom:6px;flex-wrap:wrap}
.card h3{margin:0;font-size:16.5px;flex:1;min-width:200px}
.fid{color:var(--muted);font-size:12px;font-variant-numeric:tabular-nums}
.badge{font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#fff;border-radius:6px;padding:3px 8px;white-space:nowrap}
.badge.high{background:var(--high)}.badge.medium{background:var(--medium)}.badge.low{background:var(--low)}.badge.safari{background:#0a2540}
.card p{margin:6px 0}
.where{color:var(--muted);font-size:13.5px}
.els{margin:8px 0;padding-left:18px;font-size:13.5px}
.els li{margin:3px 0;overflow-wrap:anywhere}
code{background:#eef2f7;color:var(--ink);border-radius:5px;padding:1px 6px;font:12.5px/1.4 "Cascadia Code",Consolas,"SF Mono",Menlo,monospace}
.q{color:var(--ink)}.muted{color:var(--muted)}.note{color:var(--medium)}
.fix{background:#effaf5;border-radius:10px;padding:10px 13px;font-size:14px;color:#0b3d2c}
.rnote{background:var(--accent-soft);border-radius:10px;padding:10px 13px;font-size:14px;color:var(--ink)}
.verify{color:var(--muted);font-size:13px;font-style:italic}
.evidence{display:flex;flex-wrap:wrap;gap:12px;margin:10px 0}
.evidence figure{margin:0;max-width:100%}
.evidence img{display:block;max-width:100%;max-height:420px;border:1px solid var(--line);border-radius:10px}
figcaption{color:var(--muted);font-size:12px;margin-top:4px}
.folds{display:flex;gap:12px;overflow-x:auto;align-items:flex-start;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px}
.folds figure{margin:0;flex:0 0 auto}
.folds img{display:block;height:190px;width:auto;border:1px solid var(--line);border-radius:8px}
.cols{columns:2;column-gap:28px;padding-left:18px;font-size:13.5px;margin:0}
.box{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px 20px;font-size:14px}
.box ul{margin:6px 0;padding-left:18px}
.progress{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:18px 20px}
.delta{display:flex;align-items:center;gap:14px;flex-wrap:wrap;margin-bottom:12px}
.delta div{min-width:70px}.delta b{display:block;font-size:28px;color:var(--ink);font-variant-numeric:tabular-nums}.delta b.up{color:var(--ok)}
.delta span{font-size:12px;color:var(--muted)}.delta .arrow{font-size:22px;color:var(--muted);min-width:auto}
.pcols{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}
.pcols h4{margin:0 0 6px;font-size:14px}.pcols h4.ok{color:var(--ok)}.pcols h4.bad{color:var(--high)}
.plist{list-style:none;margin:0;padding:0;font-size:13px}.plist li{margin:5px 0}
.cta{position:relative;overflow:hidden;background:var(--accent-dark);color:#fff;border-radius:18px;padding:26px 30px;margin-top:36px;break-inside:avoid}
.cta:before{content:"";position:absolute;inset:-50% -20% auto auto;width:70%;height:200%;background:radial-gradient(closest-side,${accent},transparent 70%);opacity:.8}
.cta>*{position:relative}
.cta h2{margin:0 0 6px;color:#fff}
.cta p{margin:0 0 14px;opacity:.92}
.cta a{display:inline-block;background:#fff;color:var(--accent-dark);font-weight:700;text-decoration:none;border-radius:999px;padding:10px 18px}
.foot{color:var(--muted);font-size:12.5px;margin-top:22px}
@media (max-width:640px){.cols{columns:1}.stats{grid-template-columns:repeat(2,1fr)}.pcols{grid-template-columns:1fr}.hero{padding:22px 20px}.hero h1{font-size:24px}}
@media print{body{background:#fff}.wrap{padding:0;max-width:none}.folds{flex-wrap:wrap;overflow:visible}.folds img{height:130px}
.hero,.cta,.badge,.stat,.card,.dot,.fix,.rnote{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
`;

  const brandLine = brand.name ? 'Prepared by ' + esc(brand.name) + (brand.tagline ? ', ' + esc(brand.tagline) : '') : '';

  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>Website QA Report: ' + esc(host) + '</title><style>' + css + '</style></head><body><div class="wrap">' +
    '<div class="hero">' +
    (logo || brand.name ? '<div class="brand">' + (logo ? '<img src="' + logo + '" alt="">' : '') + (brand.name ? '<span>' + esc(brand.name) + '</span>' : '') + '</div>' : '') +
    '<div class="row"><div><p class="kicker">Website QA report</p><h1>' + esc(host) + '</h1>' +
    '<p>' + esc(date) + (brandLine ? ' &nbsp;·&nbsp; ' + brandLine : '') + '</p></div>' +
    '<div class="scorebox">' + scoreRing(sc, ringColor) + '<div class="num"><b>' + sc + '</b><small>' + grade(sc) + '</small></div></div></div></div>' +
    '<div class="stats">' +
    '<div class="stat high"><b>' + counts.high + '</b><span>High priority</span></div>' +
    '<div class="stat medium"><b>' + counts.medium + '</b><span>Medium priority</span></div>' +
    '<div class="stat low"><b>' + counts.low + '</b><span>Low priority</span></div>' +
    '<div class="stat"><b>' + data.pages.length + ' × ' + (widths.length + wkWidths.length) + '</b><span>Pages × screen sizes</span></div>' +
    '</div>' +
    (data.blocked ? '<div class="warn"><b>Scan may not be valid:</b> ' + esc(data.blocked) + '</div>' : '') +
    '<div class="summary">' + (summary ? summary.split(/\n\s*\n/).filter((p) => !/^Warning:/.test(p)).map((p) => '<p>' + esc(p) + '</p>').join('') : '<p>' + esc(autoSummary) + '</p>') + '</div>' +
    progress +
    (foldHtml ? '<h2>First screen at each size</h2><div class="folds">' + foldHtml + '</div>' : '') +
    (menuHtml ? '<h2>Mobile menu</h2><div class="folds">' + menuHtml + '</div>' : '') +
    section('high') + section('medium') + section('low') +
    (passed ? '<h2>Checks passed</h2><div class="box"><ul class="cols">' + passed + '</ul></div>' : '') +
    '<h2>What was tested</h2><div class="box"><p><b>Pages:</b></p><ul>' + pagesList + '</ul>' +
    '<p><b>Screen widths:</b> ' + widths.map((w) => w + 'px').join(', ') + ' in ' + esc(data.browser || 'Chrome') +
    (wkWidths.length ? '; ' + wkWidths.map((w) => w + 'px').join(', ') + ' in Safari\'s engine (' + esc(data.webkit) + ')' : '') + '</p>' +
    (data.linkCheck ? '<p><b>Links checked:</b> ' + data.linkCheck.checked + (data.linkCheck.unverified ? ' (' + data.linkCheck.unverified + ' could not be verified and are not counted as broken)' : '') + '</p>' : '') +
    (data.a11y ? '<p><b>Accessibility:</b> automated WCAG 2.1 AA rules (axe-core) on the desktop layout of each page.</p>' : '') +
    (data.passwordProtected ? '<p><b>Access:</b> the site is password protected and was unlocked with the password provided.</p>' : '') +
    '<p><b>Method:</b> ' + method + (dismissed ? ' ' + dismissed + ' automated flag(s) were removed in review as intended design or harmless' + (dismissedGroups.length ? ' (' + dismissedGroups.map((d) => esc(d.title.toLowerCase())).join('; ') + ')' : '') + '.' : '') + (cookieNote ? ' ' + cookieNote : '') + '</p>' +
    '<p><b>Not covered:</b> ' + notCovered + '</p>' +
    '<p><b>QA score:</b> starts at 100 and loses 12 points per high issue (up to 60), 5 per medium (up to 25) and 1 per low (up to 15). It is a quick guide, not an industry standard.</p></div>' +
    (brand.ctaUrl || brand.ctaText ? '<div class="cta"><h2>' + esc(brand.ctaHeading || 'Want these fixed?') + '</h2><p>' + esc(brand.ctaText || '') + '</p>' +
      (brand.ctaUrl && /^https?:\/\//i.test(brand.ctaUrl) ? '<a href="' + esc(brand.ctaUrl) + '">' + esc(brand.ctaLinkLabel || brand.ctaUrl) + '</a>' : '') + '</div>' : '') +
    '<p class="foot">Scanned ' + esc(new Date(data.scannedAt).toISOString().replace('T', ' ').slice(0, 16)) + ' UTC · ' + esc(data.url) + '</p>' +
    '</div></body></html>';
}

module.exports = { renderReport, applyReview, score, countBySeverity, grade };
