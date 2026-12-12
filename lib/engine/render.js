// Writes report.html and report.pdf for a report folder, using its findings.json, review.json
// and (when present) compare.json.
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { renderReport, applyReview, score, countBySeverity } = require('./report');
const { launchChromium } = require('./browser');

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return null;
  }
}

async function render(dir, opts) {
  opts = opts || {};
  dir = path.resolve(dir);
  const data = readJson(path.join(dir, 'findings.json'));
  if (!data) throw new Error('No findings.json in ' + dir);
  const review = readJson(path.join(dir, 'review.json'));
  const comparison = readJson(path.join(dir, 'compare.json'));
  const brand = opts.brand || readJson(path.join(dir, 'brand.json')) || {};
  if (opts.brand) fs.writeFileSync(path.join(dir, 'brand.json'), JSON.stringify(opts.brand, null, 2));
  const html = renderReport(data, review, brand, dir, comparison);
  const htmlFile = path.join(dir, 'report.html');
  fs.writeFileSync(htmlFile, html);
  let pdfFile = '';
  if (opts.pdf !== false) {
    const browser = await launchChromium(opts.browserChannel);
    try {
      const page = await browser.newPage();
      await page.goto(pathToFileURL(htmlFile).href, { waitUntil: 'load' });
      pdfFile = path.join(dir, 'report.pdf');
      await page.pdf({ path: pdfFile, format: 'A4', printBackground: true, margin: { top: '12mm', bottom: '12mm', left: '10mm', right: '10mm' } });
    } finally {
      await browser.close();
    }
  }
  const applied = applyReview(data, review);
  return {
    dir, html: htmlFile, pdf: pdfFile, url: data.url, score: score(applied.groups), counts: countBySeverity(applied.groups),
    total: applied.groups.length, dismissed: applied.dismissed, reviewedBy: applied.by, isWebflow: data.isWebflow, blocked: data.blocked || ''
  };
}

module.exports = { render };
