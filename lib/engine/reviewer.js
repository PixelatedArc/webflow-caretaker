// Built-in reviewer. Works offline with no AI: applies rules that remove the common false alarms,
// adjusts severities where the measurement shows the problem is tiny, and writes the client
// summary, a short message to the site owner, and a price-tier suggestion.
//
// The result has the same shape as review.json, so a person (or the optional AI review) can
// overwrite any part of it.

const NOISE_HOSTS = /google|gstatic|doubleclick|googletagmanager|google-analytics|facebook|fbcdn|hotjar|clarity\.ms|intercom|hubspot|hs-scripts|hs-analytics|linkedin|licdn|twitter|x\.com|tiktok|pinterest|segment|mixpanel|amplitude|sentry|cookiebot|onetrust|cookielaw|youtube|vimeo|stripe|recaptcha|cloudflareinsights|bing|yandex|reddit|snapchat|crisp|drift|zendesk|tawk|klaviyo|calendly|typekit|adobe/i;
const NOISE_TEXT = /third-party cookie|permissions policy|permissions-policy|deprecated|preload|was preloaded|cross-origin|blocked by CORS|Content Security Policy|unrecognized feature|Tracking Prevention|ERR_BLOCKED_BY_CLIENT|favicon|sourcemap|DevTools|Error with Permissions-Policy|interest-cohort|attribution-reporting|browsing-topics|\[GSI_LOGGER\]|Google Maps JavaScript API warning/i;

// Plain-language phrases used in the summary and the message. {sizes} is filled in.
const SHORT = {
  'viewport-missing': 'the page is not set up for phones, so mobile visitors see a tiny desktop layout',
  'h-overflow': 'the page scrolls sideways {sizes}',
  'text-overlap': 'some text overlaps other text {sizes}',
  'text-overflow': 'text spills out of its box {sizes}',
  'text-clipped': 'some text is cut off {sizes}',
  'img-broken': 'some images do not load',
  'img-stretched': 'some images are stretched out of shape',
  'img-blurry': 'some images look soft because the files are too small',
  'img-heavy': 'very large image files slow the page down',
  'img-alt-missing': 'images are missing alt text for screen readers and Google',
  'resource-failed': 'some scripts, styles or fonts fail to load',
  'js-error': 'a JavaScript error fires when the page loads',
  'link-broken-internal': 'some links on the site lead to error pages',
  'link-broken-external': 'some links to other sites are dead',
  'tap-small': 'some buttons and links are too small to tap on phones',
  'text-small': 'some text is too small to read on phones',
  'title-missing': 'a page has no title for Google results',
  'meta-description-missing': 'pages are missing a meta description for Google results',
  'noindex': 'a page is hidden from Google',
  'lcp-poor': 'the main content is slow to appear',
  'page-heavy': 'the page is very large to download',
  'menu-no-open': 'the mobile menu does not open, so phone visitors cannot reach other pages',
  'menu-cut-off': 'some mobile menu links are cut off',
  'menu-no-close': 'the mobile menu does not close'
};

const SEV_ORDER = { high: 0, medium: 1, low: 2 };

function sizesPhrase(g, totalSizes) {
  const sizes = (g.viewports || []).slice().sort((a, b) => b - a);
  if (!sizes.length || g.sizeIndependent) return '';
  if (sizes.length >= totalSizes) return 'at every screen size';
  if (sizes.every((w) => w <= 767)) return 'on phones';
  if (sizes.every((w) => w <= 991)) return 'on tablets and phones';
  return 'at ' + sizes.map((w) => w + 'px').join(', ');
}

function shortOf(g, totalSizes) {
  const base = SHORT[g.check] || g.title.charAt(0).toLowerCase() + g.title.slice(1);
  let s = base.replace('{sizes}', sizesPhrase(g, totalSizes)).replace(/\s+$/, '');
  if (g.safariOnly) s += ' in Safari';
  return s;
}

function hostOf(url) {
  try {
    return new URL(url).host.replace(/^www\./, '');
  } catch (e) {
    return url;
  }
}

function joinList(items) {
  if (items.length <= 1) return items.join('');
  return items.slice(0, -1).join(', ') + ' and ' + items[items.length - 1];
}

function capitalise(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function pickTier(brand, groups) {
  const tiers = (brand && brand.tiers) || [];
  if (!tiers.length) return null;
  const real = groups.filter((g) => g.severity !== 'low').length || groups.length;
  if (!real) return null;
  let idx = real <= 1 ? 0 : real <= 3 ? 1 : 2;
  idx = Math.min(idx, tiers.length - 1);
  const t = tiers[idx];
  return {
    tier: t.name, price: t.price,
    why: real + ' issue' + (real === 1 ? '' : 's') + ' worth fixing (high and medium priority' + (groups.length > real ? ', plus ' + (groups.length - real) + ' low' : '') + ') fits the "' + t.name + '" tier' + (t.covers ? ': ' + t.covers : '') + '.'
  };
}

function autoReview(data, brand) {
  const dismiss = [];
  const severity = {};
  const notes = {};
  const host = (() => { try { return new URL(data.url).host; } catch (e) { return ''; } })();
  const staging = data.staging || /\.webflow\.io$/i.test(host);

  for (const g of data.groups) {
    const els = g.elements || [];
    const texts = els.map((e) => (e.text || '') + ' ' + (e.url || ''));
    switch (g.check) {
      case 'noindex':
        if (staging) dismiss.push({ id: g.id, reason: 'Webflow staging sites (webflow.io) are hidden from search engines on purpose.' });
        break;
      case 'webflow-badge':
        if (staging) dismiss.push({ id: g.id, reason: 'The badge always shows on the free webflow.io staging address. It disappears on a paid custom domain.' });
        break;
      case 'console-error': {
        const real = texts.filter((t) => !(NOISE_TEXT.test(t) || NOISE_HOSTS.test(t)));
        if (!real.length) dismiss.push({ id: g.id, reason: 'Every console message comes from third-party tools (analytics, ads, embeds) and does not affect visitors.' });
        else if (real.length < texts.length) notes[g.id] = (texts.length - real.length) + ' of these messages come from third-party tools and can be ignored.';
        break;
      }
      case 'js-error': {
        const thirdParty = texts.filter((t) => NOISE_HOSTS.test(t));
        if (texts.length && thirdParty.length === texts.length) {
          severity[g.id] = 'low';
          notes[g.id] = 'These errors come from third-party scripts. Check that the related embed still works.';
        }
        break;
      }
      case 'resource-failed': {
        const tracking = els.filter((e) => NOISE_HOSTS.test(e.url || ''));
        if (els.length && tracking.length === els.length) dismiss.push({ id: g.id, reason: 'Only tracking or analytics files failed, which visitors do not see.' });
        break;
      }
      case 'h-overflow': {
        const px = els.map((e) => parseInt(((e.note || '').match(/extends (\d+)px/) || [])[1] || '999', 10));
        const max = px.length ? Math.max.apply(null, px) : 999;
        if (max <= 4) {
          severity[g.id] = 'low';
          notes[g.id] = 'The element sticks out by only ' + max + 'px. Visitors will barely notice, but it can still cause a slight sideways wobble on phones.';
        }
        break;
      }
      case 'link-placeholder': {
        const ui = els.filter((e) => /dropdown|w-tab|tab-link|w-slider|lightbox|w-nav|accordion|faq|toggle|modal|popup/i.test(e.selector || ''));
        if (els.length && ui.length === els.length) dismiss.push({ id: g.id, reason: 'These are dropdown, tab or slider controls, which use "#" on purpose.' });
        break;
      }
      case 'lcp-poor':
      case 'lcp-slow':
        notes[g.id] = 'Measured once from the scanning computer and connection. Treat it as a guide and confirm with Google PageSpeed Insights.';
        break;
      default:
        break;
    }
  }

  const removed = new Set(dismiss.map((d) => d.id));
  const kept = data.groups
    .filter((g) => !removed.has(g.id))
    .map((g) => Object.assign({}, g, { severity: severity[g.id] || g.severity }))
    .sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity] || a.num - b.num);
  const totalSizes = (data.viewports || []).length;
  const counts = { high: 0, medium: 0, low: 0 };
  kept.forEach((g) => counts[g.severity]++);

  // ---------- Summary ----------
  const checks = new Set(kept.map((g) => g.check));
  const pagesN = data.pages.length;
  const widths = (data.viewports || []).map((v) => v.width).sort((a, b) => b - a);
  const engines = data.webkit ? 'in Chrome and in Safari\'s engine' : 'in a real Chrome browser';
  const good = [];
  if (!['h-overflow', 'text-overlap', 'text-overflow', 'text-clipped', 'viewport-missing'].some((c) => checks.has(c))) good.push('the layout holds up at every screen size, with no sideways scrolling or overlapping text');
  if (!['img-broken', 'img-stretched'].some((c) => checks.has(c))) good.push('images load and keep their shape');
  if (data.linkCheck && !['link-broken-internal', 'link-broken-external'].some((c) => checks.has(c))) good.push(data.linkCheck.checked === 1 ? 'the 1 link checked works' : 'all ' + data.linkCheck.checked + ' links checked work');
  if ((data.menu || []).length && !['menu-no-open', 'menu-cut-off', 'menu-no-close'].some((c) => checks.has(c))) good.push('the mobile menu opens and closes correctly');
  if (!['js-error', 'resource-failed'].some((c) => checks.has(c))) good.push('there are no script errors');

  let p1 = 'We checked ' + pagesN + ' page' + (pagesN === 1 ? '' : 's') + ' of ' + hostOf(data.url) + ' at ' + widths.length + ' screen sizes (' + widths[0] + 'px down to ' + widths[widths.length - 1] + 'px) ' + engines + '.';
  if (good.length) p1 += ' The good news: ' + joinList(good.slice(0, 3)) + '.';

  let p2;
  if (!kept.length) {
    p2 = 'We found nothing that needs fixing. The site is in good shape.';
  } else {
    const top = kept.filter((g) => g.severity !== 'low').slice(0, 3);
    const list = (top.length ? top : kept.slice(0, 2)).map((g) => shortOf(g, totalSizes));
    p2 = (top.length ? 'The most important problems: ' : 'Only minor items came up: ') + joinList(list) + '.';
    if (counts.high) p2 += ' Fixing the ' + counts.high + ' high-priority item' + (counts.high === 1 ? '' : 's') + ' first will make the biggest difference to visitors.';
    else if (counts.medium) p2 += ' None of these break the site, but fixing them will make it feel more polished and help it rank.';
  }
  const blocked = data.blocked ? 'Warning: ' + data.blocked + ' The results below may not reflect the real site.' : '';
  const summary = [blocked, p1, p2].filter(Boolean).join('\n\n');

  // ---------- Message to the site owner (kept under 90 words, no links or contact details) ----------
  const host2 = hostOf(data.url);
  let message;
  if (!kept.length) {
    message = 'Hi! I ran a full QA check on ' + host2 + ' across ' + widths.length + ' screen sizes and it came back clean. Nice work. I have attached the report in case it is useful.';
  } else {
    const top2 = kept.slice(0, 2).map((g) => shortOf(g, totalSizes));
    message = 'Hi! I ran a QA check on ' + host2 + ' across ' + widths.length + ' screen sizes. A couple of things stood out: ' + joinList(top2) + '. ' +
      'In total I found ' + kept.length + ' issue' + (kept.length === 1 ? '' : 's') + (counts.high ? ' (' + counts.high + ' high priority)' : '') + '. ' +
      'The full report with screenshots is attached. I can fix these for you. Happy to walk you through it.';
  }

  return {
    reviewed: true,
    by: 'built-in',
    summary,
    dismiss,
    severity,
    notes,
    message,
    quote: pickTier(brand, kept),
    invalid: data.blocked || ''
  };
}

// Combines the built-in review with a later one (AI or manual). Later values win.
function mergeReviews(base, over) {
  if (!over) return base;
  const out = Object.assign({}, base, over);
  const dismiss = new Map();
  (base.dismiss || []).forEach((d) => dismiss.set(d.id, d));
  (over.dismiss || []).forEach((d) => dismiss.set(d.id, d));
  (over.restore || []).forEach((id) => dismiss.delete(id));
  out.dismiss = Array.from(dismiss.values());
  out.severity = Object.assign({}, base.severity, over.severity);
  out.notes = Object.assign({}, base.notes, over.notes);
  return out;
}

module.exports = { autoReview, mergeReviews, shortOf, pickTier };
