// Reads the chief's newest list. Only what needs the person now becomes cards.
// A quote becomes a one-click answer only when the line offers it as words
// to say; quotes that are evidence stay text. When in doubt, no button.

const CUE = /\b(say|reply|answer|type|send|pick|choose)\b/i;
const NOTHING = /\bnothing (?:for|needed from|from) you\b|\bno action (?:needed|for you)\b/i;
const QUOTE = /“([^”]{1,60})”|"([^"]{1,60})"/g;

function stripMarks(s) {
  return s
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1');
}

// Splits on . ? ! outside quotes and brackets.
function sentences(s) {
  const out = [];
  let cur = '';
  let quote = null;
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    cur += c;
    if (quote) {
      if ((quote === '“' && c === '”') || (quote === '"' && c === '"')) quote = null;
      continue;
    }
    if (c === '“' || c === '"') quote = c;
    else if (c === '(') depth++;
    else if (c === ')') depth = Math.max(0, depth - 1);
    else if (!depth && (c === '.' || c === '?' || c === '!') && (s[i + 1] === ' ' || s[i + 1] === '*' || i === s.length - 1)) {
      out.push(cur);
      cur = '';
    }
  }
  if (cur.trim()) out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

function quotes(s) {
  const out = [];
  let m;
  QUOTE.lastIndex = 0;
  while ((m = QUOTE.exec(s))) out.push({ text: (m[1] || m[2]).trim(), at: m.index, end: m.index + m[0].length });
  return out;
}

// Answer words from a raw (markdown) line.
function answerWords(raw) {
  const words = [];
  const short = (w) => w && w.split(/\s+/).length <= 6 && !/https?:/.test(w);
  for (const sent of sentences(raw)) {
    const qs = quotes(sent);
    if (!qs.length) continue;
    const plain = sent.replace(/\*\*/g, '');
    const before = plain.slice(0, plain.search(/[“"]/));
    const joined = qs.length > 1 && qs.slice(1).every((q, i) => /^\s*\**\s*(,|or|,\s*or)\s*\**\s*$/.test(sent.slice(qs[i].end, q.at)));
    const boldAlone = qs.length === 1 && /^\*\*\s*[“"][^”"]+[”"]\s*\*\*/.test(sent);
    if (CUE.test(before) || joined || boldAlone) for (const q of qs) if (short(q.text)) words.push(q.text);
  }
  return [...new Set(words)].slice(0, 4);
}

// One short line: the question's own words (its first sentence that asks),
// else the first sentence that is not only "Say ...", links gone, brackets
// that hold the answer words gone, at most about 110 characters. The context
// before the question shows on hover.
function lineParts(raw) {
  const s = stripMarks(raw)
    .replace(/\s*\((?=[^)]*[“"])[^)]*\)/g, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  const parts = sentences(s);
  let at = parts.findIndex((p) => /\?["”]?$/.test(p) && !/^say\b/i.test(p));
  if (at < 0) at = parts.length > 1 && /^say\b/i.test(parts[0]) ? 1 : 0;
  let pick = (parts[at] || s).replace(/[:\s]+$/, '').trim();
  if (pick.length > 110) pick = pick.slice(0, 107).replace(/\s+\S*$/, '') + '…';
  // What it says around the question, without the words to answer with.
  const ctx = parts.filter((p, i) => i !== at && !/^(say|reply|answer|pick|choose)\b/i.test(p)).join(' ');
  return { text: pick, ctx };
}
const shortLine = (raw) => lineParts(raw).text;

// The boxes an item names, written as code or in bold: its one fact.
function namesIn(raw) {
  const out = [];
  for (const m of String(raw).matchAll(/`([^`\n]+)`|\*\*([^*\n]+)\*\*/g)) {
    const w = (m[1] || m[2]).trim();
    if (w.length <= 32 && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/.test(w)) out.push(w);
  }
  return [...new Set(out)].slice(0, 2);
}

// One item of a list, from its raw (markdown) line.
function itemOf(n, raw, words, now) {
  const { text, ctx } = lineParts(raw);
  const x = { n, text, full: stripMarks(raw).trim(), words, now };
  if (ctx) x.ctx = ctx;
  const boxes = namesIn(raw);
  if (boxes.length) x.boxes = boxes;
  return x;
}

// Two shapes. The chiefman shape opens with "Needs you: <n>" and numbers only
// what needs him, links on their own line, an "Also:" line last. The two-part
// shape has a "Needs you now" part and an "Everything else" part. Any other
// numbered reply (his answers read back, a plan) is a reply, never a list.
function parseList(text) {
  const lines = text.split('\n');
  const head = lines.findIndex((l) => /^\s*\**\s*needs you:\s*\d+/i.test(l));
  if (head >= 0) {
    const count = Number(/needs you:\s*(\d+)/i.exec(lines[head])[1]);
    const items = [];
    let also = null;
    let done = false;
    for (const line of lines.slice(head + 1)) {
      const a = /^\s*\**\s*also:\**\s*(.*)$/i.exec(line);
      if (a) {
        also = stripMarks(a[1]).trim() || null;
        break;
      }
      if (/^\s*\**\s*(everything else|in flight|the rest)\b/i.test(line)) done = true;
      const m = /^\s{0,3}(\d{1,2})[.)]\s+(.+)$/.exec(line);
      if (!m) continue;
      const raw = m[2];
      // An item that says it needs nothing from him never counts as one.
      const now = !done && !NOTHING.test(raw) && items.filter((x) => x.now).length < count;
      const words = quotes(raw)
        .map((q) => q.text)
        .filter((w) => w.split(/\s+/).length <= 6 && !/https?:/.test(w));
      items.push(itemOf(Number(m[1]), raw, [...new Set(words)].slice(0, 4), now));
    }
    // The line the chief wrote right above the list: the summary's headline.
    const above = lines.slice(0, head).filter((l) => /[a-z0-9]/i.test(l));
    const lead = sentences(stripMarks(above[above.length - 1] || '').replace(/^\s*#+\s*/, '').replace(/\s{2,}/g, ' ').trim())[0];
    if (lead && lead.length <= 140) items.lead = lead;
    items.alsoLine = also;
    items.also = also || items.filter((x) => !x.now).map((x) => x.text).join(' · ') || null;
    return items;
  }
  const items = [];
  let rest = false;
  let parts = false;
  for (const line of lines) {
    const m = /^\s{0,3}(\d{1,2})[.)]\s+(.+)$/.exec(line);
    if (!m) {
      if (/needs you now/i.test(line)) parts = true;
      if (items.length && /everything else|in flight|nothing (is )?needed|no action/i.test(line)) rest = true;
      continue;
    }
    const n = Number(m[1]);
    if (items.length && n !== items[items.length - 1].n + 1) {
      if (n === 1) {
        items.length = 0;
        rest = false;
      } else continue;
    }
    if (!items.length && n !== 1) continue;
    const raw = m[2];
    items.push(itemOf(n, raw, answerWords(raw), !rest));
  }
  return parts && items.length ? items : null;
}

// A questions block alone, with no list around it: each question an item.
function askList(asks) {
  const items = asks.map((a) => {
    const x = itemOf(a.n, String(a.q || ''), [], true);
    if (!x.text) x.text = x.full;
    if (a.kind !== 'words' && a.kind !== 'text') x.ask = { kind: a.kind, options: a.options };
    return x;
  });
  items.cards = true;
  items.also = null;
  return items;
}

// Numbers he answered after the list: a line of his that starts "3." or "3 ".
function answeredNumbers(text) {
  const out = new Set();
  for (const m of text.matchAll(/(?:^|\n)\s*(\d{1,2})(?:[.):]|\s)\s*\S/g)) out.add(Number(m[1]));
  return out;
}

// The chief's log is read again on every change: each message is parsed once.
// Lines in a code block are never items. A list made for the app's Drill
// down click brings its questions (asks): an item with one answers with a
// widget and shows the question's own words; any other item is read as
// before. A questions block with no list is a list of its own (cards), so
// the chief's questions are answered in the panel only.
const parsed = new Map();
function listOf(it) {
  const hit = parsed.get(it.id);
  // A questions block still being written comes in after its text.
  const asksNow = it.asks ? JSON.stringify(it.asks) : '';
  if (hit && hit.t === it.t && hit.asks === asksNow) return hit.list;
  let list = parseList(it.t.replace(/```[\s\S]*?(```|$)/g, ''));
  if (!list && Array.isArray(it.asks) && it.asks.length) list = askList(it.asks);
  else if (list && Array.isArray(it.asks)) {
    // The questions block names the items that need him by their numbers:
    // those, and only those, need him, whatever "Needs you: n" counted.
    if (it.asks.some((q) => list.some((x) => x.n === q.n))) {
      for (const x of list) x.now = it.asks.some((q) => q.n === x.n);
      if ('alsoLine' in list) list.also = list.alsoLine || list.filter((x) => !x.now).map((x) => x.text).join(' · ') || null;
    }
    for (const x of list) {
      const a = it.asks.find((q) => q.n === x.n);
      if (!a) continue;
      const q = stripMarks(String(a.q || '')).trim();
      if (q) x.text = shortLine(q) || q;
      if (a.kind !== 'words' && a.kind !== 'text') x.ask = { kind: a.kind, options: a.options };
    }
  }
  if (parsed.size > 5000) parsed.clear();
  parsed.set(it.id, { t: it.t, asks: asksNow, list });
  return list;
}

// Words that say what an item is about, for matching a question asked again.
const STOP = new Set('the a an to of in on for and or is it be do you your this that which what should can will with by from at as are we i me my its run now'.split(' '));
const keyWords = (s) => new Set(same(s).replace(/[^a-z0-9 ]/g, ' ').split(' ').filter((w) => w.length > 2 && !STOP.has(w)));
const labelsOf = (x) => (x.ask ? x.ask.options.map((o) => same(String(o.label ?? o))) : x.words.map(same)).sort().join('|');

// The open item of an earlier list that a question asked again is about:
// the same choices, else most of its words.
function againOf(q, open) {
  const lq = labelsOf(q);
  const byChoices = lq ? open.filter((x) => labelsOf(x) === lq) : [];
  if (byChoices.length === 1) return byChoices[0];
  const wq = keyWords(q.full);
  let best = null;
  let most = 0;
  for (const x of open) {
    const wx = keyWords(x.full);
    let n = 0;
    for (const w of wq) if (wx.has(w)) n++;
    if (n > most) {
      best = x;
      most = n;
    }
  }
  return most >= Math.min(2, wq.size) && most > 0 ? best : null;
}

const same = (s) => s.toLowerCase().replace(/\s+/g, ' ').trim();

// Every older list that needed him folds in the chat. "answered": each of
// its items got a numbered reply before the next list, or the next list
// dropped it, or carried it and it was answered there. "earlier": some of
// its items are still open in a newer list.
function drillFolds(items, lists) {
  const folds = {};
  let next = null;
  for (let k = lists.length - 1; k >= 0; k--) {
    const L = lists[k];
    const end = k + 1 < lists.length ? lists[k + 1].i : items.length;
    const replied = new Set();
    for (const it of items.slice(L.i + 1, end)) if (it.k === 'you') for (const n of answeredNumbers(it.t)) replied.add(n);
    const resolved = new Set();
    let done = 0;
    for (const x of L.now) {
      const key = same(x.full);
      let ok = replied.has(x.n);
      if (!ok && next) ok = !next.now.some((y) => same(y.full) === key) || next.resolved.has(key);
      if (ok) {
        resolved.add(key);
        done++;
      }
    }
    if (k < lists.length - 1 && L.now.length) folds[L.id] = done === L.now.length ? 'answered' : 'earlier';
    next = { now: L.now, resolved };
  }
  return folds;
}

// The chief's newest list, without the lines he already answered, and how
// each older list folds. Output of a slash command is never a list.
// A questions block that only asks again about open items of the list before
// it updates those items in place (over: by number, the newer words and
// widget); it is not a list of its own. Its text stays in the chat (cards),
// its card does not: one question shows in one place.
function newestDrill(items) {
  const lists = [];
  const cards = [];
  items.forEach((it, i) => {
    if (it.k !== 'box' || it.id.startsWith('o:')) return;
    const list = listOf(it);
    if (!list) return;
    if (list.cards) cards.push(it.id);
    const prev = lists[lists.length - 1];
    if (list.cards && prev) {
      const answered = new Set();
      for (const later of items.slice(prev.i + 1, i)) if (later.k === 'you') for (const n of answeredNumbers(later.t)) answered.add(n);
      const open = prev.now.filter((x) => !answered.has(x.n)).map((x) => ({ ...x, ...prev.over[x.n] }));
      const pairs = [];
      for (const q of list) {
        const x = againOf(q, open.filter((y) => !pairs.some((p) => p.x === y)));
        if (!x) break;
        pairs.push({ x, q });
      }
      if (pairs.length === list.length) {
        for (const { x, q } of pairs) prev.over[x.n] = { text: q.text, words: q.words, ask: q.ask };
        return;
      }
    }
    lists.push({ i, id: it.id, it, list, now: list.filter((x) => x.now), over: {} });
  });
  const last = lists[lists.length - 1];
  if (!last) return null;
  const answered = new Set();
  // What he sent for each number, so a folded row says exactly that.
  const said = {};
  for (const later of items.slice(last.i + 1)) {
    if (later.k !== 'you') continue;
    for (const n of answeredNumbers(later.t)) answered.add(n);
    for (const m of later.t.matchAll(/(?:^|\n)\s*(\d{1,2})[.):]?\s+(\S[^\n]*)/g)) if (last.list.some((x) => x.n === Number(m[1]))) said[Number(m[1])] = m[2].trim();
  }
  // An item asked again keeps its own words as its key (full), so his picks
  // stay with it.
  const open = last.list.filter((x) => !answered.has(x.n)).map((x) => (last.over[x.n] ? { ...x, ...last.over[x.n] } : x));
  // total: what needed him when the list came, answered or not.
  return {
    id: last.id,
    at: last.it.ts,
    items: open.filter((x) => x.now),
    total: last.now.length,
    rest: open.filter((x) => !x.now).length,
    also: last.list.also || null,
    // For the list's card in the chat: the chief's line above it, and what
    // each item that needed him says, answered or not.
    lead: last.list.lead || null,
    asked: last.now.map((x) => ({ n: x.n, text: x.text, ...(x.ctx ? { ctx: x.ctx } : {}) })),
    said,
    cards,
    folds: drillFolds(items, lists),
  };
}

module.exports = { parseList, newestDrill, answerWords, shortLine };
