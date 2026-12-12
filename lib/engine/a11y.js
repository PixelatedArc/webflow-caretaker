// Deeper accessibility checks with axe-core (the industry-standard engine). The script is
// evaluated through the DevTools protocol, so a site's Content Security Policy cannot block it.
const fs = require('fs');
const { unpacked } = require('./browser');

let axeSource = null;
function source() {
  if (!axeSource) axeSource = fs.readFileSync(unpacked(require.resolve('axe-core/axe.min.js')), 'utf8');
  return axeSource;
}

// Rules the scanner already checks in its own words, so they are not reported twice.
const OWN_RULES = ['image-alt', 'html-has-lang', 'document-title', 'label', 'meta-viewport', 'target-size', 'select-name', 'input-image-alt'];

const FIXES = {
  'color-contrast': 'Darken the text or lighten the background until the contrast ratio is at least 4.5:1 (3:1 for large text).',
  'link-name': 'Give each link visible text, or an aria-label when it only holds an icon or image.',
  'button-name': 'Give each button visible text, or an aria-label when it only holds an icon.',
  'heading-order': 'Use headings in order (H2 after H1, H3 after H2) without skipping levels.',
  'list': 'Lists should only contain list items directly. Check custom list markup.',
  'listitem': 'List items must sit inside a list element.',
  'aria-hidden-focus': 'Remove aria-hidden from elements that can be focused, or make them unfocusable.',
  'frame-title': 'Give each embedded iframe a title that describes it.',
  'duplicate-id-aria': 'Make each ID that is referenced by a label or ARIA attribute unique on the page.',
  'nested-interactive': 'Do not place links or buttons inside other links or buttons.',
  'svg-img-alt': 'Give meaningful SVG images a title or aria-label.',
  'link-in-text-block': 'Make links inside paragraphs stand out by more than colour alone, for example with an underline.',
  'scrollable-region-focusable': 'Make scrollable areas reachable by keyboard (tabindex="0").',
  'aria-allowed-attr': 'Remove ARIA attributes that are not allowed on these elements.',
  'aria-required-children': 'Add the child roles this ARIA role requires, or remove the role.',
  'role-img-alt': 'Give elements with role="img" an aria-label.',
  'video-caption': 'Add captions to videos that contain speech.'
};

async function runAxe(page) {
  const expr = source() + `
;(async () => {
  const res = await axe.run(document, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
    resultTypes: ['violations'],
    rules: ${JSON.stringify(Object.fromEntries(OWN_RULES.map((r) => [r, { enabled: false }])))}
  });
  return res.violations.map((v) => ({
    id: v.id, impact: v.impact, help: v.help, description: v.description, helpUrl: v.helpUrl,
    count: v.nodes.length,
    nodes: v.nodes.slice(0, 8).map((n) => {
      let rect = null;
      try {
        const el = document.querySelector(n.target[0]);
        if (el) {
          const r = el.getBoundingClientRect();
          rect = { x: Math.round(r.left + scrollX), y: Math.round(r.top + scrollY), w: Math.round(r.width), h: Math.round(r.height) };
        }
      } catch (e) {}
      const text = (n.html || '').replace(/\\s+/g, ' ').slice(0, 90);
      const summary = (n.failureSummary || '').split('\\n').map((s) => s.trim()).filter(Boolean).slice(1, 2).join(' ').slice(0, 180);
      return { selector: String(n.target[0] || '').slice(0, 140), text, note: summary, rect };
    })
  }));
})()`;
  return page.evaluate(expr);
}

function toCheck(v) {
  const serious = v.impact === 'critical' || v.impact === 'serious';
  return {
    check: 'a11y:' + v.id,
    meta: {
      severity: serious ? 'medium' : 'low',
      group: 'Accessibility',
      perElement: false,
      verify: v.id === 'color-contrast',
      title: v.help.replace(/\.$/, ''),
      why: v.description.replace(/\.$/, '') + '. This affects people using screen readers, keyboards or low vision settings.',
      fix: (FIXES[v.id] || 'Follow the guidance for this rule.') + ' Rule details: ' + v.helpUrl
    }
  };
}

module.exports = { runAxe, toCheck };
