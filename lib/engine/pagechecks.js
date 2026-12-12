// Runs inside the page (serialized by page.evaluate), so it must not reference anything outside
// its own body. Returns raw findings; the Node side groups them and adds severity and wording.
module.exports = function pageChecks(opts) {
  const out = [];
  const facts = {};
  const docEl = document.documentElement;
  const body = document.body;
  if (!body) return { findings: out, facts };

  window.scrollTo({ left: 0, top: 0, behavior: 'instant' });
  const vw = docEl.clientWidth;
  const mobile = opts.width <= 767;

  const add = (check, elements, detail) => {
    if (!elements || !elements.length) return;
    out.push({ check, detail: detail || '', elements: elements.slice(0, 12), count: elements.length });
  };
  const addPage = (check, detail) => out.push({ check, detail: detail || '', elements: [], count: 1 });

  const cssPath = (el) => {
    const parts = [];
    let n = el;
    while (n && n.nodeType === 1 && n !== body && n !== docEl && parts.length < 3) {
      let p = n.tagName.toLowerCase();
      if (n.id && !/^w-node|^w-|\d{4,}/.test(n.id)) { parts.unshift(p + '#' + n.id); break; }
      const cls = Array.from(n.classList).filter((c) => !/^w--/.test(c)).slice(0, 2);
      if (cls.length) p += '.' + cls.join('.');
      parts.unshift(p);
      n = n.parentElement;
    }
    return parts.join(' > ');
  };
  const textOf = (el) => (el.innerText || el.getAttribute('alt') || el.getAttribute('aria-label') || '')
    .trim().replace(/\s+/g, ' ').slice(0, 80);
  const pageRect = (r) => ({
    x: Math.round(r.left + window.scrollX), y: Math.round(r.top + window.scrollY),
    w: Math.round(r.right - r.left), h: Math.round(r.bottom - r.top)
  });
  const rec = (el, extra) => Object.assign(
    { selector: cssPath(el), text: textOf(el), rect: pageRect(el.getBoundingClientRect()) }, extra || {});

  const rendered = (el) => {
    if (!el.isConnected) return false;
    if (el.checkVisibility && !el.checkVisibility({
      checkOpacity: true, checkVisibilityCSS: true, opacityProperty: true, visibilityProperty: true
    })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };

  const intersect = (a, b) => {
    if (!a) return b;
    if (!b) return a;
    return { left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) };
  };
  // For each element: is it (or an ancestor) fixed/sticky, and what box clips its children.
  const ctxMap = new WeakMap();
  const ctx = (el) => {
    if (!el || el === body || el === docEl) return { fixed: false, inFixed: false, childClip: null };
    let c = ctxMap.get(el);
    if (c) return c;
    const p = ctx(el.parentElement);
    const s = getComputedStyle(el);
    const clips = s.overflowX !== 'visible' || s.overflowY !== 'visible';
    c = {
      fixed: p.fixed || s.position === 'fixed' || s.position === 'sticky',
      inFixed: p.inFixed || s.position === 'fixed',
      childClip: clips ? intersect(p.childClip, el.getBoundingClientRect()) : p.childClip
    };
    ctxMap.set(el, c);
    return c;
  };
  const clipOf = (el) => ctx(el.parentElement).childClip;

  // ---------- Layout: sideways scroll ----------
  if (vw > opts.width + 40 && opts.isMobile) {
    // Layout viewport is much wider than the device: the page ignores the device width.
    if (!document.querySelector('meta[name="viewport"]')) addPage('viewport-missing', 'Phone layout is ' + vw + 'px wide on a ' + opts.width + 'px screen');
  }
  const scrollW = Math.max(docEl.scrollWidth, body.scrollWidth);
  const overflowPx = scrollW - vw;
  if (overflowPx > 1) {
    const htmlOx = getComputedStyle(docEl).overflowX;
    const bodyOx = getComputedStyle(body).overflowX;
    const effective = htmlOx !== 'visible' ? htmlOx : bodyOx;
    const masked = effective === 'hidden' || effective === 'clip';
    const culprits = new Set();
    const top = [];
    for (const el of body.querySelectorAll('*')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      if (r.right <= vw + 1) continue;
      if (ctx(el).inFixed) continue; // fixed elements never widen the page
      const clip = clipOf(el);
      if (clip && clip.right <= vw + 1) continue;
      if (!culprits.has(el.parentElement)) top.push(el);
      culprits.add(el);
    }
    // Walk down to the innermost element that reaches the same right edge: usually the cause.
    const causes = top.map((el) => {
      let cur = el;
      for (;;) {
        const cs = getComputedStyle(cur);
        if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') break; // its children are clipped, so it is the cause itself
        const right = cur.getBoundingClientRect().right;
        const next = Array.from(cur.children).find((ch) => culprits.has(ch) && ch.getBoundingClientRect().right >= right - 1);
        if (!next) break;
        cur = next;
      }
      return cur;
    });
    const uniq = Array.from(new Set(causes))
      .sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right).slice(0, 4);
    const els = uniq.map((el) => rec(el, { note: 'extends ' + Math.round(el.getBoundingClientRect().right - vw) + 'px past the right edge of a ' + opts.width + 'px screen' }));
    if (!masked) {
      if (els.length) add('h-overflow', els, 'Page is ' + overflowPx + 'px wider than the screen');
      else out.push({ check: 'h-overflow', detail: 'Page is ' + overflowPx + 'px wider than the screen', elements: [{ selector: '(element not identified)', text: '', note: 'page is ' + overflowPx + 'px wider than a ' + opts.width + 'px screen', rect: { x: 0, y: 0, w: vw, h: 300 } }], count: 1 });
    } else {
      add('h-overflow-masked', els, 'Content is ' + overflowPx + 'px wider than the screen, hidden by overflow on the body');
    }
  }

  // ---------- Collect text blocks (element -> its own direct text nodes) ----------
  const textEls = new Map();
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const skipTags = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, OPTION: 1, TEXTAREA: 1, SELECT: 1, TITLE: 1, TEMPLATE: 1 };
  let tn;
  while ((tn = walker.nextNode())) {
    if (tn.nodeValue.trim().length < 2) continue;
    const p = tn.parentElement;
    if (!p || skipTags[p.tagName] || p.closest('svg')) continue;
    if (!textEls.has(p)) textEls.set(p, []);
    textEls.get(p).push(tn);
  }
  const blocks = [];
  for (const [el, nodes] of textEls) {
    if (blocks.length >= 1500) break;
    if (!rendered(el)) continue;
    // Clip to the element's own box too, so 1px "screen-reader only" text counts as invisible.
    const clip = ctx(el).childClip;
    const lines = [];
    for (const n of nodes) {
      const range = document.createRange();
      range.selectNodeContents(n);
      // One rect per line of text: a wrapped inline span must not claim the whole paragraph box.
      for (const r of range.getClientRects()) {
        if (lines.length >= 12) break;
        const v = intersect({ left: r.left, top: r.top, right: r.right, bottom: r.bottom }, clip);
        if (v.right - v.left >= 2 && v.bottom - v.top >= 2) lines.push(v);
      }
    }
    if (!lines.length) continue;
    const rect = lines.reduce((a, r) => ({ left: Math.min(a.left, r.left), top: Math.min(a.top, r.top), right: Math.max(a.right, r.right), bottom: Math.max(a.bottom, r.bottom) }));
    blocks.push({ el, rect, lines, style: getComputedStyle(el), len: nodes.reduce((a, n) => a + n.nodeValue.trim().length, 0) });
  }

  // ---------- Layout: text spilling out of / cut off by its own box ----------
  {
    const spill = [];
    const cut = [];
    for (const b of blocks) {
      const el = b.el;
      if (b.style.display === 'inline' || el.clientWidth === 0) continue;
      if (el.scrollWidth <= el.clientWidth + 2) continue;
      if (/^(INPUT|BUTTON)$/.test(el.tagName) && b.style.overflowX !== 'visible') continue;
      const clip = clipOf(el);
      const r = el.getBoundingClientRect();
      if (clip && (r.right > clip.right + 1 || r.left < clip.left - 1)) continue; // inside a slider or scroller
      const over = el.scrollWidth - el.clientWidth;
      if (b.style.overflowX === 'visible') spill.push(rec(el, { note: 'text is ' + over + 'px wider than its box' }));
      else if ((b.style.overflowX === 'hidden' || b.style.overflowX === 'clip') && b.style.textOverflow !== 'ellipsis') {
        cut.push(rec(el, { note: over + 'px of text is hidden' }));
      }
    }
    add('text-overflow', spill);
    add('text-clipped', cut);
  }

  // ---------- Layout: text overlapping text ----------
  {
    const list = blocks.filter((b) => !ctx(b.el).fixed).sort((a, b) => a.rect.top - b.rect.top);
    const pairs = [];
    for (let i = 0; i < list.length && pairs.length < 8; i++) {
      const a = list[i];
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        if (b.rect.top >= a.rect.bottom) break;
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
        let hit = false;
        for (const ra of a.lines) {
          for (const rb of b.lines) {
            const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
            const h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
            if (w < 4 || h < 4) continue;
            const areaA = (ra.right - ra.left) * (ra.bottom - ra.top);
            const areaB = (rb.right - rb.left) * (rb.bottom - rb.top);
            const minH = Math.min(ra.bottom - ra.top, rb.bottom - rb.top);
            if (w * h >= 0.3 * Math.min(areaA, areaB) && h >= 0.35 * minH) hit = true;
          }
        }
        if (!hit) continue;
        const union = {
          left: Math.min(a.rect.left, b.rect.left), top: Math.min(a.rect.top, b.rect.top),
          right: Math.max(a.rect.right, b.rect.right), bottom: Math.max(a.rect.bottom, b.rect.bottom)
        };
        pairs.push({
          selector: cssPath(a.el), text: textOf(a.el), rect: pageRect(union),
          note: 'overlaps ' + cssPath(b.el) + (textOf(b.el) ? ' ("' + textOf(b.el).slice(0, 40) + '")' : '')
        });
        break;
      }
    }
    add('text-overlap', pairs);
  }

  // ---------- Images ----------
  {
    const broken = [], stretched = [], blurry = [], altMissing = [], altEmpty = [];
    for (const img of document.images) {
      const src = img.currentSrc || img.src || '';
      const isSvg = /\.svg(\?|#|$)/i.test(src) || /^data:image\/svg/i.test(src);
      const isRendered = rendered(img);
      const r = img.getBoundingClientRect();
      if (opts.once) {
        const hiddenFromAT = img.getAttribute('aria-hidden') === 'true' || img.getAttribute('role') === 'presentation';
        if (!img.hasAttribute('alt') && !hiddenFromAT) altMissing.push(rec(img, { key: src || cssPath(img), url: src.slice(0, 200) }));
        else if (img.getAttribute('alt') === '' && !hiddenFromAT && isRendered && r.width >= 120 && r.height >= 120) {
          altEmpty.push(rec(img, { key: src || cssPath(img), url: src.slice(0, 200) }));
        }
      }
      if (!src || /^data:/i.test(src) && src.length < 200) continue;
      if (img.complete && img.naturalWidth === 0 && !isSvg) {
        // Tracking pixels (ad and analytics beacons) are images that are meant to return nothing.
        let crossSite = false, hasImgExt = false;
        try {
          const u = new URL(src, location.href);
          crossSite = u.host.replace(/^www./, '') !== location.host.replace(/^www./, '');
          hasImgExt = /.(png|jpe?g|gif|webp|avif|bmp|ico)$/i.test(u.pathname);
        } catch (e) { /* keep defaults */ }
        const tinyAttr = parseInt(img.getAttribute('width') || '99', 10) <= 2 || parseInt(img.getAttribute('height') || '99', 10) <= 2;
        const hidden = getComputedStyle(img).display === 'none' || getComputedStyle(img).visibility === 'hidden';
        const tracker = tinyAttr || (crossSite && (hidden || !hasImgExt));
        if (!tracker) broken.push(rec(img, { key: src.split('?')[0], url: src.slice(0, 200) }));
        continue;
      }
      if (!isRendered || !img.complete || img.naturalWidth === 0 || isSvg) continue;
      const s = getComputedStyle(img);
      const cw = img.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
      const ch = img.clientHeight - parseFloat(s.paddingTop) - parseFloat(s.paddingBottom);
      if (cw < 24 || ch < 24) continue;
      const natural = img.naturalWidth / img.naturalHeight;
      const shown = cw / ch;
      if (s.objectFit === 'fill' && Math.abs(shown - natural) / natural > 0.06) {
        stretched.push(rec(img, {
          key: src + '|' + cssPath(img), url: src.slice(0, 200),
          note: 'file is ' + img.naturalWidth + '×' + img.naturalHeight + ', shown at ' + Math.round(cw) + '×' + Math.round(ch)
        }));
      } else if (cw >= 100 && cw > img.naturalWidth * 1.25 && s.objectFit !== 'none') {
        blurry.push(rec(img, {
          key: src, url: src.slice(0, 200),
          note: 'file is ' + img.naturalWidth + 'px wide, shown at ' + Math.round(cw) + 'px'
        }));
      }
    }
    add('img-broken', broken);
    add('img-stretched', stretched);
    add('img-blurry', blurry);
    add('img-alt-missing', altMissing);
    add('img-alt-empty', altEmpty);
  }

  // ---------- Mobile usability ----------
  if (mobile) {
    const small = [];
    for (const el of document.querySelectorAll('a[href], button, [role="button"], input[type="submit"], input[type="button"]')) {
      if (!rendered(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width >= 24 && r.height >= 24) continue;
      const vis = intersect(r, clipOf(el));
      if (vis.right - vis.left < 1 || vis.bottom - vis.top < 1) continue;
      const s = getComputedStyle(el);
      if (s.display === 'inline') {
        // Links inside a sentence are exempt from the target-size rule.
        const parentText = (el.parentElement && el.parentElement.innerText || '').trim().length;
        const own = (el.innerText || '').trim().length;
        if (parentText > own + 10) continue;
      }
      small.push(rec(el, { key: cssPath(el) + '|' + textOf(el), note: Math.round(r.width) + '×' + Math.round(r.height) + 'px' }));
    }
    add('tap-small', small);

    const tiny = [];
    const seen = new Set();
    for (const b of blocks) {
      const fs = parseFloat(b.style.fontSize);
      if (!(fs < 12) || b.len < 3) continue;
      const key = cssPath(b.el);
      if (seen.has(key)) continue;
      seen.add(key);
      tiny.push(rec(b.el, { key, note: (Math.round(fs * 10) / 10) + 'px text' }));
    }
    add('text-small', tiny);
  }

  // ---------- Checks that do not depend on screen size (run once per page) ----------
  if (opts.once) {
    if (!document.title.trim()) addPage('title-missing');
    const desc = document.querySelector('meta[name="description"]');
    if (!desc || !(desc.getAttribute('content') || '').trim()) addPage('meta-description-missing');
    const h1 = document.querySelectorAll('h1').length;
    if (h1 === 0) addPage('h1-missing');
    if (h1 > 1) addPage('h1-multiple', h1 + ' H1 headings on this page');
    if (!(docEl.getAttribute('lang') || '').trim()) addPage('lang-missing');
    const og = document.querySelector('meta[property="og:image"]');
    if (!og || !(og.getAttribute('content') || '').trim()) addPage('og-image-missing');
    if (!document.querySelector('link[rel~="icon"]')) addPage('favicon-missing');
    const robots = document.querySelector('meta[name="robots"]');
    if (robots && /noindex/i.test(robots.getAttribute('content') || '')) addPage('noindex');
    const badge = document.querySelector('.w-webflow-badge');
    if (badge && rendered(badge)) addPage('webflow-badge');

    const unlabeled = [];
    for (const el of document.querySelectorAll('input, select, textarea')) {
      const type = (el.getAttribute('type') || '').toLowerCase();
      if (/^(hidden|submit|button|reset|image)$/.test(type) || !rendered(el)) continue;
      const hasLabel = (el.id && document.querySelector('label[for="' + CSS.escape(el.id) + '"]')) || el.closest('label') ||
        (el.getAttribute('aria-label') || '').trim() || el.getAttribute('aria-labelledby') || (el.getAttribute('title') || '').trim();
      if (!hasLabel) unlabeled.push(rec(el, { key: cssPath(el) + '|' + (el.getAttribute('name') || ''), note: 'field name: ' + (el.getAttribute('name') || el.getAttribute('placeholder') || type || el.tagName.toLowerCase()) }));
    }
    add('input-unlabeled', unlabeled);

    const placeholders = [];
    const links = [];
    for (const a of document.querySelectorAll('a[href]')) {
      const raw = (a.getAttribute('href') || '').trim();
      if (raw === '' || raw === '#') {
        const isControl = a.hasAttribute('data-w-id') || a.hasAttribute('aria-controls') || a.hasAttribute('role') ||
          a.hasAttribute('aria-haspopup') || a.hasAttribute('aria-expanded') || a.hasAttribute('onclick') ||
          /\bw-(dropdown|tab|lightbox|nav-button|slider|inline-block w-lightbox)/.test(a.className) || a.closest('.w-lightbox, .w-dropdown-toggle, .w-tab-menu, .w-slider-arrow-left, .w-slider-arrow-right');
        if (!isControl && rendered(a)) placeholders.push(rec(a, { key: cssPath(a) + '|' + textOf(a) }));
        continue;
      }
      if (/^(mailto:|tel:|javascript:|sms:|#)/i.test(raw)) continue;
      links.push({ href: a.href, text: textOf(a), selector: cssPath(a) });
    }
    add('link-placeholder', placeholders);
    facts.links = links;
    facts.title = document.title.trim();
    facts.isWebflow = docEl.hasAttribute('data-wf-site');
    facts.generator = (document.querySelector('meta[name="generator"]') || { content: '' }).content || '';
  }

  return { findings: out, facts };
};
