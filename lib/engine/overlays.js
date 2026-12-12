// Clears cookie banners and pop-ups before the page is checked, so screenshots show the site
// and not a consent wall. It clicks the site's own "accept" or "close" button the way a visitor
// would; it never hides elements, so what remains on screen is what visitors really see.

const KNOWN_ACCEPT = [
  ['OneTrust', '#onetrust-accept-btn-handler'],
  ['Cookiebot', '#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll'],
  ['Cookiebot', '#CybotCookiebotDialogBodyButtonAccept'],
  ['Finsweet Cookie Consent', '[fs-cc="allow"]'],
  ['Finsweet Cookie Consent', '[fs-consent-element="allow"]'],
  ['CookieYes', '.cky-btn-accept'],
  ['TrustArc', '#truste-consent-button'],
  ['Osano', '.osano-cm-accept-all'],
  ['Didomi', '#didomi-notice-agree-button'],
  ['Cookie Consent', '.cc-allow'],
  ['Cookie Consent', '.cc-btn.cc-dismiss'],
  ['HubSpot', '#hs-eu-confirmation-button'],
  ['CookieFirst', '[data-cookiefirst-action="accept"]'],
  ['Termly', '[data-tid="banner-accept"]'],
  ['iubenda', '.iubenda-cs-accept-btn'],
  ['Complianz', '.cmplz-accept'],
  ['CookieLawInfo', '#wt-cli-accept-all-btn'],
  ['Funding Choices', '.fc-cta-consent'],
  ['Usercentrics', '[data-testid="uc-accept-all-button"]'],
  ['Axeptio', '#axeptio_btn_acceptAll'],
  ['Klaro', '.cm-btn-accept-all']
];

function inPage(known) {
  const visible = (el) => {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 2 && r.height > 2 && s.visibility !== 'hidden' && s.display !== 'none' && parseFloat(s.opacity) > 0.05;
  };
  const textOf = (el) => (el.innerText || el.value || el.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ');
  const actions = [];

  for (const [provider, sel] of known) {
    let el = null;
    try { el = document.querySelector(sel); } catch (e) { /* bad selector */ }
    if (visible(el)) {
      el.click();
      actions.push({ kind: 'cookie', provider, text: textOf(el).slice(0, 40) });
      return actions;
    }
  }

  const clickable = Array.from(document.querySelectorAll('button, a, [role="button"], input[type="button"], input[type="submit"]')).filter(visible);
  const acceptWords = /^(accept|accept all|accept all cookies|accept cookies|allow|allow all|allow all cookies|allow cookies|agree|i agree|agree and close|accept and close|got it|ok|okay|i understand|understood|continue|yes, i agree|i accept)[.!]?$/i;
  const consentContext = /cookie|consent|privacy|gdpr|tracking/i;
  for (const el of clickable) {
    if (!acceptWords.test(textOf(el))) continue;
    let n = el.parentElement;
    let ok = false;
    for (let i = 0; n && i < 7; i++, n = n.parentElement) {
      if (consentContext.test((n.id || '') + ' ' + (typeof n.className === 'string' ? n.className : '') + ' ' + (n.innerText || '').slice(0, 600))) { ok = true; break; }
    }
    if (ok) {
      el.click();
      actions.push({ kind: 'cookie', provider: 'banner', text: textOf(el).slice(0, 40) });
      break;
    }
  }

  // Pop-ups: a fixed or dialog element covering a large part of the screen, closed with its own close button.
  const area = innerWidth * innerHeight;
  const dialogs = Array.from(document.querySelectorAll('[role="dialog"], [aria-modal="true"], dialog[open], body *'))
    .filter((el) => {
      if (!visible(el)) return false;
      const s = getComputedStyle(el);
      if (s.position !== 'fixed' && el.getAttribute('role') !== 'dialog' && el.getAttribute('aria-modal') !== 'true' && el.tagName !== 'DIALOG') return false;
      const r = el.getBoundingClientRect();
      const shown = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
      return shown > area * 0.3 && /subscribe|newsletter|sign up|discount|offer|% off|join|don.t miss|popup|modal/i.test((el.innerText || '').slice(0, 800) + ' ' + el.className);
    })
    .slice(0, 3);
  const closeWords = /^(×|✕|✖|x|close|no thanks|no, thanks|not now|maybe later|dismiss|skip)$/i;
  for (const d of dialogs) {
    const btn = Array.from(d.querySelectorAll('button, a, [role="button"], [aria-label], div, span'))
      .filter(visible)
      .find((el) => /close|dismiss/i.test(el.getAttribute('aria-label') || '') || closeWords.test(textOf(el)) ||
        /(^|[\s_-])(close|modal-close|popup-close|w-lightbox-close)([\s_-]|$)/i.test(typeof el.className === 'string' ? el.className : ''));
    if (btn) {
      btn.click();
      actions.push({ kind: 'popup', provider: 'pop-up', text: textOf(btn).slice(0, 40) || 'close button' });
    }
  }
  return actions;
}

async function dismissOverlays(page) {
  try {
    const actions = await page.evaluate(inPage, KNOWN_ACCEPT);
    if (actions.length) await page.waitForTimeout(600);
    return actions;
  } catch (e) {
    return [];
  }
}

module.exports = { dismissOverlays };
