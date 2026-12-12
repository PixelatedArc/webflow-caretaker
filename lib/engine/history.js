// Lists past reports in the reports folder for the history view, comparisons and monitors.
const fs = require('fs');
const path = require('path');
const { applyReview, score, countBySeverity } = require('./report');

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return null;
  }
}

function summarise(dir) {
  const data = readJson(path.join(dir, 'findings.json'));
  if (!data || !Array.isArray(data.groups)) return null;
  const review = readJson(path.join(dir, 'review.json'));
  const comparison = readJson(path.join(dir, 'compare.json'));
  const job = readJson(path.join(dir, 'job.json')) || {};
  const applied = applyReview(data, review);
  let host = '';
  try {
    host = new URL(data.url).host.replace(/^www\./, '');
  } catch (e) { /* keep empty */ }
  return {
    dir, folder: path.basename(dir), url: data.url, host, scannedAt: data.scannedAt,
    score: score(applied.groups), counts: countBySeverity(applied.groups), total: applied.groups.length,
    pages: data.pages.length, reviewedBy: applied.by, blocked: data.blocked || '', isWebflow: !!data.isWebflow,
    webkit: !!data.webkit, hasPdf: fs.existsSync(path.join(dir, 'report.pdf')), hasHtml: fs.existsSync(path.join(dir, 'report.html')),
    compare: comparison ? { baseline: comparison.baseline.folder, fixed: comparison.fixed.length, added: comparison.added.length } : null,
    message: review && review.message ? review.message : '', quote: review && review.quote ? review.quote : null,
    seenNotMeasured: review && review.seenNotMeasured ? review.seenNotMeasured : [],
    brandId: job.brandId || '', monitorId: job.monitorId || ''
  };
}

function list(reportsDir) {
  let entries = [];
  try {
    entries = fs.readdirSync(reportsDir, { withFileTypes: true });
  } catch (e) {
    return [];
  }
  return entries
    .filter((e) => e.isDirectory())
    .map((e) => summarise(path.join(reportsDir, e.name)))
    .filter(Boolean)
    .sort((a, b) => String(b.scannedAt).localeCompare(String(a.scannedAt)));
}

module.exports = { list, summarise };
