/// <reference types="vite/client" />
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Box, Item, Turn } from './api';
import type { askState } from './Chat';
import { Card } from './Card';
import { FileRow, LinkRow, Section, took } from './Turn';
import { Icon, KindIcon } from './icons';
import madeArt from './drawings/kinds/made.svg?raw';
import insightArt from './drawings/kinds/insight.svg?raw';
import drillArt from './drawings/kinds/drill.svg?raw';
import './live.css';
import './made.css';

type Row = { key: string; say: string; link?: string; kind?: string; at: number };
type FileSum = Turn['files'][number] & { at: number };

// The box's time, as its tab showed it: working, asked you, waited.
export type SpellKind = 'working' | 'asks' | 'waiting';
export type Spell = { kind: SpellKind; from: number; to: number };

export interface Made {
  prs: Row[];
  commits: Row[];
  drafts: Row[];
  outside: Row[];
  files: FileSum[];
  questions: { id: string; q: string; at: number }[];
  spells: Spell[];
  // What it made or changed, in words: "Wrote the tea list".
  what: string;
}

const tsOf = (i: Item) => (i.ts ? Date.parse(i.ts) || 0 : 0);
// A reply that waits for him: its questions, or a card only he can act on.
const asksHim = (i: Item) => !!i.asks?.length || !!i.cards?.some((c) => c.kind === 'turn' || c.kind === 'actions');
const waitsOn = (i: Item) => !!i.cards?.some((c) => c.kind === 'waiting');
// A question left open stops counting after half a day.
const OPEN_MAX = 12 * 3600000;

// When the box worked (each turn, from his message to its end), and what
// each turn left it doing until his next message: asking him, or waiting
// on something outside.
export function spellsOf(items: Item[], now = Date.now()): Spell[] {
  const out: Spell[] = [];
  let left: SpellKind | null = null;
  let since = 0;
  let sent = 0;
  let reply: Item | null = null;
  for (const it of items) {
    const t = tsOf(it);
    if (!t) continue;
    if (it.k === 'you' || (it.k === 'work' && it.id.startsWith('u:'))) {
      if (left && t > since) out.push({ kind: left, from: since, to: t });
      left = null;
      sent = t;
    } else if (it.k === 'box') reply = it;
    else if (it.k === 'work' && it.turn) {
      const ms = it.turn.ms;
      const from = ms != null && ms > 0 ? t - ms : sent > since ? sent : t;
      if (left && from > since) out.push({ kind: left, from: since, to: from });
      if (t > from) out.push({ kind: 'working', from, to: t });
      left = reply && tsOf(reply) >= from - 1000 ? (asksHim(reply) ? 'asks' : waitsOn(reply) ? 'waiting' : null) : null;
      since = t;
      reply = null;
    }
  }
  if (left && now > since) out.push({ kind: left, from: since, to: Math.min(now, since + OPEN_MAX) });
  return out;
}

const GH = /github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/;
const STATE: Record<string, string> = { opened: 'open', ready: 'ready', merged: 'merged', closed: 'closed' };
const newest = <T extends { at: number }>(l: T[]) => l.sort((a, b) => b.at - a.at);

// Everything the session made, from each turn's facts: PRs with their
// newest state, commits, drafts, writes to other systems, files changed,
// and the questions it asked that are still open (open).
export function madeOf(items: Item[], open: { id: string; q: string }[]): Made {
  const prs = new Map<string, Row & { n?: number }>();
  const commits: Row[] = [];
  const drafts: Row[] = [];
  const outside: Row[] = [];
  const files = new Map<string, FileSum>();
  for (const it of items) {
    const t = it.turn;
    if (!t) continue;
    const at = it.ts ? Date.parse(it.ts) || 0 : 0;
    for (const g of t.git) {
      if (g.kind === 'commit') commits.push({ key: g.id + g.say, say: g.say, link: g.link, at });
      else if (g.kind in STATE || g.kind === 'pr') {
        const m = g.link ? GH.exec(g.link) : null;
        const n = g.n ?? (m ? Number(m[2]) : undefined);
        const key = n != null ? `#${n}` : g.link || g.say;
        const prev = prs.get(key);
        const repo = m ? m[1] : prev?.say.split(' · ')[1];
        prs.set(key, {
          key,
          n,
          say: n != null ? `PR ${n}${repo ? ` · ${repo}` : ''}` : g.say,
          link: g.link || prev?.link,
          kind: STATE[g.kind] || prev?.kind,
          at: Math.max(at, prev?.at ?? 0),
        });
      }
    }
    for (const o of t.outside) {
      const row = { key: o.id + o.say, say: o.say, link: o.link, kind: o.write === 'sent' ? 'sent' : undefined, at };
      (o.write === 'draft' ? drafts : outside).push(row);
    }
    for (const f of t.files) {
      const p = files.get(f.path);
      if (!p) files.set(f.path, { ...f, ids: [...f.ids], at });
      else {
        p.add += f.add;
        p.del += f.del;
        p.created = p.created || f.created;
        p.ids = [...p.ids, ...f.ids].slice(-50);
        p.at = at;
      }
    }
  }
  const atOf = (id: string) => {
    const it = items.find((i) => i.id === id);
    return it?.ts ? Date.parse(it.ts) || 0 : 0;
  };
  const made = {
    prs: newest([...prs.values()]),
    commits: newest(commits),
    drafts: newest(drafts),
    outside: newest(outside),
    files: newest([...files.values()]),
    questions: newest(open.map((q) => ({ ...q, at: atOf(q.id) }))),
    spells: spellsOf(items),
  };
  return { ...made, what: whatOf(items, made) };
}

// ---- the headline: what it made or changed, in words ----

// Past tenses a reply uses for what it made or changed.
const DID = new Set(
  (
    'wrote rewrote added fixed changed updated made created removed deleted renamed moved edited built rebuilt opened merged pushed committed ' +
    'replaced cut trimmed refactored reworked redesigned drafted saved set put turned split joined cleaned tidied shortened sorted bumped ' +
    'upgraded installed configured wired connected released shipped deployed posted sent published filled marked simplified restored reverted ' +
    'raised lowered dropped swapped switched linked documented translated generated exported imported copied patched corrected reordered ' +
    'centred centered aligned styled polished reworded rephrased gave drew named listed filed logged recorded noted wrapped finished appended ' +
    'inserted extended expanded'
  ).split(' '),
);
// Past tenses that only looked or waited: they say nothing about what it made.
const LOOKED = new Set(
  (
    'used checked tested looked tried verified noticed needed wanted asked confirmed followed searched reviewed compared explored investigated ' +
    'walked watched waited stopped failed missed skipped assumed guessed planned considered decided expected hoped seemed traced scanned ' +
    'inspected examined grepped queried fetched loaded called started'
  ).split(' '),
);
// An object that names nothing: the file names say it instead.
const VAGUE = /^(?:it|them|this|that|these|those|both|everything|all of (?:it|them)|the (?:file|files|change|changes|fix|fixes|code|edit|edits|update|updates))$/i;
// A PR, a commit or a branch alone, by its number or name.
const ONLY_REF = /^(?:a |the |my |its |this |that )?(?:pr|pull request|commit|branch)s?\s*#?[\w.-]*$/i;
// The count the number above already says.
const COUNTED = /\b\d+\s+(?:files?|commits?|prs?|pull requests?|lines?|changes?)\b/i;
const TRAIL = /\s+(?:the|a|an|and|or|of|to|in|on|for|with|so|that|its|it|by|at|from|as|into|is|are)$/i;

// A reply as plain sentences: no code, links, marks, or folders before a
// file's name.
function sentences(md: string) {
  return md
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/`([^`\n]*)`/g, '$1')
    .replace(/(^|[\s("'])~?\/?(?:[\w.@+-]+\/)+([\w.@+-]+)/g, '$1$2')
    .replace(/(\*\*|\*)([^*\n]+)\1/g, '$2')
    .split(/\n+|(?<=[.!?])\s+(?=[A-Z"'“])/)
    .map((s) => s.replace(/^\s*(?:#+|[-*+]|\d+[.)]|>)\s+/, '').trim())
    .filter(Boolean);
}

// Up to 64 characters, cut between words, never on a small word.
function short(s: string) {
  if (s.length <= 64) return s;
  let t = s.slice(0, 64).replace(/\s+\S*$/, '');
  while (TRAIL.test(t)) t = t.replace(TRAIL, '');
  return t;
}

// The two file names, or the first two and others.
const namesOf = (fs: { name: string }[]) =>
  fs.length === 1 ? fs[0].name : fs.length === 2 ? `${fs[0].name} and ${fs[1].name}` : `${fs[0].name}, ${fs[1].name} and others`;

// "I wrote the tea list, and it holds…" becomes "Wrote the tea list". A
// vague "the file" takes the turn's file names; a clause that is only a
// count or a PR number says nothing new, so it is passed over.
function said(sentence: string, files: { name: string }[]) {
  const s = sentence.replace(/^(?:done|ok|okay|all set|sure|yes|great)\b[\s.:,!—–-]*/i, '');
  const m = /^(?:(I|We)(?:\s+|(?=['’]))(?:(?:have|'ve|’ve|just|also|now|then|first|went ahead and)\s+)*)?([A-Za-z]+)\b(.*)$/.exec(s);
  if (!m) return '';
  const verb = m[2].toLowerCase();
  if (!DID.has(verb) && !(m[1] && /^[a-z]{3,}ed$/.test(verb) && !LOOKED.has(verb))) return '';
  const rest = m[3]
    .split(
      /,\s*(?=(?:and|but|so|which|then|because|while|since|as|where|now|it|they)\b)|\s+(?:so that|so|because|which|since|while|but|after|before|once|until)\s+|\s+and\s+(?=(?:it|they|then|now|I|also)\b)|[;:()[\]—–]|\s-\s/,
    )[0]
    .replace(/[.!?,]+$/, '')
    .trim();
  if (!rest || COUNTED.test(rest) || ONLY_REF.test(rest)) return '';
  const Verb = verb[0].toUpperCase() + verb.slice(1);
  if (VAGUE.test(rest)) return files.length ? short(`${Verb} ${namesOf(files)}`) : '';
  return short(`${Verb} ${rest}`);
}

// What the session made, in words: from the newest turn that made
// something, its reply's first sentence that says what it did; else its
// newest commit's message; else its files, PR or writes elsewhere.
function whatOf(items: Item[], m: Omit<Made, 'what'>) {
  const turns: { reply: string[]; files: { name: string }[] }[] = [];
  let reply: string[] = [];
  for (const it of items) {
    if (it.k === 'you' || (it.k === 'work' && it.id.startsWith('u:'))) reply = [];
    else if (it.k === 'box' && !it.mono) reply.push(it.t || '');
    else if (it.k === 'work' && it.turn) {
      const t = it.turn;
      if (t.files.length || t.outside.length || t.git.some((g) => g.kind === 'commit' || g.kind in STATE || g.kind === 'pr')) turns.push({ reply, files: t.files });
      reply = [];
    }
  }
  for (const t of turns.reverse()) {
    for (const text of [...t.reply].reverse()) {
      for (const s of sentences(text).slice(0, 8)) {
        const w = said(s, t.files);
        if (w) return w;
      }
    }
  }
  const commit = m.commits[0]?.say
    .replace(/^Commit\b\s*(?:[0-9a-f]{7}\b\s*)?/i, '')
    .replace(/^(?:feat|fix|chore|docs|style|refactor|perf|test|build|ci|revert)(?:\([^)]*\))?!?:\s*/i, '')
    .trim();
  if (commit) return short(commit[0].toUpperCase() + commit.slice(1));
  if (m.files.length) return short(`${m.files.every((f) => f.created) ? 'Wrote' : 'Changed'} ${namesOf(m.files)}`);
  const pr = m.prs[0];
  if (pr) {
    const repo = pr.say.split(' · ')[1]?.split('/').pop();
    return `${pr.kind === 'merged' ? 'Merged' : 'Opened'} a PR${repo ? ` in ${repo}` : ''}`;
  }
  const o = m.drafts[0] || m.outside[0];
  return o ? short(o.say[0].toUpperCase() + o.say.slice(1)) : '';
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// The coach form's top: one number with its word, a headline in words, and a
// few lines only for what those two leave out. The number is the first of
// PRs, commits, files that has any; the status word says whether the PRs
// merged, or that it is still open.
function coach(m: Made) {
  const merged = m.prs.filter((r) => r.kind === 'merged').length;
  const [num, word] = m.prs.length ? [m.prs.length, m.prs.length === 1 ? 'PR' : 'PRs'] : m.commits.length ? [m.commits.length, m.commits.length === 1 ? 'commit' : 'commits'] : [m.files.length, m.files.length === 1 ? 'file' : 'files'];
  const status = m.prs.length ? (merged === m.prs.length ? 'merged' : merged ? `${merged} merged` : 'open') : num ? 'not in a PR' : 'nothing yet';
  const headline = m.what || 'Nothing made yet';
  // The kinds under the one the number counts.
  const parts = [
    m.prs.length && m.commits.length ? plural(m.commits.length, 'commit', 'commits') : '',
    (m.prs.length || m.commits.length) && m.files.length ? `${plural(m.files.length, 'file', 'files')} changed` : '',
  ].filter(Boolean);
  const say = [
    parts.length ? `${parts.length > 1 ? parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1] : parts[0]}.` : '',
    m.drafts.length ? `${plural(m.drafts.length, 'draft waits', 'drafts wait')} for you to post.` : '',
    m.outside.length ? `${plural(m.outside.length, 'change', 'changes')} sent elsewhere.` : '',
    m.questions.length ? `${plural(m.questions.length, 'question is', 'questions are')} still open.` : '',
  ]
    .filter(Boolean)
    .join(' ');
  return { num, word, status, merged: merged > 0, headline, say };
}

// ---- the strip: the box's time in its state colours ----

const SPELL: Record<SpellKind, { word: string; colour: string }> = {
  working: { word: 'Working', colour: '#3e7bfa' },
  asks: { word: 'Asked you', colour: '#ff9e64' },
  waiting: { word: 'Waited', colour: '#ff79c6' },
};
// A pause longer than this is drawn as a small break, not to scale.
const BREAK = 20 * 60000;
type Seg = { kind: SpellKind | null; ms: number } | { kind: 'break'; ms: 0 };

function segsOf(spells: Spell[]): Seg[] {
  const s = [...spells].sort((a, b) => a.from - b.from);
  const out: Seg[] = [];
  let t = s[0]?.from ?? 0;
  for (const x of s) {
    const from = Math.max(x.from, t);
    if (from > t) out.push(from - t > BREAK ? { kind: 'break', ms: 0 } : { kind: null, ms: from - t });
    if (x.to > from) {
      out.push({ kind: x.kind, ms: x.to - from });
      t = x.to;
    }
  }
  return out;
}

const totals = (spells: Spell[]) => {
  const o: Record<SpellKind, number> = { working: 0, asks: 0, waiting: 0 };
  for (const s of spells) o[s.kind] += s.to - s.from;
  return o;
};

const clock = (t: number, day: boolean) =>
  new Date(t).toLocaleString(undefined, day ? { weekday: 'short', hour: 'numeric', minute: '2-digit' } : { hour: 'numeric', minute: '2-digit' });

function Strip({ spells }: { spells: Spell[] }) {
  const segs = segsOf(spells);
  if (!segs.some((s) => s.kind && s.kind !== 'break')) return null;
  const first = Math.min(...spells.map((s) => s.from));
  const last = Math.max(...spells.map((s) => s.to));
  const day = new Date(first).toDateString() !== new Date(last).toDateString();
  const sum = totals(spells);
  const said = (Object.keys(SPELL) as SpellKind[]).filter((k) => sum[k] > 0).map((k) => `${SPELL[k].word} ${took(sum[k])}`);
  return (
    <div className="made-strip" role="img" aria-label={said.join(', ')} title={said.join(' · ')}>
      <div className="made-strip-bar">
        {segs.map((s, i) =>
          s.kind === 'break' ? (
            <span key={i} className="ms-break" />
          ) : (
            <span key={i} className={'ms-seg' + (s.kind ? ' on' : '')} style={{ flexGrow: s.ms, background: s.kind ? SPELL[s.kind].colour : undefined }} />
          ),
        )}
      </div>
      <div className="made-strip-t">
        <span>{clock(first, day)}</span>
        {clock(last, day) !== clock(first, day) && <span>{clock(last, day)}</span>}
      </div>
    </div>
  );
}

// ---- a coach card's drawing: its icon, big and soft, at the top right ----

const ART = { made: madeArt, insight: insightArt, drill: drillArt };

// For any coach card (Made, an Insight note, the drill summary): put it
// first inside the card and give the card the class coach-host; it takes
// the card's colour (--kc) at low strength and the corner cuts it off.
export function CoachArt({ kind }: { kind: keyof typeof ART }) {
  return <span className="coach-art" aria-hidden="true" dangerouslySetInnerHTML={{ __html: ART[kind] }} />;
}

// ---- the share card: his name and the date on top, then the numbers ----

function statsOf(m: Made): [string, string][] {
  const worked = totals(m.spells).working;
  const merged = m.prs.filter((r) => r.kind === 'merged').length;
  const lines = m.files.reduce((t, f) => t + f.add + f.del, 0);
  const all: [string, number | string][] = [
    ['Worked', worked ? took(worked) : 0],
    ['PRs', m.prs.length],
    ['Merged', merged],
    ['Commits', m.commits.length],
    ['Files changed', m.files.length],
    ['Lines changed', lines],
  ];
  return all.filter(([, v]) => v).map(([k, v]) => [k, typeof v === 'number' ? v.toLocaleString('en-US') : v] as [string, string]);
}

const SANS = '-apple-system, "SF Pro Text", system-ui, sans-serif';
const SERIF = 'ui-serif, "New York", Georgia, serif';
const CROWN = 'M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z';
const SW = 600;

function partOfDay(t: number) {
  const h = new Date(t).getHours();
  return h >= 5 && h < 12 ? 'Morning work' : h >= 12 && h < 17 ? 'Afternoon work' : h >= 17 && h < 22 ? 'Evening work' : 'Night work';
}

function drawShare(m: Made, who: string) {
  const stats = statsOf(m);
  const rows = Math.max(1, Math.ceil(stats.length / 3));
  const segs = segsOf(m.spells);
  const strip = segs.some((s) => s.kind && s.kind !== 'break');
  const last = m.spells.length ? Math.max(...m.spells.map((s) => s.to)) : Date.now();
  const iy = 104;
  const top = iy + 84;
  const sy = top + rows * 68 - 4;
  const ib = strip ? sy + 46 : top + rows * 68 - 18;
  const H = ib + 48;
  const c = document.createElement('canvas');
  c.width = SW * 2;
  c.height = H * 2;
  const x = c.getContext('2d')!;
  x.scale(2, 2);
  const caps = (t: string, px: number, py: number) => {
    x.font = `600 10px ${SANS}`;
    x.fillStyle = '#7a7a84';
    (x as unknown as { letterSpacing: string }).letterSpacing = '1px';
    x.fillText(t.toUpperCase(), px, py);
    (x as unknown as { letterSpacing: string }).letterSpacing = '0px';
  };

  // The Made colour, and its box big and faint behind the top right.
  x.beginPath();
  x.roundRect(0, 0, SW, H, 24);
  const bg = x.createLinearGradient(0, 0, SW, H);
  bg.addColorStop(0, '#6468f0');
  bg.addColorStop(1, '#4b4fd6');
  x.fillStyle = bg;
  x.fill();
  x.save();
  x.clip();
  x.translate(430, -40);
  x.scale(1.5, 1.5);
  for (const [d, a] of [
    ['M100 46l50 25-50 25-50-25z', 0.1],
    ['M50 71l50 25v58l-50-25z', 0.16],
    ['M150 71l-50 25v58l50-25z', 0.13],
  ] as [string, number][]) {
    x.globalAlpha = a;
    x.fillStyle = '#fff';
    x.fill(new Path2D(d));
  }
  x.restore();
  x.globalAlpha = 1;

  // Who and when, as a post would show it.
  const date = new Date(last).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' });
  if (who) {
    const initials = who
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => w[0])
      .slice(0, 2)
      .join('')
      .toUpperCase();
    x.beginPath();
    x.arc(60, 54, 24, 0, Math.PI * 2);
    x.fillStyle = 'rgba(255,255,255,0.22)';
    x.fill();
    x.fillStyle = '#fff';
    x.font = `600 17px ${SANS}`;
    x.textAlign = 'center';
    x.fillText(initials, 60, 60);
    x.textAlign = 'left';
    x.font = `600 20px ${SANS}`;
    x.fillText(who, 96, 50);
    x.font = `400 14px ${SANS}`;
    x.fillStyle = 'rgba(255,255,255,0.78)';
    x.fillText(date, 96, 72);
  } else {
    x.fillStyle = '#fff';
    x.font = `600 20px ${SANS}`;
    x.fillText(date, 36, 62);
  }

  // The white card: a title, the numbers, the strip.
  x.save();
  x.shadowColor = 'rgba(0,0,0,0.14)';
  x.shadowBlur = 16;
  x.shadowOffsetY = 4;
  x.beginPath();
  x.roundRect(36, iy, SW - 72, ib - iy, 16);
  x.fillStyle = '#fdfdfd';
  x.fill();
  x.restore();
  x.fillStyle = '#0c0c0e';
  x.font = `400 24px ${SERIF}`;
  x.fillText(partOfDay(last), 60, iy + 44);
  stats.forEach(([k, v], i) => {
    const px = 60 + (i % 3) * 172;
    const py = top + Math.floor(i / 3) * 68;
    caps(k, px, py);
    x.font = `400 30px ${SERIF}`;
    x.fillStyle = '#0c0c0e';
    x.fillText(v, px, py + 32);
  });
  if (strip) {
    const w = SW - 120;
    const gaps = segs.filter((s) => s.kind === 'break').length;
    const total = segs.reduce((t, s) => t + s.ms, 0) || 1;
    const per = (w - gaps * 6) / total;
    x.beginPath();
    x.roundRect(60, sy, w, 10, 5);
    x.save();
    x.clip();
    x.fillStyle = '#ececf1';
    x.fillRect(60, sy, w, 10);
    let at = 60;
    for (const s of segs) {
      if (s.kind === 'break') {
        x.fillStyle = '#fdfdfd';
        x.fillRect(at + 1, sy, 4, 10);
        at += 6;
        continue;
      }
      const sw = s.kind ? Math.max(2, s.ms * per) : s.ms * per;
      if (s.kind) {
        x.fillStyle = SPELL[s.kind].colour;
        x.fillRect(at, sy, sw, 10);
      }
      at += sw;
    }
    x.restore();
    let lx = 60;
    const sum = totals(m.spells);
    for (const k of Object.keys(SPELL) as SpellKind[]) {
      if (!sum[k]) continue;
      x.beginPath();
      x.arc(lx + 4, sy + 27, 4, 0, Math.PI * 2);
      x.fillStyle = SPELL[k].colour;
      x.fill();
      x.font = `400 12px ${SANS}`;
      x.fillStyle = '#5f5f67';
      const t = `${SPELL[k].word} ${took(sum[k])}`;
      x.fillText(t, lx + 14, sy + 31);
      lx += 14 + x.measureText(t).width + 20;
    }
  }

  // chiefman's crown and name at the foot.
  x.fillStyle = 'rgba(255,255,255,0.85)';
  x.font = `600 13px ${SANS}`;
  x.textAlign = 'right';
  x.fillText('chiefman', SW - 36, H - 20);
  const nw = x.measureText('chiefman').width;
  x.textAlign = 'left';
  x.save();
  x.translate(SW - 36 - nw - 22, H - 34);
  x.scale(16 / 24, 16 / 24);
  x.fill(new Path2D(CROWN));
  x.restore();
  return c;
}

type Bridge = {
  insights(what: string, arg?: unknown): Promise<{ ok?: boolean; path?: string; reason?: string }>;
  review?(): Promise<{ author?: string } | null>;
};
const bridge = () => (window as unknown as { chiefman: Bridge }).chiefman;

const pngOf = (c: HTMLCanvasElement) =>
  new Promise<Uint8Array | null>((done) => c.toBlob((b) => (b ? b.arrayBuffer().then((a) => done(new Uint8Array(a))) : done(null)), 'image/png'));

const SVG = (d: string) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
const COPY =
  'M10.5 9h8a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5h-8A1.5 1.5 0 0 1 9 18.5v-8A1.5 1.5 0 0 1 10.5 9z M15 6V5.5A1.5 1.5 0 0 0 13.5 4h-8A1.5 1.5 0 0 0 4 5.5v8A1.5 1.5 0 0 0 5.5 15H6';
const SAVE = 'M12 4v11 M7.5 10.5L12 15l4.5-4.5 M5 20h14';
const TICK = 'M5 12.5l4.5 4.5L19 7.5';

// The image card, with Copy image and Save one click each. It is drawn once
// as it opens, so it stays still while the box goes on.
function ShareMade({ made, onClose }: { made: Made; onClose: () => void }) {
  const [pic, setPic] = useState<HTMLCanvasElement | null>(null);
  const [done, setDone] = useState<{ what: 'copied' | 'saved' | 'failed'; path?: string; reason?: string } | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    const who = bridge()
      ?.review?.()
      .then((r) => (r?.author || '').trim())
      .catch(() => '');
    Promise.resolve(who ?? '').then((name) => live && setPic(drawShare(made, name)));
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (!pic || !frame.current) return;
    pic.className = 'made-share-pic';
    pic.setAttribute('role', 'img');
    pic.setAttribute('aria-label', 'What this box made, as an image card');
    frame.current.replaceChildren(pic);
  }, [pic]);

  async function copy() {
    if (!pic) return;
    try {
      const blob = new Promise<Blob>((ok, fail) => pic.toBlob((b) => (b ? ok(b) : fail(new Error('no picture'))), 'image/png'));
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      return setDone({ what: 'copied' });
    } catch {
      // The app's own clipboard below.
    }
    const png = await pngOf(pic);
    const r = png ? await bridge().insights('copy', { png }) : { ok: false };
    setDone(r && r.ok ? { what: 'copied' } : { what: 'failed', reason: (r && r.reason) || "Couldn't copy it." });
  }
  async function save() {
    const png = pic && (await pngOf(pic));
    const day = new Date().toISOString().slice(0, 10);
    const r = png ? await bridge().insights('save', { png, name: `chiefman-made-${day}` }) : { ok: false };
    setDone(r && r.ok && r.path ? { what: 'saved', path: r.path } : { what: 'failed', reason: (r && r.reason) || "Couldn't save it." });
  }

  return (
    <>
      <div className="made-share-scrim" onMouseDown={onClose} />
      <div className="made-share" role="dialog" aria-label="Share what it made">
        <div className="made-share-frame" ref={frame} />
        <div className="made-share-acts">
          <button type="button" className="made-share-btn first" onClick={copy} disabled={!pic}>
            {SVG(done?.what === 'copied' ? TICK : COPY)}
            {done?.what === 'copied' ? 'Copied' : 'Copy image'}
          </button>
          <button type="button" className="made-share-btn" onClick={save} disabled={!pic}>
            {SVG(done?.what === 'saved' ? TICK : SAVE)}
            {done?.what === 'saved' ? 'Saved' : 'Save'}
          </button>
        </div>
        <div className={'made-share-note' + (done && done.what !== 'copied' ? ' on' : '')} role="status">
          {done?.what === 'saved' && (
            <>
              Saved to Downloads ·{' '}
              <button type="button" className="made-share-link" onClick={() => done.path && bridge().insights('show', done.path)}>
                Show
              </button>
            </>
          )}
          {done?.what === 'failed' && done.reason}
        </div>
      </div>
    </>
  );
}

// "Made in this box": one card in the coach form (its number, a headline,
// a few lines, and the box's time as a strip at the right), then all of it
// grouped by kind, newest first, each row opening its link, its change or
// its message. The share icon makes it an image card.
export function MadeSheet({ name, paneId, made, onJump, onClose }: { name: string; paneId: string | null; made: Made; onJump: (id: string) => void; onClose: () => void }) {
  const [sharing, setSharing] = useState(false);
  const shareOn = useRef(false);
  shareOn.current = sharing;
  useEffect(() => {
    // Esc closes the share card first, then the sheet.
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      if (shareOn.current) setSharing(false);
      else onClose();
    };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [onClose]);
  const [more, setMore] = useState(false);
  const m = made;
  const c = coach(m);
  const long = c.say.length > 180;
  const strip = <Strip spells={m.spells} />;
  const share = statsOf(m).length > 0 && (
    <button type="button" className="made-share-open tip" aria-label="Share" data-tip="Share" onClick={() => setSharing(true)}>
      <Icon name="share" />
    </button>
  );
  return (
    <>
      <div className="scrim" onMouseDown={onClose} />
      <div className={'made-sheet' + (sharing ? ' made-away' : '')} role="dialog" aria-label={`Made in ${name}`}>
        <Card className="made-card coach-host" icon={<KindIcon kind="made" />} label={`Made in ${name}`} title="" state={share || undefined} fixed float>
          <CoachArt kind="made" />
          <div className="coach">
            {c.num > 0 ? (
              <div className="coach-num">
                <span className="coach-n">{c.num}</span>
                <span className="coach-word">{c.word}</span>
                <span className={'coach-status' + (c.merged ? ' good' : '')}>{c.status}</span>
                {strip}
              </div>
            ) : (
              m.spells.some((s) => s.kind === 'working') && <div className="coach-num only">{strip}</div>
            )}
            <div className="coach-head">{c.headline}</div>
            {c.say && <p className={'coach-say' + (long && !more ? ' cut' : '')}>{c.say}</p>}
            {long && (
              <button type="button" className="coach-more" onClick={() => setMore(!more)}>
                {more ? 'Less' : 'More'}
              </button>
            )}
          </div>
          {m.prs.length > 0 && (
            <Section title="PRs">
              {m.prs.map((r) => (
                <LinkRow key={r.key} say={r.say} link={r.link} kind={r.kind} />
              ))}
            </Section>
          )}
          {m.commits.length > 0 && (
            <Section title="Commits">
              {m.commits.map((r) => (
                <LinkRow key={r.key} say={r.say} link={r.link} />
              ))}
            </Section>
          )}
          {m.drafts.length > 0 && (
            <Section title="Drafts">
              {m.drafts.map((r) => (
                <LinkRow key={r.key} say={r.say} link={r.link} />
              ))}
            </Section>
          )}
          {m.outside.length > 0 && (
            <Section title="Sent and changed elsewhere">
              {m.outside.map((r) => (
                <LinkRow key={r.key} say={r.say} link={r.link} kind={r.kind} />
              ))}
            </Section>
          )}
          {m.files.length > 0 && (
            <Section title="Files changed">
              {m.files.map((f) => (
                <FileRow key={f.path} f={f} paneId={paneId} />
              ))}
            </Section>
          )}
          {m.questions.length > 0 && (
            <Section title="Open questions">
              {m.questions.map((q) => (
                <button key={q.id + q.q} type="button" className="turn-row" title="Show it in the chat" onClick={() => onJump(q.id)}>
                  <span className="turn-say">{q.q}</span>
                </button>
              ))}
            </Section>
          )}
        </Card>
      </div>
      {sharing && <ShareMade made={m} onClose={() => setSharing(false)} />}
    </>
  );
}

// ---- in the chat: what the newest turn made ----

const his = (i: Item) => i.k === 'you' || (i.k === 'work' && i.id.startsWith('u:'));

// The newest finished turn, from after his message to its line of facts,
// when nothing of his came after it, it made something, and its reply
// leaves nothing for him to answer or wait on.
function lastTurn(items: Item[]) {
  let end = items.length - 1;
  while (end >= 0 && !(items[end].k === 'work' && items[end].turn)) {
    if (his(items[end])) return null;
    end--;
  }
  if (end < 0) return null;
  let from = end;
  while (from > 0 && !his(items[from - 1])) from--;
  const turn = items.slice(from, end + 1);
  const made = turn.some((i) => i.turn && (i.turn.files.length || i.turn.outside.length || i.turn.git.some((g) => g.kind === 'commit' || g.kind === 'pr' || g.kind in STATE)));
  return made && !turn.some((i) => i.k === 'box' && (asksHim(i) || waitsOn(i))) ? turn : null;
}

const ago = (t: number) => {
  const m = Math.floor((Date.now() - t) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : `${Math.floor(m / 1440)} d ago`;
};

// Under the newest reply once the box is done: what that turn made, in the
// coach form (its number with its word, a headline in words, a line only
// for what those leave out). Open shows all the box made. His next message
// takes it away; a box that asks him or waits shows none.
export function MadeCard({ box, items, asked }: { box: Box; items: Item[]; asked: ReturnType<typeof askState> }) {
  const [open, setOpen] = useState(false);
  const [, setTick] = useState(0);
  const turn = useMemo(() => lastTurn(items), [items]);
  const m = useMemo(() => (turn ? madeOf(turn, []) : null), [turn]);
  const shown = !!m && (!box.tab || box.tab === 'done');
  const at = turn ? tsOf(turn[turn.length - 1]) : 0;
  useEffect(() => {
    if (!shown) return;
    const t = setInterval(() => setTick((n) => n + 1), 30000);
    return () => clearInterval(t);
  }, [shown, at]);
  if (!shown || !m) return null;
  const c = coach(m);
  const main = document.querySelector('.main');
  const all = () => {
    const ids = [...(asked.live ? [asked.live] : []), ...Object.keys(asked.closed).filter((id) => asked.closed[id].how === 'skipped')];
    return madeOf(items, ids.flatMap((id) => (items.find((i) => i.id === id)?.asks || []).map((a) => ({ id, q: a.q }))));
  };
  return (
    <>
      <Card className="made-card made-note rise" icon={<KindIcon kind="made" />} title="" state={at ? ago(at) : undefined} buttons={[{ label: 'Open', main: true, left: true, onClick: () => setOpen(true) }]} fixed>
        <div className="coach">
          {c.num > 0 && (
            <div className="coach-num">
              <span className="coach-n">{c.num}</span>
              <span className="coach-word">{c.word}</span>
              <span className={'coach-status' + (c.merged ? ' good' : '')}>{c.status}</span>
            </div>
          )}
          <div className="coach-head">{c.headline}</div>
          {c.say && <p className="coach-say cut">{c.say}</p>}
        </div>
      </Card>
      {open &&
        main &&
        createPortal(
          <MadeSheet
            name={box.name}
            paneId={box.paneId ?? box.lastPane ?? null}
            made={all()}
            onJump={(id) => {
              setOpen(false);
              setTimeout(() => window.dispatchEvent(new CustomEvent('cm-jump', { detail: id })), 60);
            }}
            onClose={() => setOpen(false)}
          />,
          main,
        )}
    </>
  );
}
