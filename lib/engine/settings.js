// Settings shared by the desktop app and the command line. Stored as JSON in the user's
// app-data folder, so reports and brand profiles survive app updates.
const fs = require('fs');
const os = require('os');
const path = require('path');

const APP_DIR_NAME = 'Webflow Caretaker';

function dataDir() {
  if (process.env.CARETAKER_HOME) return process.env.CARETAKER_HOME;
  const home = os.homedir();
  if (process.platform === 'win32') return path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), APP_DIR_NAME);
  if (process.platform === 'darwin') return path.join(home, 'Library', 'Application Support', APP_DIR_NAME);
  return path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), APP_DIR_NAME);
}

function defaultReportsDir() {
  return path.join(os.homedir(), 'Documents', 'Breakpoint QA Reports');
}

const DEFAULT_VIEWPORTS = [
  { width: 1440, height: 900, label: 'Desktop' },
  { width: 1920, height: 1080, label: 'Large desktop' },
  { width: 1280, height: 800, label: 'Small desktop' },
  { width: 991, height: 1024, label: 'Tablet' },
  { width: 767, height: 1024, label: 'Mobile landscape' },
  { width: 478, height: 850, label: 'Mobile portrait (large)' },
  { width: 375, height: 812, label: 'Mobile portrait (phone)' }
];

const DEFAULT_WEBKIT_VIEWPORTS = [
  { width: 1440, height: 900, label: 'Safari desktop' },
  { width: 390, height: 844, label: 'iPhone' }
];

const UNBRANDED = {
  id: 'unbranded',
  label: 'Unbranded',
  name: '',
  tagline: '',
  logo: '',
  accent: '#635bff',
  ctaHeading: '',
  ctaText: '',
  ctaLinkLabel: '',
  ctaUrl: '',
  tiers: []
};

function defaults() {
  return {
    schema: 1,
    onboarded: false,
    reportsDir: defaultReportsDir(),
    activeBrandId: 'unbranded',
    brands: [Object.assign({}, UNBRANDED)],
    scan: { maxPages: 5, links: true, pdf: true, webkit: false, cookies: true, menu: true, a11y: true },
    viewports: DEFAULT_VIEWPORTS,
    webkitViewports: DEFAULT_WEBKIT_VIEWPORTS,
    browserChannel: 'auto',
    ai: { enabled: false, model: 'claude-opus-5-5', apiKeyEnc: '' },
    monitors: [],
    app: { startAtLogin: false, closeToTray: true, autoUpdate: true, reducedMotion: false }
  };
}

function settingsFile() {
  return path.join(dataDir(), 'settings.json');
}

function merge(base, over) {
  if (Array.isArray(base) || Array.isArray(over)) return over === undefined ? base : over;
  if (base && typeof base === 'object' && over && typeof over === 'object') {
    const out = Object.assign({}, base);
    for (const k of Object.keys(over)) out[k] = merge(base[k], over[k]);
    return out;
  }
  return over === undefined ? base : over;
}

function load() {
  let saved = {};
  try {
    saved = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
  } catch (e) { /* first run or unreadable: fall back to defaults */ }
  const s = merge(defaults(), saved);
  if (!s.brands.length) s.brands = [Object.assign({}, UNBRANDED)];
  if (!s.brands.find((b) => b.id === s.activeBrandId)) s.activeBrandId = s.brands[0].id;
  return s;
}

function save(s) {
  fs.mkdirSync(dataDir(), { recursive: true });
  const tmp = settingsFile() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(s, null, 2));
  fs.renameSync(tmp, settingsFile());
  return s;
}

function brandById(s, id) {
  return s.brands.find((b) => b.id === id) || s.brands.find((b) => b.id === s.activeBrandId) || UNBRANDED;
}

module.exports = { dataDir, defaultReportsDir, defaults, load, save, brandById, DEFAULT_VIEWPORTS, DEFAULT_WEBKIT_VIEWPORTS, UNBRANDED };
