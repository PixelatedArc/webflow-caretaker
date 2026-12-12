'use strict';
// Where everything lives. The plugin folder (code) is replaced on every update, so all of the
// owner's data lives in a separate data folder that updates never touch:
//   Windows: %APPDATA%\Webflow Caretaker     macOS: ~/Library/Application Support/Webflow Caretaker
//   Linux:   ~/.config/Webflow Caretaker      Override with the CARETAKER_HOME environment variable.
const path = require('path');
const { dataDir } = require('./engine/settings');

const ROOT = path.join(__dirname, '..');
const HOME = dataDir();

module.exports = {
  ROOT,
  HOME,
  TEMPLATES: path.join(ROOT, 'templates'),
  JOBS_DIR: path.join(HOME, 'jobs'),
  SHOTS_DIR: path.join(HOME, 'shots'),
  REPORTS_DIR: path.join(HOME, 'reports'),
  CLIENTS_FILE: path.join(HOME, 'clients.json'),
  CONFIG_FILE: path.join(HOME, 'config.json'),
  CHECKS_FILE: path.join(HOME, 'checks.json'),
};
