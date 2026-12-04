const fs = require('fs');
const path = require('path');
const { app, clipboard, ClipboardItem, nativeImage, shell } = require('electron');

// A picture opened in the chat, copied or saved to Downloads: only one the
// window may show (cm-att://f/ from the attachments folder, cm-att://p/
// from his home or the temporary folders), and no other file.
const TYPES = /\.(png|jpe?g|gif|webp)$/i;

function wireImages({ cfg, log, handle }) {
  const attachDir = path.join(cfg.stateDir, 'attachments');
  const roots = [cfg.home, '/tmp', '/private/tmp', '/var/folders', '/private/var/folders'];
  const saved = new Set();

  function fileOf(url) {
    if (typeof url !== 'string' || url.length > 8192) return null;
    let u;
    let name;
    try {
      u = new URL(url);
      name = decodeURIComponent(u.pathname.replace(/^\/+/, ''));
    } catch {
      return null;
    }
    if (u.protocol !== 'cm-att:' || !name || name.includes('\0')) return null;
    let file;
    if (u.host === 'f') {
      if (name.includes('/') || name.startsWith('.')) return null;
      file = path.join(attachDir, name);
    } else if (u.host === 'p') {
      const s = name.replace(/^~(?=\/|$)/, cfg.home).replace(/(?::\d+){1,2}$/, '');
      if (!path.isAbsolute(s)) return null;
      file = path.normalize(s);
    } else return null;
    if (!TYPES.test(file)) return null;
    let real;
    try {
      real = fs.realpathSync(file);
      if (!fs.statSync(real).isFile() || fs.statSync(real).size > 30 * 1024 * 1024) return null;
      if (u.host === 'f') return path.dirname(real) === fs.realpathSync(attachDir) ? real : null;
    } catch {
      return null;
    }
    return roots.some((r) => real === r || real.startsWith(r + '/')) ? real : null;
  }

  handle('cm:image', async (what, arg) => {
    try {
      if (what === 'show') {
        if (typeof arg !== 'string' || !saved.has(arg)) return { ok: false, reason: 'Bad request.' };
        shell.showItemInFolder(arg);
        return { ok: true };
      }
      const file = fileOf(arg);
      if (!file) return { ok: false, reason: "That picture isn't there any more." };
      if (what === 'copy') {
        const img = nativeImage.createFromPath(file);
        if (img.isEmpty()) return { ok: false, reason: "Couldn't copy this kind of picture." };
        await clipboard.write([new ClipboardItem({ 'image/png': new Blob([img.toPNG()], { type: 'image/png' }) })]);
        log('image copied');
        return { ok: true };
      }
      if (what === 'save') {
        const dir = app.getPath('downloads');
        const ext = path.extname(file).toLowerCase();
        const base =
          path
            .basename(file, path.extname(file))
            .replace(/[^A-Za-z0-9._-]+/g, '-')
            .replace(/^[-.]+|-+$/g, '')
            .slice(0, 80) || 'picture';
        let out = path.join(dir, base + ext);
        for (let i = 2; fs.existsSync(out) && i < 1000; i++) out = path.join(dir, `${base}-${i}${ext}`);
        fs.copyFileSync(file, out, fs.constants.COPYFILE_EXCL);
        saved.add(out);
        log('image saved');
        return { ok: true, path: out };
      }
      return { ok: false, reason: 'Bad request.' };
    } catch (e) {
      return { ok: false, reason: `Couldn't do that: ${String((e && e.message) || e).slice(0, 120)}` };
    }
  });
}

module.exports = { wireImages };
