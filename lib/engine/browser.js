// Starts browsers. Prefers the Chrome or Edge already on the computer (no download needed),
// falls back to a Chromium downloaded by Playwright, and can download Chromium or WebKit
// (Safari's engine) on request.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { chromium, webkit } = require('playwright-core');

function unpacked(p) {
  // Inside a packaged Electron app, executables and files read by child processes live in app.asar.unpacked.
  return p.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
}

function playwrightCli() {
  return unpacked(path.join(path.dirname(require.resolve('playwright-core/package.json')), 'cli.js'));
}

function installed(type) {
  try {
    const exe = (type === 'webkit' ? webkit : chromium).executablePath();
    return !!exe && fs.existsSync(exe);
  } catch (e) {
    return false;
  }
}

async function launchChromium(pref) {
  const tried = [];
  const channels = [pref && pref !== 'auto' ? pref : null, 'chrome', 'msedge'].filter((c, i, a) => c && a.indexOf(c) === i);
  for (const channel of channels) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch (e) {
      tried.push(channel + ': ' + String(e.message).split('\n')[0]);
    }
  }
  if (installed('chromium')) {
    try {
      return await chromium.launch({ headless: true });
    } catch (e) {
      tried.push('downloaded chromium: ' + String(e.message).split('\n')[0]);
    }
  }
  const err = new Error('No browser found. Install Google Chrome or Microsoft Edge, or download Chromium from Settings > Browsers.\n' + tried.join('\n'));
  err.code = 'NO_BROWSER';
  throw err;
}

async function launchWebkit() {
  if (!installed('webkit')) {
    const err = new Error('The Safari engine (WebKit) is not installed. Download it from Settings > Browsers.');
    err.code = 'NO_WEBKIT';
    throw err;
  }
  return webkit.launch({ headless: true });
}

async function detect() {
  const out = { chrome: false, msedge: false, chromium: installed('chromium'), webkit: installed('webkit') };
  for (const channel of ['chrome', 'msedge']) {
    try {
      const b = await chromium.launch({ channel, headless: true });
      out[channel] = b.version();
      await b.close();
    } catch (e) { /* not installed */ }
  }
  return out;
}

// Downloads a browser with Playwright's own installer. Runs the installer with the current
// executable in Node mode, so it also works inside the packaged desktop app.
function install(type, onLine) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [playwrightCli(), 'install', type], {
      env: Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: '1' }),
      windowsHide: true
    });
    const relay = (buf) => String(buf).split(/\r?\n|\r/).map((l) => l.trim()).filter(Boolean).forEach((l) => onLine && onLine(l));
    child.stdout.on('data', relay);
    child.stderr.on('data', relay);
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(true) : reject(new Error('Browser download failed (exit code ' + code + ')'))));
  });
}

module.exports = { launchChromium, launchWebkit, detect, install, installed, unpacked };
