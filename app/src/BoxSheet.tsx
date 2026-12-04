import { type ReactNode, useEffect, useRef } from 'react';
import type { Box, Item } from './api';
import { Icon } from './icons';
import { plainText } from './plain';

// The small sheet a click on the box's name opens, under the name: a drawn
// figure doing the kind of work the box does, moving slowly; three short
// lines (Working on, Model, Folder); tiles two to a row (Context, Cost,
// Worked today), each a number and one word in colour; the box's actions at
// the foot, each an icon and a word.
//
//   <BoxSheet box={box} items={chat.items} boxes={boxes} actions={[…]} onClose={…} />

export type SheetAction = { label: string; icon: string; run: () => void; tone?: 'stop' };

type Kind = 'build' | 'fix' | 'review' | 'research' | 'write' | 'run';
type Word = 'Fine' | 'Usual' | 'Attention';

// What a message asks for, by its words, as Insights counts it: the first
// kind wins a tie, so "fix the build" is a fix.
const KINDS: [Kind, RegExp][] = [
  ['fix', /\b(fix\w*|bugs?|broken|breaks?|errors?|fail\w*|crash\w*|regress\w*|wrong|flak\w*)\b/gi],
  ['review', /\b(review\w*|prs?|pull requests?|critique\w*|feedback)\b/gi],
  ['research', /\b(research\w*|investigat\w*|look into|find out|why|explain\w*|compare|explor\w*|understand|search\w*)\b/gi],
  ['write', /\b(write|writing|written|draft\w*|docs?|spec|message|reply|email|tickets?|notes?|summar\w+|reports?|readme)\b/gi],
  ['run', /\b(run|deploy\w*|release\w*|restart\w*|install\w*|merge\w*|ship\w*|push\w*|rebase|migrat\w*|upgrad\w*|monitor\w*)\b/gi],
  ['build', /\b(build\w*|add|adds|implement\w*|create\w*|make|feature\w*|design\w*|refactor\w*|redesign\w*)\b/gi],
];

const SAYS: Record<Kind, string> = {
  build: 'Someone stacks blocks into place',
  fix: 'Someone turns a gear with a wrench',
  review: 'Someone reads a page through a magnifier',
  research: 'Someone looks at the stars through a telescope',
  write: 'Someone writes at a desk',
  run: 'Someone runs a rack of machines',
};

// His newest messages say what the box does now; his first when they say
// nothing.
function kindOf(items: Item[]): Kind {
  const his = items.filter((i) => i.k === 'you' && !i.t.startsWith('/'));
  for (const set of [his.slice(-6), his.slice(0, 1)]) {
    const score = new Map<Kind, number>();
    for (const m of set) for (const [k, re] of KINDS) score.set(k, (score.get(k) || 0) + (m.t.match(re) || []).length);
    let best: Kind | null = null;
    for (const [k] of KINDS) if ((score.get(k) || 0) > (best ? score.get(best) || 0 : 0)) best = k;
    if (best) return best;
  }
  return 'build';
}

// What the app sends for him from a card: Done, Do it for me, You decide,
// Check now, a failed step to fix, answers by number. Never his words.
const APP_SAID = [
  /^done(, not [\d, and]+)?\.?$/i,
  /^(steps? [\d, and]+ (is|are) done\. )?(done: )?chiefman (typed|could not type) /i,
  /\bdo it for me: /i,
  /^you decide: /i,
  /^check it again now and tell me where it stands\.$/i,
  /^this failed: ".*"\. please fix it\.$/is,
];

// The first line of a message that says something: not a quote, not a
// command, not a card's words, not a word or two.
function said(m: Item, items: Item[], n: number) {
  const t = m.t.trim();
  if (!t || t.startsWith('/') || t.startsWith('!') || APP_SAID.some((re) => re.test(t))) return null;
  const lines = t.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.every((l) => /^\d{1,2}[.)]\s/.test(l) || /^you decide: /i.test(l))) return null;
  // A button of the reply before it: the words its click sent.
  for (let i = n - 1; i >= 0 && items[i].k !== 'you'; i--) if (items[i].cards?.some((c) => c.kind === 'actions' && c.buttons.includes(t))) return null;
  const line = plainText(lines.find((l) => !l.startsWith('>')) || '');
  return line.split(' ').length < 3 ? null : line;
}

// What it works on: his newest message to it that says something, else the
// box's first message.
function workingOn(items: Item[]) {
  for (let i = items.length - 1; i >= 0; i--) {
    const line = items[i].k === 'you' ? said(items[i], items, i) : null;
    if (line) return line;
  }
  const first = items.find((i) => i.k === 'you');
  return first ? plainText(first.t.split('\n').find((l) => l.trim()) || '') || null : null;
}

const DAY = (t: number) => new Date(t).toDateString();

const at = (i: Item) => (i.ts ? Date.parse(i.ts) || 0 : 0);
// A longer pause between two parts of one reply is not work.
const GAP = 10 * 60000;

// The time from each of his messages to the end of its reply, added up per
// day: today's, and each earlier day's. A message sent while it still worked
// adds only the time after the last one; the turn that runs now counts to now.
function worked(box: Box, items: Item[], now: number) {
  const spans: [number, number][] = [];
  let lastYou = -1;
  items.forEach((i, n) => i.k === 'you' && (lastYou = n));
  for (let n = 0; n < items.length; n++) {
    const from = items[n].k === 'you' ? at(items[n]) : 0;
    if (!from) continue;
    let to = 0;
    for (let j = n + 1; j < items.length && items[j].k !== 'you'; j++) {
      const t = at(items[j]);
      if (!t || t < from) continue;
      // The turn's own line closes it, however long it took.
      if (items[j].turn) {
        to = Math.max(to, t);
        break;
      }
      if (t - (to || from) > GAP && to) break;
      to = t;
    }
    if (n === lastYou && box.status === 'working') to = now;
    if (to > from) spans.push([from, to]);
  }
  const days = new Map<string, number>();
  let end = 0;
  for (const [a, b] of spans.sort((x, y) => x[0] - y[0])) {
    const from = Math.max(a, end);
    if (b <= from) continue;
    end = b;
    // A span over midnight counts on each day for its part.
    for (let s = from; s < b; ) {
      const next = Math.min(b, new Date(s).setHours(24, 0, 0, 0));
      days.set(DAY(s), (days.get(DAY(s)) || 0) + next - s);
      s = next;
    }
  }
  const today = DAY(now);
  const ms = days.get(today) || 0;
  days.delete(today);
  return { ms, earlier: [...days.values()].sort((a, b) => a - b) };
}

function took(ms: number) {
  if (ms < 60000) return `${ms > 0 ? Math.max(1, Math.round(ms / 1000)) : 0}s`;
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

const money = (n: number) => (n < 10 ? `$${n.toFixed(2)}` : `$${Math.round(n)}`);

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
};

type Tile = { label: string; value: string | null; word?: Word; why?: string };

function tiles(box: Box, items: Item[], boxes: Box[], now: number): Tile[] {
  // Context: room left before it compacts.
  const c = box.context;
  const context: Tile =
    c == null
      ? { label: 'Context', value: null }
      : {
          label: 'Context',
          value: `${Math.round(c * 100)}%`,
          word: c < 0.5 ? 'Fine' : c < 0.8 ? 'Usual' : 'Attention',
          why: c < 0.8 ? 'Room left before it compacts' : 'It compacts soon',
        };
  // Cost: against his other boxes.
  const others = boxes.filter((b) => b.name !== box.name && b.cost != null && b.cost > 0).map((b) => b.cost!);
  let cost: Tile = { label: 'Cost', value: null };
  if (box.cost != null && box.cost > 0) {
    const m = others.length >= 2 ? median(others) : 0;
    const word: Word = m ? (box.cost <= m ? 'Fine' : box.cost <= 2 * m ? 'Usual' : 'Attention') : box.cost < 5 ? 'Fine' : box.cost < 25 ? 'Usual' : 'Attention';
    cost = { label: 'Cost', value: money(box.cost), word, why: m ? `Your other boxes cost ${money(m)} in the middle` : undefined };
  }
  // Worked today: against its own earlier days, the middle half of them.
  const w = worked(box, items, now);
  let word: Word;
  let why: string | undefined;
  if (w.earlier.length >= 3) {
    const lo = w.earlier[Math.floor((w.earlier.length - 1) * 0.25)];
    const hi = w.earlier[Math.ceil((w.earlier.length - 1) * 0.75)];
    word = w.ms > hi * 1.25 ? 'Attention' : w.ms >= lo ? 'Usual' : 'Fine';
    why = `Usual for this box: ${took(lo)} to ${took(hi)} a day`;
  } else word = w.ms < 3600000 ? 'Fine' : w.ms < 3 * 3600000 ? 'Usual' : 'Attention';
  return [context, cost, { label: 'Worked today', value: took(w.ms), word, why }];
}

export function BoxSheet({
  box,
  items,
  boxes,
  actions,
  onClose,
}: {
  box: Box;
  items: Item[];
  boxes: Box[];
  actions: SheetAction[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // A click anywhere else, or Esc, puts it away; a click on the name is the
  // name's own.
  useEffect(() => {
    const away = (e: MouseEvent) => {
      const own = ref.current?.parentElement ?? ref.current;
      if (own && !own.contains(e.target as Node)) onClose();
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose();
    };
    const t = setTimeout(() => document.addEventListener('mousedown', away), 0);
    window.addEventListener('keydown', esc, true);
    return () => {
      clearTimeout(t);
      document.removeEventListener('mousedown', away);
      window.removeEventListener('keydown', esc, true);
    };
  }, [onClose]);

  const now = Date.now();
  const kind = kindOf(items);
  const on = workingOn(items);
  const folder = (box as Box & { folder?: string | null }).folder;
  const model = box.modelName ? `${box.modelName}${box.effort ? ` · ${box.effort}` : ''}` : null;
  const lines: [string, ReactNode][] = [
    ['Working on', on || <span className="bs-none">Nothing yet</span>],
    ['Model', model || <span className="bs-none">Not running</span>],
    ['Folder', folder || <span className="bs-none">Not known</span>],
  ];

  return (
    <div className="box-sheet" ref={ref} role="dialog" aria-label={`About ${box.name}`}>
      <div className={'bs-art bs-' + kind} role="img" aria-label={SAYS[kind]}>
        <Figure kind={kind} />
      </div>
      <div className="bs-lines">
        {lines.map(([k, v]) => (
          <div key={k} className="bs-line">
            <span className="bs-k">{k}</span>
            <span className="bs-v" title={typeof v === 'string' ? v : undefined}>
              {v}
            </span>
          </div>
        ))}
      </div>
      <div className="bs-tiles">
        {tiles(box, items, boxes, now).map((t) => (
          <div key={t.label} className="bs-tile" title={t.why}>
            <span className="bs-tl">{t.label}</span>
            {t.value ? <span className="bs-num">{t.value}</span> : <span className="bs-num none">Not yet</span>}
            {t.word && <span className={'bs-word ' + t.word.toLowerCase()}>{t.word}</span>}
          </div>
        ))}
      </div>
      {actions.length > 0 && (
        <div className="bs-acts">
          {actions.map((a) => (
            <button
              key={a.label}
              type="button"
              className={'bs-act' + (a.tone === 'stop' ? ' stop' : '')}
              onClick={() => {
                onClose();
                a.run();
              }}
            >
              <Icon name={a.icon} />
              {a.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---- the figures, one per kind of work: flat shapes, no faces, the
// drawings' palette, a slow loop each (styles.css, held still with Reduce
// Motion) ----

const NAVY = '#1f2a48';
const DUSK = '#3b5b9a';
const SKIN = '#e8b48f';
const CREAM = '#f7ead6';
const PAPER = '#fffaf1';
const ORANGE = '#f59a4a';
const BLUE = '#3e7bfa';
const GREEN = '#9ece6a';
const ASKS = '#ff9e64';

// A person standing at x, facing right: legs, body, head with its hair.
function Person({ x, seated }: { x: number; seated?: boolean }) {
  return (
    <g transform={`translate(${x} 0)`}>
      {seated ? (
        <path d="M-4 94 L20 94 L20 117 M4 94 L26 94 L26 117" stroke={NAVY} strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      ) : (
        <path d="M-5 92 L-7 117 M5 92 L7 117" stroke={NAVY} strokeWidth="7" strokeLinecap="round" fill="none" />
      )}
      <path d="M-12 96 C-13 72 -9 61 0 60 C9 61 13 72 12 96 Z" fill={DUSK} />
      <rect x="-3" y="53" width="6" height="8" rx="2" fill={SKIN} />
      <circle cy="46" r="10" fill={SKIN} />
      <path d="M-10.5 47 A10.5 10.5 0 0 1 10 43 C4 39 -3 41 -5 49 C-6 53 -9 53 -10.5 47 Z" fill={NAVY} />
    </g>
  );
}

const Ground = () => <ellipse cx="160" cy="119" rx="132" ry="5" fill={NAVY} opacity="0.12" />;
const Sky = () => (
  <>
    <circle cx="270" cy="28" r="10" fill={PAPER} />
    <rect x="40" y="24" width="48" height="3" rx="1.5" fill="#ffffff" opacity="0.6" />
    <rect x="62" y="34" width="28" height="3" rx="1.5" fill="#ffffff" opacity="0.45" />
  </>
);

function Figure({ kind }: { kind: Kind }) {
  return (
    <svg viewBox="0 0 320 128" aria-hidden="true">
      {kind !== 'research' && <Sky />}
      <Ground />
      {kind === 'build' && (
        <>
          <rect x="178" y="96" width="44" height="22" rx="3" fill={ORANGE} />
          <rect x="184" y="76" width="32" height="20" rx="3" fill={CREAM} />
          <rect x="190" y="60" width="20" height="16" rx="3" fill={DUSK} />
          <Person x={120} />
          <g className="bs-move" style={{ transformOrigin: '128px 67px' }}>
            <path d="M126 67 L146 72 M114 67 C116 76 132 78 146 76" stroke={DUSK} strokeWidth="6" strokeLinecap="round" fill="none" />
            <rect x="142" y="58" width="26" height="18" rx="3" fill={BLUE} />
            <circle cx="146" cy="72" r="3.4" fill={SKIN} />
            <circle cx="146" cy="76" r="3.4" fill={SKIN} />
          </g>
        </>
      )}
      {kind === 'fix' && (
        <>
          <g transform="translate(206 80)">
            <g className="bs-spin">
              {[0, 45, 90, 135].map((a) => (
                <rect key={a} x="-5" y="-31" width="10" height="62" rx="2.5" fill={DUSK} transform={`rotate(${a})`} />
              ))}
              <circle r="24" fill={DUSK} />
              <circle r="9" fill={CREAM} />
            </g>
          </g>
          <rect x="196" y="104" width="20" height="14" rx="2" fill={NAVY} />
          <Person x={112} />
          <g className="bs-move" style={{ transformOrigin: '120px 67px' }}>
            <path d="M119 67 L156 76" stroke={DUSK} strokeWidth="6" strokeLinecap="round" />
            <path d="M156 76 L178 70" stroke={ORANGE} strokeWidth="6" strokeLinecap="round" />
            <path d="M176 64 a7 7 0 1 0 6 11 l-4 -3 l1 -4 z" fill={ORANGE} />
            <circle cx="156" cy="76" r="3.6" fill={SKIN} />
          </g>
        </>
      )}
      {kind === 'review' && (
        <>
          <path d="M190 118 L196 96 M232 118 L226 96" stroke={NAVY} strokeWidth="4" strokeLinecap="round" />
          <rect x="176" y="30" width="70" height="72" rx="5" fill={PAPER} />
          <rect x="186" y="42" width="44" height="4" rx="2" fill={CREAM} />
          <rect x="186" y="52" width="50" height="4" rx="2" fill={CREAM} />
          <rect x="186" y="62" width="36" height="4" rx="2" fill={ORANGE} opacity="0.8" />
          <rect x="186" y="72" width="48" height="4" rx="2" fill={CREAM} />
          <rect x="186" y="82" width="30" height="4" rx="2" fill={CREAM} />
          <path d="M224 82 l4 4 l8 -9" stroke={GREEN} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          <Person x={120} />
          <g className="bs-move" style={{ transformOrigin: '128px 67px' }}>
            <path d="M127 67 L170 66" stroke={DUSK} strokeWidth="6" strokeLinecap="round" />
            <path d="M170 66 L182 62" stroke={NAVY} strokeWidth="4" strokeLinecap="round" />
            <circle cx="194" cy="57" r="12" fill="#ffffff" fillOpacity="0.35" stroke={NAVY} strokeWidth="4" />
            <circle cx="170" cy="66" r="3.6" fill={SKIN} />
          </g>
        </>
      )}
      {kind === 'research' && (
        <>
          <g fill={PAPER}>
            <circle className="bs-twinkle" cx="232" cy="20" r="2.4" />
            <circle className="bs-twinkle t2" cx="262" cy="40" r="1.8" />
            <circle className="bs-twinkle t3" cx="288" cy="18" r="2" />
            <circle className="bs-twinkle t2" cx="210" cy="44" r="1.4" />
            <circle className="bs-twinkle t3" cx="64" cy="26" r="1.6" />
            <circle className="bs-twinkle" cx="92" cy="16" r="1.4" />
          </g>
          <circle cx="252" cy="70" r="9" fill={ORANGE} />
          <path d="M240 72 a14 4 -12 0 0 25 -4" stroke={CREAM} strokeWidth="2" fill="none" />
          <path d="M168 84 L152 118 M168 84 L184 118 M168 84 L168 118" stroke={NAVY} strokeWidth="3.5" strokeLinecap="round" />
          <g className="bs-move slow" style={{ transformOrigin: '168px 82px' }}>
            <path d="M146 92 L208 52" stroke={NAVY} strokeWidth="11" strokeLinecap="round" />
            <path d="M200 57 L214 48" stroke={DUSK} strokeWidth="14" strokeLinecap="round" />
            <circle cx="168" cy="82" r="4" fill={CREAM} />
          </g>
          <Person x={126} />
          <path d="M133 67 L152 84" stroke={DUSK} strokeWidth="6" strokeLinecap="round" />
          <circle cx="152" cy="84" r="3.6" fill={SKIN} />
        </>
      )}
      {kind === 'write' && (
        <>
          <path d="M76 70 L80 118 M76 96 L104 96 L104 118" stroke={NAVY} strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          <rect x="128" y="88" width="128" height="6" rx="3" fill={NAVY} />
          <rect x="138" y="93" width="5" height="25" rx="2" fill={NAVY} />
          <rect x="240" y="93" width="5" height="25" rx="2" fill={NAVY} />
          <path d="M150 88 L158 78 L206 78 L198 88 Z" fill={PAPER} />
          <path className="bs-ink" d="M162 84 L190 84" stroke={DUSK} strokeWidth="2" strokeLinecap="round" />
          <rect x="222" y="74" width="12" height="14" rx="3" fill={CREAM} />
          <rect x="222" y="78" width="12" height="3" fill={ORANGE} />
          <Person x={96} seated />
          <g className="bs-move fast" style={{ transformOrigin: '104px 67px' }}>
            <path d="M103 67 C120 80 140 84 166 82" stroke={DUSK} strokeWidth="6" strokeLinecap="round" fill="none" />
            <path d="M168 81 L176 70" stroke={ORANGE} strokeWidth="3" strokeLinecap="round" />
            <circle cx="167" cy="82" r="3.6" fill={SKIN} />
          </g>
        </>
      )}
      {kind === 'run' && (
        <>
          <rect x="172" y="36" width="52" height="82" rx="6" fill={NAVY} />
          {[46, 70, 94].map((y, i) => (
            <g key={y}>
              <rect x="180" y={y} width="36" height="16" rx="3" fill={DUSK} />
              <circle className={'bs-blink b' + i} cx="208" cy={y + 8} r="3" fill={[BLUE, GREEN, ASKS][i]} />
              <rect x="185" y={y + 6} width="14" height="3" rx="1.5" fill={CREAM} opacity="0.7" />
            </g>
          ))}
          <rect x="232" y="72" width="36" height="46" rx="5" fill={DUSK} />
          <circle className="bs-blink b1" cx="258" cy="84" r="2.6" fill={GREEN} />
          <circle className="bs-blink b2" cx="258" cy="96" r="2.6" fill={BLUE} />
          <Person x={120} />
          <g className="bs-move" style={{ transformOrigin: '128px 67px' }}>
            <path d="M127 67 L166 78" stroke={DUSK} strokeWidth="6" strokeLinecap="round" />
            <circle cx="167" cy="78" r="3.6" fill={SKIN} />
          </g>
        </>
      )}
    </svg>
  );
}
