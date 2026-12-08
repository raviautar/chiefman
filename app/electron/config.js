const fs = require('fs');
const os = require('os');
const path = require('path');

const home = os.homedir();
const expand = (p) => (typeof p === 'string' ? p.replace(/^~(?=$|\/)/, home) : p);
const stateDir = expand(process.env.CHIEFMAN_STATE_DIR || '~/.chiefman');

// Settings live in <stateDir>/config.json, outside the code:
// { "workdir", "pluginDirs": [...], "tmuxSession", "model", "effort", "replyHook" }.
// Environment variables override it, for test runs.
function readConfig() {
  try {
    const d = JSON.parse(fs.readFileSync(path.join(stateDir, 'config.json'), 'utf8'));
    return d && typeof d === 'object' ? d : {};
  } catch {
    return {};
  }
}

// The plugin shipped with the app. The installed app carries it in its
// Resources folder; run from source, it is the folder that holds the app folder.
function shippedPlugin() {
  if (process.resourcesPath) {
    const packed = path.join(process.resourcesPath, 'plugin');
    if (fs.existsSync(path.join(packed, '.claude-plugin'))) return [packed];
  }
  const root = path.resolve(__dirname, '..', '..');
  return fs.existsSync(path.join(root, '.claude-plugin')) ? [root] : [];
}

const file = readConfig();
// Boxes start in ~/workspace, where the projects usually live, when it exists.
const defaultWorkdir = fs.existsSync(path.join(home, 'workspace')) ? '~/workspace' : '~';
const envDirs = process.env.CHIEFMAN_PLUGIN_DIRS ? process.env.CHIEFMAN_PLUGIN_DIRS.split(':') : null;
const dirs = (envDirs || (Array.isArray(file.pluginDirs) ? file.pluginDirs : shippedPlugin()))
  .map(expand)
  .filter((d) => typeof d === 'string' && d && fs.existsSync(d));

module.exports = {
  session: process.env.CHIEFMAN_TMUX_SESSION || file.tmuxSession || 'chief',
  workdir: expand(process.env.CHIEFMAN_WORKDIR || file.workdir || defaultWorkdir),
  stateDir,
  model: process.env.CHIEFMAN_MODEL || file.model || 'claude-opus-5-5',
  effort: process.env.CHIEFMAN_EFFORT || file.effort || 'xhigh',
  pluginDirs: dirs,
  // false: no hook in the user's Claude settings, and the app takes its own away.
  replyHook: process.env.CHIEFMAN_REPLY_HOOK !== '0' && file.replyHook !== false,
  claudeHome: path.join(home, '.claude'),
  devUrl: process.env.CHIEFMAN_DEV_URL || '',
  devHook: process.env.CHIEFMAN_DEV_HOOK || '',
  // A test copy: its boxes stay out of the account's session list and off the
  // names of real boxes.
  test: process.env.CHIEFMAN_TEST === '1' || !!process.env.CHIEFMAN_STATE_DIR,
  home,
};
