const fs = require('fs');
const path = require('path');
const { mask } = require('./mask');
const { readBlocks } = require('./blocks');
const { MARK, unmark } = require('./mark');

// Dollars per million tokens: input, output, cache read; then the context
// window. Read on 2026-11-20 from the claude-api skill (its table is cached
// 2026-11-03). Cache writes cost 1.25x input for 5 minutes, 2x for 1 hour.
// Haiku 5.5 costs more on prompts over 100K tokens; that is not counted.
const PRICES = {
  'claude-fable-5-2': [8, 40, 0.2, 1e6],
  'claude-mythos-5-2': [8, 40, 0.2, 1e6],
  'claude-fable-5-1': [10, 50, 0.25, 1e6],
  'claude-mythos-5-1': [10, 50, 0.25, 1e6],
  'claude-fable-5': [10, 50, 1, 1e6],
  'claude-opus-5-5': [4, 20, 0.2, 1e6],
  'claude-opus-5': [5, 25, 0.5, 1e6],
  'claude-opus-4-8': [5, 25, 0.5, 1e6],
  'claude-opus-4-7': [5, 25, 0.5, 1e6],
  'claude-opus-4-6': [5, 25, 0.5, 1e6],
  'claude-sonnet-5-5': [2, 10, 0.1, 1e6],
  'claude-sonnet-5': [2, 10, 0.2, 1e6],
  'claude-sonnet-4-6': [3, 15, 0.3, 1e6],
  'claude-haiku-5-5': [0.1, 0.5, 0.01, 1e6],
  'claude-haiku-4-5': [1, 5, 0.1, 2e5],
};
const KEYS = Object.keys(PRICES).sort((a, b) => b.length - a.length);
const CHUNK = 16 * 1024 * 1024;

function price(model) {
  const k = KEYS.find((key) => typeof model === 'string' && model.startsWith(key));
  return k ? PRICES[k] : null;
}

function cost(model, u) {
  const p = price(model);
  if (!p || !u) return 0;
  const [inp, out, read] = p;
  const cc = u.cache_creation || {};
  const w5 = cc.ephemeral_5m_input_tokens;
  const w1 = cc.ephemeral_1h_input_tokens;
  const writes =
    w5 != null || w1 != null ? (w5 || 0) * inp * 1.25 + (w1 || 0) * inp * 2 : (u.cache_creation_input_tokens || 0) * inp * 1.25;
  return ((u.input_tokens || 0) * inp + (u.output_tokens || 0) * out + (u.cache_read_input_tokens || 0) * read + writes) / 1e6;
}

const MODEL_NAMES = { opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku', fable: 'Fable', mythos: 'Mythos' };

function modelName(id) {
  const m = /^claude-(opus|sonnet|haiku|fable|mythos)-(\d+)(?:-(\d{1,2}))?(?!\d)/.exec(id || '');
  if (!m) return null;
  return `${MODEL_NAMES[m[1]]} ${m[2]}${m[3] ? '.' + m[3] : ''}`;
}

function idFromName(name) {
  const m = /^(Opus|Sonnet|Haiku|Fable|Mythos) (\d+)(?:\.(\d+))?/i.exec(name || '');
  return m ? `claude-${m[1].toLowerCase()}-${m[2]}${m[3] ? '-' + m[3] : ''}` : null;
}

// A reply line as plain words: no list marks, no Markdown, no table rows.
function plainLine(l) {
  const s = l
    .replace(/^\s*(?:[-*+]|\d+[.)]|#{1,6}|>)\s+/, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*\*|__|`/g, '')
    .trim();
  return /^\|/.test(s) || !/[A-Za-z0-9]/.test(s) ? '' : s;
}

// The one line a box's sidebar row shows from its last reply: its first
// question when it asks him something, else its last line.
function sayLine(text, b) {
  if (b && b.asks) return mask(plainLine(b.asks[0].q)).slice(0, 160);
  const lines = String((b ? b.t : text) || '')
    .replace(/```[\s\S]*?(```|$)/g, '\n')
    .split('\n')
    .map(plainLine)
    .filter(Boolean);
  return mask(lines[lines.length - 1] || '').slice(0, 160);
}

// The cards of a reply that wait for him, each with the first words his
// sidebar row shows: its questions, its your-turn steps, its buttons.
function needsOf(b, line, at, msg) {
  if (!b) return [];
  const out = [];
  if (b.asks) out.push({ kind: 'asks', line, at, msg });
  for (const c of b.cards || []) {
    if (c.kind === 'turn') out.push({ kind: 'turn', line: mask(plainLine(c.steps[0].text)).slice(0, 160), at, msg });
    else if (c.kind === 'actions') out.push({ kind: 'actions', line: line || mask(c.buttons.join(' · ')).slice(0, 160), buttons: c.buttons, at, msg });
  }
  return out;
}

// The app's own words for a card's button (Chat.tsx, Blocks.tsx, Answers.tsx).
const CHECK_NOW = 'Check it again now and tell me where it stands.';
const YOU_DECIDE = 'You decide: take the option you think best, and go on.';
const DECIDE_TAIL = 'You decide: your recommended choice, else your best call. Then go on.';

// Which cards his message answers: a card's own button answers that card
// alone, answers by number the questions; any other message all of them.
function closes(text, needs) {
  const t = text.trim();
  if (t === CHECK_NOW || /^This failed: /.test(t)) return [];
  if (/^done(, not [\d, ]+)?$/i.test(t) || /chiefman typed |chiefman could not type |Do it for me: /i.test(t)) return ['turn'];
  if (t === YOU_DECIDE || needs.some((n) => n.kind === 'actions' && n.buttons.includes(t))) return ['actions'];
  const ls = t.split('\n').map((l) => l.trim()).filter(Boolean);
  if (ls.length && ls.every((l) => /^\d{1,2}[.)]\s+\S/.test(l) || l === DECIDE_TAIL)) return ['asks'];
  return null;
}

// Follows one session log and its subagent logs for what they cost, which
// model answered last, how full the context is, model or effort switches,
// the last line the box said, and the name a title block gives it.
class Usage {
  constructor(file) {
    this.file = file;
    this.files = new Map();
    this.msgs = new Map();
    this.last = null;
    this.seq = 0;
    this.modelSet = null;
    this.effortSet = null;
    this.said = null;
    this.title = null;
    this.busy = false;
    // The cards in replies to the app since his last message that still
    // wait for him; only such a reply has cards.
    this.needs = [];
    this.lastApp = false;
  }

  // The first card that waits for him in the newest reply that has one.
  get need() {
    const last = this.needs[this.needs.length - 1];
    if (!last) return null;
    const n = this.needs.find((x) => x.msg === last.msg);
    return { line: n.line, at: n.at };
  }

  // His message, as the log keeps it: it answers some cards or all.
  prompt(d) {
    if (d.type !== 'user' || d.isSidechain || d.isMeta || d.isCompactSummary || d.isVisibleInTranscriptOnly) return;
    const c = d.message && d.message.content;
    const raw = typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x) => x && x.type === 'text' && typeof x.text === 'string').map((x) => x.text).join('\n') : '';
    if (!raw.trim() || raw.includes('<task-notification>') || /^\s*(\[Request interrupted|<local-command-std|<bash-std|<system-reminder>|Caveat: )/.test(raw)) return;
    this.lastApp = raw.includes(MARK);
    if (!this.needs.length) return;
    const kinds = closes(unmark(raw).text, this.needs);
    const left = kinds ? this.needs.filter((n) => !kinds.includes(n.kind)) : [];
    if (left.length === this.needs.length) return;
    this.needs = left;
    this.seq++;
  }

  subDir() {
    return path.join(path.dirname(this.file), path.basename(this.file, '.jsonl'), 'subagents');
  }

  async poll() {
    if (this.busy) return false;
    this.busy = true;
    const before = this.seq;
    try {
      const list = [this.file];
      try {
        for (const f of fs.readdirSync(this.subDir())) if (f.endsWith('.jsonl')) list.push(path.join(this.subDir(), f));
      } catch {}
      for (const f of list) await this.read(f);
    } finally {
      this.busy = false;
    }
    return this.seq !== before;
  }

  async read(file) {
    let st = this.files.get(file);
    if (!st) {
      st = { offset: 0, rest: '', main: file === this.file };
      this.files.set(file, st);
    }
    let size;
    try {
      size = fs.statSync(file).size;
    } catch {
      return;
    }
    if (size < st.offset) {
      st.offset = 0;
      st.rest = '';
    }
    if (size === st.offset) return;
    const fd = fs.openSync(file, 'r');
    try {
      while (st.offset < size) {
        const len = Math.min(CHUNK, size - st.offset);
        const buf = Buffer.alloc(len);
        fs.readSync(fd, buf, 0, len, st.offset);
        st.offset += len;
        const lines = (st.rest + buf.toString('utf8')).split('\n');
        st.rest = lines.pop();
        for (const line of lines) this.line(line, st.main);
        if (st.offset < size) await new Promise((r) => setImmediate(r));
      }
    } finally {
      fs.closeSync(fd);
    }
  }

  line(line, main) {
    // The big request logs start with their type; message lines do not.
    if (line.startsWith('{"type":"') && !line.startsWith('{"type":"assistant"') && !line.startsWith('{"type":"system"') && !line.startsWith('{"type":"user"')) return;
    const assistant = line.includes('"usage"') && line.includes('"type":"assistant"');
    // Claude logs a command's output as a system line or, in newer versions,
    // as a user line holding <local-command-stdout>.
    const local = main && (line.includes('"local_command"') || line.includes('local-command-stdout'));
    if (!assistant && !local) {
      if (main && line.includes('"type":"user"') && !line.includes('"tool_result"')) {
        try {
          this.prompt(JSON.parse(line));
        } catch {}
      }
      return;
    }
    let d;
    try {
      d = JSON.parse(line);
    } catch {
      return;
    }
    const userOut = d.type === 'user' && d.message && typeof d.message.content === 'string' && d.message.content.includes('<local-command-stdout>');
    if ((d.type === 'system' && d.subtype === 'local_command') || userOut) {
      const c = userOut ? d.message.content : typeof d.content === 'string' ? d.content : '';
      const m = /Set model to `?([A-Za-z]+ [\d.]+)/.exec(c);
      if (m && idFromName(m[1])) {
        this.modelSet = { id: idFromName(m[1]), seq: ++this.seq, at: Date.parse(d.timestamp) || 0 };
      }
      const e = /Set effort level to (low|medium|high|xhigh|max)\b/.exec(c);
      if (e) this.effortSet = { effort: e[1], seq: ++this.seq, at: Date.parse(d.timestamp) || 0 };
      return;
    }
    const msg = d.type === 'assistant' && d.message;
    if (!msg || !msg.usage || !msg.id || !price(msg.model)) return;
    this.msgs.set(msg.id, { model: msg.model, u: msg.usage });
    this.seq++;
    if (main && !d.isSidechain) this.last = { model: msg.model, u: msg.usage, seq: this.seq, at: Date.parse(d.timestamp) || 0 };
    if (main && !d.isSidechain && Array.isArray(msg.content)) {
      const text = msg.content
        .filter((c) => c && c.type === 'text' && typeof c.text === 'string')
        .map((c) => c.text)
        .join('\n');
      const b = readBlocks(text);
      const line = text.trim() ? sayLine(text, b) : '';
      const at = Date.parse(d.timestamp) || 0;
      if (line) this.said = { line, at };
      if (this.lastApp) this.needs.push(...needsOf(b, line, at, msg.id));
      // The first name a reply gives itself in a title block.
      if (b && b.title && !this.title) this.title = b.title;
    }
  }

  get total() {
    let t = 0;
    for (const { model, u } of this.msgs.values()) t += cost(model, u);
    return t;
  }

  get model() {
    if (this.modelSet && (!this.last || this.modelSet.seq > this.last.seq)) return this.modelSet.id;
    return this.last ? this.last.model : null;
  }

  // Tokens the last answer read, and the model's window.
  get tokens() {
    if (!this.last) return null;
    const u = this.last.u;
    const p = price(this.last.model);
    const used = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
    return p ? { used, max: p[3] } : null;
  }

  get context() {
    const t = this.tokens;
    return t ? Math.min(1, t.used / t.max) : null;
  }
}

module.exports = { Usage, modelName, price, cost, PRICES };
