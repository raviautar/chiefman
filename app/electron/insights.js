const fs = require('fs');
const path = require('path');
const { app, clipboard, ClipboardItem, shell } = require('electron');
const { cost } = require('./usage');
const { builtIns, slashList } = require('./commands');

// Insights: what his boxes did, counted on this Mac from the boxes' own
// session logs: the logs in the working folder (New Box resumes from there)
// and in each box's folder, the same files a box's row already reads.
// Nothing is sent anywhere. The counts are kept in the state folder, so a
// log Claude Code clears away later still counts; a log that grew is read
// on from where the last count stopped.

// 2: built-in commands, the app's own words and test words no longer count.
const VERSION = 2;
// Twenty weeks: the streak grid.
const SPAN = 140;
const DAY = 86400000;
// A longer pause between two steps of a box is not work.
const GAP = 10 * 60000;
// The week, day by day: working spells are kept for the last eight days, and
// two spells less than half an hour apart show as one.
const SPELL_DAYS = 8;
const SPELL_JOIN = 30 * 60000;
const CHUNK = 8 * 1024 * 1024;
const MARK = '[sent from chiefman]';
const LOG = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jsonl$/i;
const SUB = /^[\w.-]{1,120}\.jsonl$/;
const USAGE = Buffer.from('"usage":');
// He handed the choice back.
const DECIDE = /(^|\n)\s*(you decide|your call|you pick|you choose|up to you|idc\b|do it for me)/i;
const NOT_PROMPT = /^\s*(\[Request interrupted|<local-command-std|<bash-std|<system-reminder>|<task-notification>|Caveat: )/;
const COMMAND = /<command-name>\s*\/?([^<\s]+)\s*<\/command-name>/;
// Claude Code's own commands and the skills that come with it are not his:
// the "/" list's built-ins, and the ones it does not list.
const BUILTIN = new Set([
  ...builtIns().map((c) => c.name),
  ...`model effort clear compact rename remote-control resume status cost config help login logout mcp memory permissions plugin plugins
agents hooks init exit quit context usage doctor bug vim terminal-setup ide add-dir export release-notes upgrade statusline output-style
todos rewind fast privacy-settings sandbox theme tasks bashes feedback keybindings copy focus teleport reload-plugins skills review
pr-comments security-review code-review install-github-app install-slack-app migrate-installer btw insights extra-usage passes stickers
mobile desktop chrome remote-env web-setup plan loop schedule simplify batch debug claude-api keybindings-help update-config
fewer-permission-prompts`.split(/\s+/),
]);
// His own skills and commands, by name: what "/" lists in his folders,
// read once per count. Empty when none could be read.
let MINE = new Set();

// What a message asks for, by its words; the first kind wins a tie, so
// "fix the build" is a fix. A message with none of these words keeps the
// kind of the one before it in that box ("yes, go on").
const KINDS = [
  ['fix', /\b(fix\w*|bugs?|broken|breaks?|errors?|fail\w*|crash\w*|regress\w*|wrong|flak\w*)\b/gi],
  ['review', /\b(review\w*|prs?|pull requests?|critique\w*|feedback)\b/gi],
  ['research', /\b(research\w*|investigat\w*|look into|find out|why|explain\w*|compare|explor\w*|understand|search\w*)\b/gi],
  ['write', /\b(write|writing|written|draft\w*|docs?|spec|message|reply|email|tickets?|notes?|summar\w+|reports?|readme)\b/gi],
  ['run', /\b(run|deploy\w*|release\w*|restart\w*|install\w*|merge\w*|ship\w*|push\w*|rebase|migrat\w*|upgrad\w*|monitor\w*)\b/gi],
  ['build', /\b(build\w*|add|adds|implement\w*|create\w*|make|feature\w*|design\w*|refactor\w*|redesign\w*)\b/gi],
];

const STOP = new Set(
  `the a an and or but if then than that this these those there here it its is are was were be been being am do does did done doing have has had having
i me my mine you your yours we us our they them their he she him her his hers to of in on at by for with from up down out over under again once about
into through during before after above below off so too very can could should would will shall may might must not no nor only own same such both each
few more most other some any all what which who whom whose when where why how just also now new one two get got go going make made like want need
please let lets ok okay yes yeah sure thanks thank see use using used way thing things something really still even well back first last next time
look sent chiefman because while without onto per via etc i'm don't can't it'll that's there's what's let's you're we're they're i've you've isn't
aren't doesn't didn't won't wouldn't shouldn't couldn't it's im dont cant thats ill youre then them every one's same yet much many lot bit sure
actually maybe perhaps think know knew mean means meant said says tell told give gave take took keep kept put show shows shown seem seems
stuff anything everything nothing someone anyone everyone else around always never ever already right left kind sort part bunch whole
able done gonna wanna gotta alright cool nice great good fine fair hmm uh um oh hey hi thing's here's where's who's they'll we'll you'll
i'd you'd we'd they'd he's she's we've they've hasn't haven't wasn't weren't line lines word words reply replies short long text one's`.split(/\s+/),
);
// Words of the app's tests and of tests in general: none is his.
const TESTY = new Set(
  `test tests tested testing tester testers dummy sample samples example examples foo bar baz qux quux lorem ipsum dolor amet hello world
quick brown lazy jumps jumped fox dog apple apples banana bananas pear pears cherry cherries grape grapes orange fruit fruits colour color
colours colors red green blue yellow purple ping pong asdf qwerty scratch tools`.split(/\s+/),
);
// A message that is a test of the app ("App test only. Use no tools. Reply
// with …"): its words do not count.
const TEST_MSG = /\b(app[ -]test|test only|use no tools)\b/i;
// What the app's own buttons send for him: never his words.
const APP_SAID = [
  /you decide: take the option you think best, and go on\./gi,
  /do it for me:[^\n]*?or find a way that does not need me\./gi,
  /check it again now and tell me where it stands\./gi,
  /^\s*done(, not [\d, and]+)?\s*$/gim,
];

const pad = (n) => String(n).padStart(2, '0');
function dayKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// sp: counted with working spells.
function blank(sid, sub) {
  return { sid, sub: !!sub, sp: 1, size: 0, mtime: 0, off: 0, lastT: 0, ids: [], ask: 0, tools: {}, kind: null, name: null, days: {}, words: {}, skills: {}, hrs: sub ? null : new Array(168).fill(0), last: 0 };
}

function dayOf(rec, t) {
  const k = dayKey(t);
  return rec.days[k] || (rec.days[k] = { w: 0, c: 0, a: 0, d: 0, m: 0 });
}

function textOf(c) {
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map((x) => (x && typeof x.text === 'string' ? x.text : '')).join('\n');
  return '';
}

function kindOf(text) {
  let best = null;
  let most = 0;
  for (const [kind, re] of KINDS) {
    const n = (text.match(re) || []).length;
    if (n > most) {
      best = kind;
      most = n;
    }
  }
  return best;
}

// His own words: no code, links, paths, quoted replies or tags.
function wordsOf(text) {
  const plain = text
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/<([a-z_-]+)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .split('\n')
    .filter((l) => !/^\s*>/.test(l))
    .join('\n')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\S*[/\\@]\S*/g, ' ')
    .toLowerCase()
    .replace(/’/g, "'");
  return (plain.match(/[a-z][a-z'-]*[a-z]/g) || []).filter((w) => w.length >= 4 && w.length <= 20 && !STOP.has(w) && !TESTY.has(w));
}

// A skill named with its plugin ("tools:status") is his. A bare name counts
// only when it is no built-in and, once his own are known, one of his.
function skill(rec, name) {
  const raw = String(name).trim().replace(/^\//, '');
  const at = raw.lastIndexOf(':');
  const s = raw.slice(at + 1).slice(0, 40);
  if (!s || !/^[\w.-]+$/.test(s)) return;
  if (at < 0 && (BUILTIN.has(s) || (MINE.size > 0 && !MINE.has(s)))) return;
  rec.skills[s] = (rec.skills[s] || 0) + 1;
}

// His own skills and commands in the folders his boxes run in: the "/"
// list's own source, without Claude Code's built-ins.
function mineIn(cfg, cwds) {
  const out = new Set();
  const dirs = Array.isArray(cfg.pluginDirs) ? cfg.pluginDirs : [];
  for (const cwd of cwds) {
    try {
      for (const c of slashList(cfg.claudeHome, cwd, dirs.join(' '), dirs)) if (c.kind !== 'built-in') out.add(String(c.name).split(':').pop());
    } catch {}
  }
  return out;
}

function seenId(rec, id) {
  if (rec.ids.includes(id)) return true;
  rec.ids.push(id);
  if (rec.ids.length > 40) rec.ids.shift();
  return false;
}

// The time from one step of a box to its next counts as work, unless it
// waited longer than GAP; the wait for his message never counts.
// Each stretch of work is also kept as a spell, from its first step to its
// last, on the day its time counts for; with no message that day, the day
// keeps the kind of work the box was last asked for.
function work(rec, t) {
  if (rec.lastT && t > rec.lastT && t - rec.lastT <= GAP) {
    const x = dayOf(rec, t);
    x.w += t - rec.lastT;
    const s = x.s || (x.s = []);
    const l = s[s.length - 1];
    if (l && rec.lastT <= l[1]) l[1] = Math.max(l[1], t);
    else if (s.length < 200) s.push([rec.lastT, t]);
    if (!x.j && rec.kind) x.j = rec.kind;
  }
  if (t > rec.lastT) rec.lastT = t;
  if (t > rec.last) rec.last = t;
}

function prompt(rec, t, raw) {
  if (t > rec.lastT) rec.lastT = t;
  if (t > rec.last) rec.last = t;
  const x = dayOf(rec, t);
  x.m++;
  const at = new Date(t);
  rec.hrs[at.getDay() * 24 + at.getHours()]++;
  const cmd = COMMAND.exec(raw);
  if (cmd) return skill(rec, cmd[1]);
  const text = raw.split(MARK).join('').trim();
  // His first message after a reply with questions answers them.
  if (rec.ask) {
    rec.ask = 0;
    x.a++;
    if (DECIDE.test(text)) x.d++;
  }
  if (text.startsWith('<') || TEST_MSG.test(text)) return;
  const kind = kindOf(text) || rec.kind;
  if (kind) {
    rec.kind = kind;
    const k = x.k || (x.k = {});
    k[kind] = (k[kind] || 0) + 1;
  }
  const his = APP_SAID.reduce((s, re) => s.replace(re, ' '), text);
  for (const w of wordsOf(his)) rec.words[w] = (rec.words[w] || 0) + 1;
}

function onMain(rec, d) {
  if (!d || typeof d !== 'object') return;
  if (d.type === 'custom-title' && typeof d.customTitle === 'string') {
    rec.name = d.customTitle.slice(0, 64);
    return;
  }
  if (d.type !== 'user' && d.type !== 'assistant') return;
  const t = Date.parse(d.timestamp) || 0;
  if (!t) return;
  const msg = d.message || {};
  const content = msg.content;
  if (d.type === 'assistant') {
    if (msg.usage && msg.id && !seenId(rec, msg.id)) {
      const c = cost(msg.model, msg.usage);
      if (c) dayOf(rec, t).c += c;
    }
    if (d.isSidechain) return;
    work(rec, t);
    if (!Array.isArray(content)) return;
    for (const c of content) {
      if (!c) continue;
      if (c.type === 'tool_use') {
        if ((c.name === 'AskUserQuestion' || c.name === 'ExitPlanMode') && typeof c.id === 'string') rec.tools[c.id] = 1;
        else if (c.name === 'Skill' && c.input && typeof c.input.skill === 'string') skill(rec, c.input.skill);
      } else if (c.type === 'text' && typeof c.text === 'string' && /^[ \t]*```questions\b/im.test(c.text)) rec.ask = 1;
    }
    return;
  }
  if (d.isSidechain) return;
  if (Array.isArray(content) && content.some((c) => c && c.type === 'tool_result')) {
    work(rec, t);
    for (const c of content) {
      if (!c || c.type !== 'tool_result' || !rec.tools[c.tool_use_id]) continue;
      delete rec.tools[c.tool_use_id];
      if (c.is_error) continue;
      const x = dayOf(rec, t);
      x.a++;
      if (DECIDE.test(textOf(c.content))) x.d++;
    }
    return;
  }
  if (d.isMeta || d.isCompactSummary || d.isVisibleInTranscriptOnly) return;
  const raw = typeof content === 'string' ? content : Array.isArray(content) ? content.filter((c) => c && c.type === 'text' && typeof c.text === 'string').map((c) => c.text).join('\n') : '';
  if (!raw.trim() || raw.includes('<task-notification>') || NOT_PROMPT.test(raw)) {
    if (t > rec.lastT) rec.lastT = t;
    return;
  }
  prompt(rec, t, raw);
}

// An agent's log: only what it cost.
function onSub(rec, d) {
  const msg = d && d.type === 'assistant' && d.message;
  if (!msg || !msg.usage || !msg.id || seenId(rec, msg.id)) return;
  const t = Date.parse(d.timestamp) || 0;
  const c = t ? cost(msg.model, msg.usage) : 0;
  if (c) dayOf(rec, t).c += c;
  if (t > rec.last) rec.last = t;
}

function parse(s) {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

function lines(buf, rec) {
  if (rec.sub) {
    // Only the lines with a usage are read in an agent's log.
    let from = 0;
    for (let i = buf.indexOf(USAGE, from); i >= 0; i = buf.indexOf(USAGE, from)) {
      const s = buf.lastIndexOf(0x0a, i) + 1;
      let e = buf.indexOf(0x0a, i);
      if (e < 0) e = buf.length;
      onSub(rec, parse(buf.toString('utf8', s, e)));
      from = e + 1;
    }
    return;
  }
  let s = 0;
  while (s < buf.length) {
    let e = buf.indexOf(0x0a, s);
    if (e < 0) e = buf.length;
    if (e - s > 2) onMain(rec, parse(buf.toString('utf8', s, e)));
    s = e + 1;
  }
}

class Reader {
  constructor({ cfg, log, emit }) {
    this.cfg = cfg;
    this.log = log || (() => {});
    this.emit = emit || (() => {});
    this.file = path.join(cfg.stateDir, 'insights.json');
    this.cache = null;
    this.running = null;
    this.doneAt = 0;
    this.saved = new Set();
  }

  load() {
    if (this.cache) return this.cache;
    try {
      const d = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (d && d.v === VERSION && d.files && typeof d.files === 'object') return (this.cache = d);
    } catch {}
    return (this.cache = { v: VERSION, files: {}, profile: null });
  }

  save() {
    // Each log keeps its 300 most sent words, and the last few answer ids
    // that tell a split answer from a new one.
    const now = new Date();
    const spellsFrom = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - SPELL_DAYS, 12).getTime());
    for (const r of Object.values(this.cache.files)) {
      const w = Object.entries(r.words || {});
      if (w.length > 300) r.words = Object.fromEntries(w.sort((a, b) => b[1] - a[1]).slice(0, 300));
      if (r.ids && r.ids.length > 8) r.ids = r.ids.slice(-8);
      for (const [k, x] of Object.entries(r.days || {})) if (x.s && k < spellsFrom) delete x.s;
    }
    try {
      fs.mkdirSync(this.cfg.stateDir, { recursive: true, mode: 0o700 });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.cache), { mode: 0o600 });
      fs.renameSync(tmp, this.file);
    } catch (e) {
      this.log('insights not saved', String((e && e.message) || e));
    }
  }

  state() {
    try {
      const d = JSON.parse(fs.readFileSync(path.join(this.cfg.stateDir, 'state.json'), 'utf8'));
      return d && typeof d === 'object' ? d : {};
    } catch {
      return {};
    }
  }

  // Box names by session: chiefman's own record of its boxes.
  names(st) {
    const out = new Map();
    for (const b of [...(Array.isArray(st.removed) ? st.removed : [])]) if (b && b.id && b.name) out.set(b.id, b.name);
    for (const b of [...(Array.isArray(st.ended) ? st.ended : []), ...(Array.isArray(st.boxes) ? st.boxes : [])]) if (b && b.sessionId && b.name) out.set(b.sessionId, b.name);
    return out;
  }

  dirs(st) {
    const out = new Set();
    const add = (cwd) => typeof cwd === 'string' && cwd && out.add(path.join(this.cfg.claudeHome, 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-')));
    add(this.cfg.workdir);
    for (const b of [...(Array.isArray(st.boxes) ? st.boxes : []), ...(Array.isArray(st.ended) ? st.ended : [])]) add(b && b.cwd);
    return [...out];
  }

  // Every log written to in the last twenty weeks, the newest first.
  async list(st) {
    const since = Date.now() - SPAN * DAY;
    const found = [];
    const look = async (file, sid, sub) => {
      try {
        const s = await fs.promises.stat(file);
        if (s.isFile() && s.mtimeMs >= since) found.push({ file, sid, sub, size: s.size, mtime: s.mtimeMs });
      } catch {}
    };
    for (const dir of this.dirs(st)) {
      let names = [];
      try {
        names = await fs.promises.readdir(dir);
      } catch {
        continue;
      }
      for (const n of names) {
        if (!LOG.test(n)) continue;
        const sid = n.slice(0, -6);
        await look(path.join(dir, n), sid, false);
        let subs = [];
        try {
          subs = await fs.promises.readdir(path.join(dir, sid, 'subagents'));
        } catch {}
        for (const s of subs) if (SUB.test(s)) await look(path.join(dir, sid, 'subagents', s), sid, true);
      }
    }
    return found.sort((a, b) => b.mtime - a.mtime);
  }

  async read(f, rec, tick) {
    if (f.size === rec.off) return;
    const fh = await fs.promises.open(f.file, 'r');
    try {
      let pos = rec.off;
      let carry = null;
      while (pos < f.size) {
        const want = Math.min(CHUNK, f.size - pos);
        const buf = Buffer.alloc(want);
        const { bytesRead } = await fh.read(buf, 0, want, pos);
        if (!bytesRead) break;
        pos += bytesRead;
        tick(bytesRead);
        const all = carry ? Buffer.concat([carry, buf.subarray(0, bytesRead)]) : buf.subarray(0, bytesRead);
        const end = all.lastIndexOf(0x0a);
        if (end < 0) {
          carry = all;
          // A line this long is no message: it is passed over.
          if (carry.length > 64 * 1024 * 1024) {
            carry = null;
            rec.off = pos;
          }
          continue;
        }
        lines(all.subarray(0, end + 1), rec);
        carry = all.subarray(end + 1);
        rec.off = pos - carry.length;
        await new Promise((r) => setImmediate(r));
      }
    } finally {
      await fh.close();
    }
  }

  async count() {
    const cache = this.load();
    const st = this.state();
    const cwds = new Set([this.cfg.workdir]);
    for (const b of [...(Array.isArray(st.boxes) ? st.boxes : []), ...(Array.isArray(st.ended) ? st.ended : [])]) if (b && typeof b.cwd === 'string' && b.cwd) cwds.add(b.cwd);
    MINE = mineIn(this.cfg, cwds);
    const found = await this.list(st);
    // A box's log of the last week counted before spells were kept is
    // counted again, for the week day by day.
    const spellsSince = Date.now() - SPELL_DAYS * DAY;
    const respell = (f, r) => !r.sp && !f.sub && f.mtime >= spellsSince;
    const todo = found.filter((f) => {
      const r = cache.files[f.file];
      return !r || r.off !== f.size || respell(f, r);
    });
    // A log that got shorter was written anew: it is counted again.
    for (const f of todo) {
      const r = cache.files[f.file];
      if (!r || f.size < r.off || r.v !== VERSION || respell(f, r)) cache.files[f.file] = Object.assign(blank(f.sid, f.sub), { v: VERSION });
    }
    const total = todo.reduce((n, f) => n + f.size - cache.files[f.file].off, 0);
    let done = 0;
    let shown = 0;
    const tick = (n) => {
      done += n;
      const now = Date.now();
      if (total > 64 * 1024 * 1024 && now - shown > 250) {
        shown = now;
        this.emit({ type: 'insights-progress', done, total });
      }
    };
    const started = Date.now();
    for (const f of todo) {
      const rec = cache.files[f.file];
      try {
        await this.read(f, rec, tick);
        rec.size = f.size;
        rec.mtime = f.mtime;
      } catch (e) {
        this.log('insights skipped a log', String((e && e.message) || e).slice(0, 120));
      }
    }
    // Counts older than twenty weeks go.
    const old = Date.now() - SPAN * DAY;
    for (const [k, r] of Object.entries(cache.files)) if ((r.last || r.mtime || 0) < old) delete cache.files[k];
    const data = this.summary(st);
    this.save();
    this.log('insights counted', { logs: found.length, read: todo.length, mb: Math.round(total / 1048576), ms: Date.now() - started });
    return data;
  }

  refresh() {
    if (this.running) return this.running;
    this.running = this.count()
      .then((data) => {
        this.doneAt = Date.now();
        this.emit({ type: 'insights', data });
        return data;
      })
      .catch((e) => {
        this.log('insights failed', String((e && e.message) || e).slice(0, 200));
        this.emit({ type: 'insights', data: null, failed: true });
        return null;
      })
      .finally(() => {
        this.running = null;
      });
    return this.running;
  }

  // What the page draws: a line per day for the last twenty weeks, oldest
  // first, and what the boxes did over the last four.
  summary(st) {
    const cache = this.load();
    const names = this.names(st || this.state());
    const now = new Date();
    const keys = [];
    for (let i = SPAN - 1; i >= 0; i--) keys.push(dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i, 12).getTime()));
    const at = new Map(keys.map((k, i) => [k, i]));
    const days = keys.map(() => ({ w: 0, c: 0, a: 0, d: 0, m: 0, b: 0 }));
    const boxDays = keys.map(() => new Set());
    const kinds = {};
    const kinds7 = {};
    const words = {};
    const skills = {};
    const hrs = new Array(168).fill(0);
    const busy = {};
    // Each box's work in the last eight weeks, a week per slot.
    const busyWeeks = {};
    let messages = 0;
    let first = null;
    for (const r of Object.values(cache.files)) {
      const box = r.sub ? null : names.get(r.sid) || r.name || null;
      for (const [k, x] of Object.entries(r.days || {})) {
        if (!r.sub) messages += x.m || 0;
        const i = at.get(k);
        if (i == null) continue;
        const o = days[i];
        o.w += x.w || 0;
        o.c += x.c || 0;
        o.a += x.a || 0;
        o.d += x.d || 0;
        o.m += x.m || 0;
        if (r.sub) continue;
        if (x.w > 0 || x.m > 0) {
          boxDays[i].add(box || r.sid);
          if (first == null || i < first) first = i;
        }
        if (i >= SPAN - 28) {
          for (const [kind, n] of Object.entries(x.k || {})) kinds[kind] = (kinds[kind] || 0) + n;
          if (box && x.w) busy[box] = (busy[box] || 0) + x.w;
        }
        if (box && x.w && i >= SPAN - 56) {
          const weeks = busyWeeks[box] || (busyWeeks[box] = new Array(8).fill(0));
          weeks[Math.floor((i - (SPAN - 56)) / 7)] += x.w;
        }
        if (i >= SPAN - 7) for (const [kind, n] of Object.entries(x.k || {})) kinds7[kind] = (kinds7[kind] || 0) + n;
      }
      if (r.sub) continue;
      for (const [w, n] of Object.entries(r.words || {})) words[w] = (words[w] || 0) + n;
      for (const [s, n] of Object.entries(r.skills || {})) skills[s] = (skills[s] || 0) + n;
      if (Array.isArray(r.hrs)) r.hrs.forEach((n, i) => (hrs[i] += n || 0));
    }
    days.forEach((d, i) => {
      d.b = boxDays[i].size;
      d.w = Math.round((d.w / 3600000) * 100) / 100;
      d.c = Math.round(d.c * 100) / 100;
    });
    const week = new Set();
    for (const s of boxDays.slice(-7)) for (const b of s) week.add(b);
    const top = (o, n) =>
      Object.entries(o)
        .sort((a, b) => b[1] - a[1])
        .slice(0, n);
    let peak = null;
    hrs.forEach((n, i) => {
      if (n > 0 && (!peak || n > peak.n)) peak = { dow: Math.floor(i / 24), hour: i % 24, n };
    });
    // The hours round his peak, five before it to two after: its small chart.
    if (peak) peak.near = [-5, -4, -3, -2, -1, 0, 1, 2].map((k) => hrs[(peak.dow * 24 + peak.hour + k + 168) % 168]);
    const hoursOf = (ms) => Math.round((ms / 3600000) * 10) / 10;
    const nightShare = hrs.reduce((t, n, i) => t + (i % 24 >= 22 || i % 24 < 4 ? n : 0), 0) / Math.max(1, hrs.reduce((t, n) => t + n, 0));
    const [busiestName, busiestMs] = top(busy, 1)[0] || [];
    const data = {
      today: keys[keys.length - 1],
      days,
      first: first == null ? null : keys[first],
      boxes7: week.size,
      kinds,
      kinds7,
      words: top(words, 10),
      skills: top(skills, 8),
      peak,
      busiest: busiestName ? { name: busiestName, hours: hoursOf(busiestMs), weeks: (busyWeeks[busiestName] || []).map(hoursOf) } : null,
      messages,
      week: this.week(keys.slice(-7), names),
    };
    data.profile = this.profile(data, nightShare);
    return data;
  }

  // The last seven days, the newest first, each with its jobs: a box's work
  // on that day, with its agents' cost, its kind, its time and its working
  // spells. Days with no work are left out. Only his own screen shows this;
  // box names never go on a share card.
  week(keys, names) {
    const cache = this.load();
    const out = [];
    for (const k of [...keys].reverse()) {
      const jobs = new Map();
      for (const r of Object.values(cache.files)) {
        const x = r.days && r.days[k];
        if (!x) continue;
        let j = jobs.get(r.sid);
        if (!j) jobs.set(r.sid, (j = { name: names.get(r.sid) || null, k: {}, fall: null, w: 0, c: 0, m: 0, s: [] }));
        j.c += x.c || 0;
        if (r.sub) continue;
        if (!j.name && r.name) j.name = r.name;
        j.w += x.w || 0;
        j.m += x.m || 0;
        for (const [kind, n] of Object.entries(x.k || {})) j.k[kind] = (j.k[kind] || 0) + n;
        if (!j.fall && x.j) j.fall = x.j;
        if (Array.isArray(x.s)) j.s.push(...x.s.filter((p) => Array.isArray(p) && p[1] >= p[0]));
      }
      const list = [];
      for (const j of jobs.values()) {
        if (!j.w && !j.m && j.c < 0.005) continue;
        const spells = [];
        for (const [a, b] of j.s.sort((p, q) => p[0] - q[0])) {
          const l = spells[spells.length - 1];
          if (l && a - l[1] < SPELL_JOIN) l[1] = Math.max(l[1], b);
          else spells.push([a, b]);
        }
        const top = Object.entries(j.k).sort((p, q) => q[1] - p[1])[0];
        list.push({ name: j.name, kind: (top && top[0]) || j.fall || null, min: Math.round(j.w / 60000), c: Math.round(j.c * 100) / 100, spells, w: j.w });
      }
      if (!list.length) continue;
      // The latest work first, as the days are.
      const end = (j) => (j.spells.length ? j.spells[j.spells.length - 1][1] : 0);
      list.sort((p, q) => end(q) - end(p));
      const w = list.reduce((t, j) => t + j.w, 0);
      out.push({
        day: k,
        min: Math.round(w / 60000),
        c: Math.round(list.reduce((t, j) => t + j.c, 0) * 100) / 100,
        jobs: list.map(({ w: _w, ...j }) => j),
      });
    }
    return out;
  }

  // His profile's name is made again each 50 messages, so it does not change
  // under him every day.
  profile(data, nightShare) {
    const cache = this.load();
    const p = cache.profile;
    const every = 50;
    if (!p || (!p.name && data.messages >= 20) || data.messages >= p.m + every) {
      cache.profile = { name: nameFor(data, nightShare), at: Date.now(), m: data.messages };
    }
    const q = cache.profile;
    if (!q.name) return { name: null, at: q.at, next: Math.max(1, 20 - data.messages), every: 20 };
    return { name: q.name, at: q.at, next: Math.max(1, q.m + every - data.messages), every };
  }
}

function nameFor(data, nightShare) {
  const last = data.days.slice(-28);
  const sum = (k) => last.reduce((t, d) => t + d[k], 0);
  if (sum('m') < 20) return null;
  const asks = sum('a');
  if (asks >= 10 && sum('d') / asks >= 0.3) return 'The Delegator';
  const active = last.filter((d) => d.b > 0);
  if (active.length && active.reduce((t, d) => t + d.b, 0) / active.length >= 4) return 'The Conductor';
  if (nightShare >= 0.4) return 'The Night Owl';
  const kind = Object.entries(data.kinds).sort((a, b) => b[1] - a[1])[0];
  const by = { build: 'The Builder', fix: 'The Fixer', review: 'The Reviewer', research: 'The Explorer', write: 'The Writer', run: 'The Operator' };
  return (kind && by[kind[0]]) || 'The Builder';
}

const PNG = [0x89, 0x50, 0x4e, 0x47];
function pngOf(x) {
  const b = x instanceof Uint8Array ? Buffer.from(x) : x instanceof ArrayBuffer ? Buffer.from(new Uint8Array(x)) : null;
  if (!b || b.length > 20 * 1024 * 1024 || PNG.some((v, i) => b[i] !== v)) return null;
  return b;
}

// One channel: read the counts, copy or save a share card, show a saved card.
function wireInsights({ cfg, log, handle, emit }) {
  const reader = new Reader({ cfg, log, emit });
  handle('cm:insights', async (what, arg) => {
    try {
      if (what === 'read') {
        const fresh = Date.now() - reader.doneAt < 20000;
        const has = Object.keys(reader.load().files).length > 0;
        if (!fresh) reader.refresh();
        return { data: has || fresh ? reader.summary() : null, counting: !!reader.running };
      }
      if (what === 'copy') {
        const png = pngOf(arg && arg.png);
        if (!png) return { ok: false, reason: 'Bad picture.' };
        await clipboard.write([new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })]);
        log('insights copied');
        return { ok: true };
      }
      if (what === 'save') {
        const png = pngOf(arg && arg.png);
        if (!png) return { ok: false, reason: 'Bad picture.' };
        const dir = app.getPath('downloads');
        const base = String((arg && arg.name) || 'chiefman')
          .replace(/[^A-Za-z0-9-]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 60) || 'chiefman';
        let file = path.join(dir, `${base}.png`);
        for (let i = 2; fs.existsSync(file) && i < 1000; i++) file = path.join(dir, `${base}-${i}.png`);
        fs.writeFileSync(file, png, { mode: 0o644 });
        reader.saved.add(file);
        log('insights saved');
        return { ok: true, path: file };
      }
      if (what === 'show' && typeof arg === 'string' && reader.saved.has(arg)) {
        shell.showItemInFolder(arg);
        return { ok: true };
      }
      return { ok: false, reason: 'Bad request.' };
    } catch (e) {
      return { ok: false, reason: `Couldn't do that: ${String((e && e.message) || e).slice(0, 120)}` };
    }
  });
  return reader;
}

module.exports = { wireInsights, Reader, dayKey };
