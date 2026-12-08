const fs = require('fs');
const path = require('path');
const { app, dialog } = require('electron');

// The settings page: how new boxes start and where. They live in
// <state>/config.json next to what config.js reads, and take effect at once
// on the live config, so the next box the app starts uses them. A box that
// already runs keeps what it started with.

// The mode a new box starts in, and the flag that starts it so.
const MODES = {
  bypass: '--dangerously-skip-permissions',
  acceptEdits: '--permission-mode acceptEdits',
  default: '--permission-mode default',
  plan: '--permission-mode plan',
};

// The flags hub.claudeCmd puts on every Claude the app starts.
function startFlags(cfg) {
  const mode = MODES[cfg.newMode] || MODES.bypass;
  // The setting in his own Claude settings would connect it without the flag.
  if (cfg.test) return `${mode} --settings '{"remoteControlAtStartup":false}'`;
  return cfg.newRemote === false ? mode : `${mode} --remote-control`;
}

function wireSettings({ cfg, handle, getWin, log }) {
  const file = path.join(cfg.stateDir, 'config.json');
  const read = () => {
    try {
      const d = JSON.parse(fs.readFileSync(file, 'utf8'));
      return d && typeof d === 'object' ? d : {};
    } catch {
      return {};
    }
  };
  const saved = read();
  if (MODES[saved.newMode]) cfg.newMode = saved.newMode;
  if (typeof saved.newRemote === 'boolean') cfg.newRemote = saved.newRemote;

  const write = (patch) => {
    const next = { ...read(), ...patch };
    fs.mkdirSync(cfg.stateDir, { recursive: true, mode: 0o700 });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
    fs.renameSync(tmp, file);
  };
  const tilde = (p) => (p.startsWith(cfg.home) ? '~' + p.slice(cfg.home.length) : p);
  const view = () => ({
    mode: MODES[cfg.newMode] ? cfg.newMode : 'bypass',
    remote: cfg.newRemote !== false,
    workdir: tilde(cfg.workdir),
    version: app.getVersion(),
  });

  // No key: what is set now. A key and a value: set it. The folder takes
  // the Mac's own folder picker.
  handle('cm:settings', async (key, value) => {
    if (key === 'mode' && MODES[value]) {
      cfg.newMode = value;
      write({ newMode: value });
    } else if (key === 'remote' && typeof value === 'boolean') {
      cfg.newRemote = value;
      write({ newRemote: value });
    } else if (key === 'workdir') {
      const win = getWin();
      const r = await dialog.showOpenDialog(win, {
        title: 'Working folder',
        message: 'New boxes start in this folder.',
        defaultPath: cfg.workdir,
        properties: ['openDirectory', 'createDirectory'],
      });
      const dir = !r.canceled && r.filePaths[0];
      if (dir && fs.existsSync(dir)) {
        cfg.workdir = dir;
        write({ workdir: tilde(dir) });
      }
    } else if (key != null) return { ...view(), error: 'Unknown setting.' };
    if (key != null) log('setting', { key });
    return view();
  });
}

module.exports = { wireSettings, startFlags };
