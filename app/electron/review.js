const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { Readable, pipeline } = require('stream');

// Feedback pins: reviewlution's comments API on 127.0.0.1, on a free port.
// Its address goes to <state>/review/api, so a terminal reads and answers the
// same comments: curl "$(cat <state>/review/api)/comments".
// The address carries a secret made at each start: a web page in a browser
// cannot guess it, so it cannot read the pins or their pictures.

const MAX_BODY = 260 * 1024 * 1024;
const PASS = ['content-type', 'range', 'user-agent'];

// The full name of the Mac account, for the pins he writes.
function fullName() {
  return new Promise((resolve) => {
    execFile('id', ['-F'], { timeout: 3000 }, (err, out) => {
      const name = !err && String(out).trim();
      resolve(name || os.userInfo().username);
    });
  });
}

async function startReview(stateDir, log) {
  const dir = path.join(stateDir, 'review');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const { createReviewHandler } = await import('reviewlution/server');
  const { fileStore } = await import('reviewlution/store/file');

  const secret = crypto.randomBytes(16).toString('hex');
  const server = http.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const base = `http://127.0.0.1:${server.address().port}/${secret}`;
  // The first path is the one put in picture and recording links; the
  // second is the one requests arrive on.
  const handler = createReviewHandler({
    store: fileStore(path.join(dir, 'comments.json')),
    basePath: [base, `/${secret}`],
    onEvent: (ev) => log('review', { source: ev.source, kind: ev.kind, status: ev.status, message: String(ev.message || '').slice(0, 200) }),
  });

  // Links saved by an earlier start point at its address; they are given
  // back with this one.
  const OLD = /^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{32}(?=\/(images|videos)\/)/;
  const here = (c) => {
    if (c && typeof c === 'object') {
      for (const k of ['images', 'videos']) if (Array.isArray(c[k])) c[k] = c[k].map((u) => (typeof u === 'string' ? u.replace(OLD, base) : u));
    }
    return c;
  };

  const cors = { 'access-control-allow-origin': '*' };
  async function serve(req, res) {
    const url = req.url || '/';
    if (url !== `/${secret}` && !url.startsWith(`/${secret}/`) && !url.startsWith(`/${secret}?`)) {
      res.writeHead(404);
      return res.end();
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        ...cors,
        'access-control-allow-methods': 'GET, POST, PATCH, DELETE',
        'access-control-allow-headers': 'content-type, range',
        'access-control-max-age': '600',
      });
      return res.end();
    }
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > MAX_BODY) {
        res.writeHead(413, cors);
        return res.end();
      }
      chunks.push(c);
    }
    const headers = new Headers();
    for (const h of PASS) if (typeof req.headers[h] === 'string') headers.set(h, req.headers[h]);
    const body = chunks.length && req.method !== 'GET' && req.method !== 'HEAD' ? Buffer.concat(chunks) : undefined;
    let r = await handler.handle(new Request(`http://127.0.0.1${url}`, { method: req.method, headers, body }));
    const out = { ...cors };
    r.headers.forEach((v, k) => (out[k] = v));
    if (/json/.test(r.headers.get('content-type') || '') && r.body) {
      const data = await r.json();
      const text = JSON.stringify(Array.isArray(data) ? data.map(here) : here(data));
      delete out['content-length'];
      res.writeHead(r.status, out);
      return res.end(text);
    }
    res.writeHead(r.status, out);
    if (!r.body || req.method === 'HEAD') return res.end();
    pipeline(Readable.fromWeb(r.body), res, () => {});
  }
  server.on('request', (req, res) => {
    serve(req, res).catch((e) => {
      log('review failed', String((e && e.message) || e).slice(0, 200));
      if (!res.headersSent) res.writeHead(500, cors);
      res.end();
    });
  });

  fs.writeFileSync(path.join(dir, 'api'), base + '\n', { mode: 0o600 });
  log('review', { port: server.address().port });
  return { api: base, author: await fullName() };
}

// The server starts with the app, so the comments can be read while the
// pins are off. The page asks for its address and his name; area capture
// and recording get the app's own page, never the screen.
function wireReview({ stateDir, log, handle, session, getWin }) {
  const ready = startReview(stateDir, log).catch((e) => {
    log('review not started', String((e && e.message) || e).slice(0, 200));
    return null;
  });
  handle('cm:review', async () => {
    const r = await ready;
    return r ? { api: r.api, author: r.author } : null;
  });
  session.setDisplayMediaRequestHandler((request, callback) => {
    const win = getWin();
    const main = win && !win.isDestroyed() ? win.webContents.mainFrame : null;
    const f = request.frame;
    const own = !!main && !!f && f.processId === main.processId && f.routingId === main.routingId;
    log('capture', { own });
    callback(own ? { video: f } : null);
  });
}

module.exports = { wireReview };
