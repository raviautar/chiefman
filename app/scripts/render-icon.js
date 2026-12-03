// Run with Electron: renders build/icon.svg to build/icon-1024.png and
// build/icon.icns. A logo draft (build/icon-draft-*.svg) becomes the icon by
// copying it over icon.svg and running this again.
const { app, BrowserWindow } = require('electron');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

// What an .icns holds: each size by its name in the iconset folder.
const SIZES = {
  icon_16x16: 16,
  'icon_16x16@2x': 32,
  icon_32x32: 32,
  'icon_32x32@2x': 64,
  icon_128x128: 128,
  'icon_128x128@2x': 256,
  icon_256x256: 256,
  'icon_256x256@2x': 512,
  icon_512x512: 512,
  'icon_512x512@2x': 1024,
};

app.disableHardwareAcceleration();
app.dock && app.dock.hide();
app.whenReady().then(async () => {
  const root = path.join(__dirname, '..', 'build');
  const svg = fs.readFileSync(path.join(root, 'icon.svg'), 'utf8');
  const win = new BrowserWindow({ width: 1024, height: 1024, show: false, transparent: true, frame: false, webPreferences: { offscreen: true } });
  // Each size is drawn from the SVG at that size, so the small ones stay
  // crisp rather than shrunk.
  const draw = async (s) => {
    const page = `<html><head><style>body{margin:0;background:transparent}svg{display:block;width:${s}px;height:${s}px}</style></head><body>${svg}</body></html>`;
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(page));
    await new Promise((r) => setTimeout(r, 300));
    const img = await win.webContents.capturePage({ x: 0, y: 0, width: s, height: s });
    return img.resize({ width: s, height: s, quality: 'best' }).toPNG();
  };
  const set = fs.mkdtempSync(path.join(os.tmpdir(), 'chiefman-icon-'));
  const dir = path.join(set, 'icon.iconset');
  fs.mkdirSync(dir);
  const made = {};
  for (const [name, s] of Object.entries(SIZES)) {
    made[s] = made[s] || (await draw(s));
    fs.writeFileSync(path.join(dir, name + '.png'), made[s]);
  }
  fs.writeFileSync(path.join(root, 'icon-1024.png'), made[1024]);
  execFileSync('iconutil', ['-c', 'icns', '-o', path.join(root, 'icon.icns'), dir]);
  fs.rmSync(set, { recursive: true, force: true });
  app.quit();
});
