// Tests the mobile navigation menu: finds the menu button, taps it, checks that the menu opens
// with reachable links, then taps again and checks that it closes.

const BUTTON_SELECTORS = [
  '.w-nav-button', 'button[aria-label*="menu" i]', '[role="button"][aria-label*="menu" i]', 'button[aria-controls][aria-expanded]',
  '.menu-button', '.hamburger', '.nav-toggle', '.navbar-toggle', '[class*="menu-button" i]', '[class*="hamburger" i]', '[class*="burger" i]',
  '[class*="menu-toggle" i]', '[class*="nav-button" i]'
].join(', ');

function findButton(selectors) {
  const vis = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 4 && r.height > 4 && s.visibility !== 'hidden' && s.display !== 'none' && parseFloat(s.opacity) > 0.05 && r.bottom > 0 && r.top < innerHeight;
  };
  window.scrollTo(0, 0);
  const btn = Array.from(document.querySelectorAll(selectors)).find(vis);
  if (!btn) return null;
  document.querySelectorAll('[data-qa-menu]').forEach((e) => e.removeAttribute('data-qa-menu'));
  btn.setAttribute('data-qa-menu', '1');
  // Remember which links are already visible, so links that appear after the tap can be told apart.
  document.querySelectorAll('[data-qa-vis]').forEach((e) => e.removeAttribute('data-qa-vis'));
  const shown = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 2 && r.height > 2 && s.visibility !== 'hidden' && s.display !== 'none' && parseFloat(s.opacity) > 0.05;
  };
  document.querySelectorAll('a[href]').forEach((a) => { if (shown(a)) a.setAttribute('data-qa-vis', '1'); });
  const parts = [];
  let n = btn;
  while (n && n.nodeType === 1 && n !== document.body && parts.length < 3) {
    const cls = Array.from(n.classList).filter((c) => !/^w--/.test(c)).slice(0, 2);
    parts.unshift(n.tagName.toLowerCase() + (cls.length ? '.' + cls.join('.') : ''));
    n = n.parentElement;
  }
  const r = btn.getBoundingClientRect();
  return { selector: parts.join(' > '), rect: { x: Math.round(r.left), y: Math.round(r.top + scrollY), w: Math.round(r.width), h: Math.round(r.height) } };
}

function menuState() {
  const vis = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 2 && r.height > 2 && s.visibility !== 'hidden' && s.display !== 'none' && parseFloat(s.opacity) > 0.05;
  };
  const btn = document.querySelector('[data-qa-menu]');
  const fresh = Array.from(document.querySelectorAll('a[href]:not([data-qa-vis])')).filter((a) => vis(a) && !(btn && btn.contains(a)));
  const flagged = !!(btn && (btn.classList.contains('w--open') || btn.getAttribute('aria-expanded') === 'true'));
  if (!fresh.length) return { open: flagged, links: 0, unreachable: 0, rect: null };
  // The menu is the closest element that holds all the newly visible links.
  let box = fresh[0].parentElement;
  while (box && !fresh.every((a) => box.contains(a))) box = box.parentElement;
  let fixed = false;
  let scrollable = false;
  for (let n = box; n && n !== document.documentElement; n = n.parentElement) {
    const s = getComputedStyle(n);
    if (s.position === 'fixed') fixed = true;
    if (/(auto|scroll)/.test(s.overflowY) && n.scrollHeight > n.clientHeight + 2) scrollable = true;
  }
  const docScrolls = !fixed && document.documentElement.scrollHeight > innerHeight;
  const all = Array.from((box || document).querySelectorAll('a[href]')).filter((a) => getComputedStyle(a).display !== 'none');
  const unreachable = all.filter((a) => {
    const r = a.getBoundingClientRect();
    const below = r.top >= innerHeight - 4 && !scrollable && !docScrolls;
    const sideways = r.right > innerWidth + 2 || r.left < -2;
    return below || sideways;
  });
  const r = box ? box.getBoundingClientRect() : null;
  return {
    open: true, links: all.length, unreachable: unreachable.length,
    unreachableText: unreachable.slice(0, 5).map((a) => (a.innerText || '').trim().slice(0, 30)),
    rect: r ? { x: Math.round(r.left), y: Math.round(r.top + scrollY), w: Math.round(r.width), h: Math.round(Math.min(r.height, innerHeight)) } : null
  };
}

// Returns { found, opened, closed, links, unreachable, button, screenshot } or null when no menu button exists.
async function checkMobileMenu(page, shotFile) {
  const button = await page.evaluate(findButton, BUTTON_SELECTORS).catch(() => null);
  if (!button) return null;
  const tap = async () => {
    try {
      await page.locator('[data-qa-menu]').first().click({ timeout: 3000 });
      return true;
    } catch (e) {
      try {
        await page.locator('[data-qa-menu]').first().click({ timeout: 2000, force: true });
        return true;
      } catch (e2) {
        return false;
      }
    }
  };
  await tap();
  await page.waitForTimeout(900);
  const open = await page.evaluate(menuState).catch(() => ({ open: false, links: 0, unreachable: 0 }));
  let screenshot = false;
  if (open.open && shotFile) {
    screenshot = await page.screenshot({ path: shotFile, type: 'jpeg', quality: 62 }).then(() => true).catch(() => false);
  }
  let closed = null;
  if (open.open) {
    await tap();
    await page.waitForTimeout(900);
    let after = await page.evaluate(menuState).catch(() => ({ open: true }));
    if (after.open) {
      await page.keyboard.press('Escape').catch(() => {});
      await page.waitForTimeout(500);
      after = await page.evaluate(menuState).catch(() => ({ open: true }));
    }
    closed = !after.open;
  }
  return {
    found: true, button, opened: open.open, closed, links: open.links || 0, unreachable: open.unreachable || 0,
    unreachableText: open.unreachableText || [], menuRect: open.rect || null, screenshot
  };
}

module.exports = { checkMobileMenu };
