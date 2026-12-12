// Before/after comparison between two scans of the same site: which issues were fixed, which
// remain, and which are new. Used for "proof of work" reports after a fix.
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

function load(dir) {
  const data = readJson(path.join(dir, 'findings.json'));
  if (!data) throw new Error('No findings.json in ' + dir);
  const review = readJson(path.join(dir, 'review.json'));
  return { dir, data, review, applied: applyReview(data, review) };
}

// A stable key for one finding across scans. Older reports have no `key`, so fall back to
// the check plus its first element.
function keyOf(g) {
  if (g.key) return g.key;
  const e = (g.elements || [])[0] || {};
  return g.check + '|' + (e.selector || e.url || e.text || '');
}

function brief(g) {
  return { id: g.id, title: g.title, severity: g.severity, check: g.check, where: (g.pages || []).length };
}

function compare(baselineDir, currentDir) {
  const before = load(baselineDir);
  const after = load(currentDir);
  const beforeKeys = new Map(before.applied.groups.map((g) => [keyOf(g), g]));
  const afterKeys = new Map(after.applied.groups.map((g) => [keyOf(g), g]));
  const fixed = [];
  const remaining = [];
  const added = [];
  for (const [k, g] of beforeKeys) {
    if (afterKeys.has(k)) remaining.push(brief(afterKeys.get(k)));
    else fixed.push(brief(g));
  }
  for (const [k, g] of afterKeys) if (!beforeKeys.has(k)) added.push(brief(g));
  const side = (x) => ({
    dir: x.dir, folder: path.basename(x.dir), scannedAt: x.data.scannedAt, url: x.data.url,
    score: score(x.applied.groups), counts: countBySeverity(x.applied.groups), total: x.applied.groups.length
  });
  return { baseline: side(before), current: side(after), fixed, remaining, added };
}

function saveCompare(currentDir, result) {
  fs.writeFileSync(path.join(currentDir, 'compare.json'), JSON.stringify(result, null, 2));
}

module.exports = { compare, saveCompare, keyOf };
