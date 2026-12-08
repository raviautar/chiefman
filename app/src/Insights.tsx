import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { DotChart, figureSvg, KindBars, LEVEL_WORD, levelOf, MiniBars, SplitBar, StreakGrid, usual, WeekBars } from './Chart';
import type { Level } from './Chart';
import { ICON } from './icons';
import { Share, ShareSheet } from './ShareSheet';
import './insights.css';

// Insights: what his boxes did and how he works with them, counted on this
// Mac from the boxes' own logs (electron/insights.js). It takes the chat's
// place; the sidebar stays. Two tabs: Your usage, six cards each with one
// number and one chart, each opening in place into the week day by day; Your
// style, his profile and four cards in bold colours. Every card shares as a
// bold image card; a box's name never goes on one.

type Day = { w: number; c: number; a: number; d: number; m: number; b: number };
// One box's work on one day: minutes worked, cost, and each working spell
// (start and end, ms).
export type Job = { name: string | null; kind: string | null; min: number; c: number; spells: [number, number][] };
export type WeekDay = { day: string; min: number; c: number; jobs: Job[] };
export type InsightsData = {
  week?: WeekDay[];
  today: string;
  days: Day[];
  first: string | null;
  boxes7: number;
  kinds: Record<string, number>;
  kinds7: Record<string, number>;
  words: [string, number][];
  skills: [string, number][];
  peak: { dow: number; hour: number; n: number; near?: number[] } | null;
  busiest: { name: string; hours: number; weeks?: number[] } | null;
  messages: number;
  profile: { name: string | null; at: number; next: number; every: number };
};

type Bridge = {
  insights(what: string, arg?: unknown): Promise<{ data?: InsightsData | null; counting?: boolean }>;
  onEvent(cb: (ev: { type: string; data?: InsightsData | null; done?: number; total?: number }) => void): () => void;
};
const bridge = () => (window as unknown as { chiefman: Bridge }).chiefman;

// ---- open and close, from anywhere ----

let open = false;
const subs = new Set<() => void>();
// Esc closes what is on top: the share sheet, else an opened card, else
// Insights.
const escapes: (() => void)[] = [];
function setOpen(v: boolean) {
  if (open === v) return;
  open = v;
  subs.forEach((f) => f());
}
export function showInsights(v?: boolean) {
  setOpen(v ?? !open);
}
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
};
const isOpen = () => open;
export function useInsights(): [boolean, (v?: boolean) => void] {
  return [useSyncExternalStore(subscribe, isOpen), showInsights];
}
export function escOnTop(fn: () => void) {
  escapes.push(fn);
  return () => {
    const i = escapes.lastIndexOf(fn);
    if (i >= 0) escapes.splice(i, 1);
  };
}

// Registered as the module loads, so it runs before the app's own keys: Esc
// here never reaches a box (it would interrupt it). Cmd+I opens and closes;
// a key that goes to a box or a new one closes Insights on the way.
window.addEventListener(
  'keydown',
  (e) => {
    const cmd = e.metaKey && !e.altKey && !e.ctrlKey;
    if (cmd && !e.shiftKey && e.key.toLowerCase() === 'i') {
      e.preventDefault();
      e.stopImmediatePropagation();
      showInsights();
      return;
    }
    if (!open) return;
    if (cmd && /^([1-9knt[\]])$/i.test(e.key)) {
      setOpen(false);
      return;
    }
    if (e.key !== 'Escape' || e.metaKey) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const top = escapes[escapes.length - 1];
    if (top) top();
    else setOpen(false);
  },
  true,
);

// ---- colours and words ----

// The cards with coloured marks: the base for the marks, a darker one for
// small text on light (the base on dark, insights.css).
const C = {
  hours: ['#3e7bfa', '#2563eb'],
  boxes: ['#8b5cf6', '#6d28d9'],
  cost: ['#ff9e3d', '#b45309'],
} as const;
const KIND_COLOUR: Record<string, string> = { build: '#3e7bfa', fix: '#e5484d', review: '#8b5cf6', research: '#f5883a', write: '#14a39a', run: '#64748b' };
const KIND_NOUN: Record<string, string> = { build: 'new features', fix: 'bug fixes', review: 'reviews', research: 'research', write: 'writing', run: 'runs and releases' };
const KINDS = ['build', 'fix', 'review', 'research', 'write', 'run'];
// A profile's first line on his page, and the same in his own words on its
// share card.
const OPENING: Record<string, [string, string]> = {
  'The Delegator': ['You trust your boxes with the calls.', 'I hand over whole jobs'],
  'The Conductor': ['You run many boxes at once.', 'I run many boxes at once'],
  'The Night Owl': ['Your boxes work late with you.', 'My boxes work late with me'],
  'The Builder': ['You use your boxes to make new things.', 'I make new things with my boxes'],
  'The Fixer': ['You send your boxes after what is broken.', 'I send my boxes after what is broken'],
  'The Reviewer': ['Your boxes are your second pair of eyes.', 'My boxes are my second pair of eyes'],
  'The Explorer': ['You use your boxes to find things out.', 'I use my boxes to find things out'],
  'The Writer': ['Your boxes help you put things into words.', 'My boxes help me put things into words'],
  'The Operator': ['Your boxes keep things running.', 'My boxes keep things running'],
};
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const dateOf = (key: string) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
};
const short = (d: Date) => `${d.getDate()} ${MONTHS[d.getMonth()]}`;
const sum = (list: Day[], k: keyof Day) => list.reduce((t, d) => t + d[k], 0);
const hours = (h: number) => (h < 10 ? (Math.round(h * 10) / 10).toString() : Math.round(h).toString());
const money = (c: number) => (c < 10 ? `$${c.toFixed(2)}` : `$${Math.round(c).toLocaleString('en-US')}`);
const clock = (h: number) => (h === 0 ? '12 am' : h === 12 ? '12 pm' : h < 12 ? `${h} am` : `${h - 12} pm`);
// A space no line breaks at: "10 pm" stays whole on a card.
const TIE = String.fromCharCode(160);
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
// A day's number over its dot: hours, or minutes under six of them.
const dayHours = (h: number) => (h < 0.1 ? `${Math.max(1, Math.round(h * 60))}m` : `${h < 10 ? Math.round(h * 10) / 10 : Math.round(h)}h`);
const dayMoney = (c: number) => (c >= 1000 ? `$${(c / 1000).toFixed(1)}k` : c >= 1 ? `$${Math.round(c)}` : `$${c.toFixed(2)}`);
const span = (min: number) => (min < 1 ? '<1m' : min < 60 ? `${min}m` : `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m`);
const timeOf = (ms: number) => {
  const d = new Date(ms);
  const h = d.getHours();
  return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
};
const spellText = ([a, b]: [number, number]) => (timeOf(a) === timeOf(b) ? timeOf(a) : `${timeOf(a)} – ${timeOf(b)}`);
// A skill's name as words: "plain-english" reads "Plain English".
const skillName = (s: string) =>
  s
    .split(/[-_.]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(' ') || s;

const SPAN = 140;
const NONE: Day = { w: 0, c: 0, a: 0, d: 0, m: 0, b: 0 };

// Everything the cards show, worked out once per count.
function derive(data: InsightsData | null) {
  const days = data?.days?.length ? data.days : Array.from({ length: SPAN }, () => NONE);
  const n = days.length;
  const today = data ? dateOf(data.today) : new Date();
  const firstAt = data?.first ? n - 1 - Math.round((dateOf(data.today).getTime() - dateOf(data.first).getTime()) / 86400000) : n;
  const empty = !data || data.first == null;
  // The last seven days, for each of the last 28.
  const roll = (k: keyof Day) => days.map((_, i) => (i < 6 ? 0 : sum(days.slice(i - 6, i + 1), k))).slice(-28);
  // His usual range needs two weeks of history.
  const history = n - firstAt;
  const bandOf = (series: number[]) => (history >= 14 ? usual(series.slice(Math.max(0, 28 - (history - 6)))) : null);

  const h = roll('w');
  const c = roll('c');
  const week = days.slice(-7);
  // A day against his usual day: the middle half of the days with work in
  // the last four weeks.
  const dayBand = (k: keyof Day) => (history >= 14 ? usual(days.slice(Math.max(firstAt, n - 28)).map((d) => d[k]).filter((v) => v > 0)) : null);
  const letters = week.map((_, i) => DAY_LETTERS[new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6 + i).getDay()]);
  const a7 = sum(week, 'a');
  const d7 = Math.min(a7, sum(week, 'd'));
  const last28 = days.slice(-28);

  // Streak: days with work, today counting once it has some.
  const active = days.map((d) => d.w > 0 || d.m > 0);
  let streak = 0;
  for (let i = active[n - 1] ? n - 1 : n - 2; i >= 0 && active[i]; i--) streak++;
  let longest = 0;
  let run = 0;
  for (const on of active) {
    run = on ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  const worked = days.filter((d) => d.w > 0).map((d) => d.w).sort((x, y) => x - y);
  const q = (p: number) => worked[Math.floor((worked.length - 1) * p)] ?? 0;
  const levels = days.map((d) => (!d.w && !d.m ? 0 : d.w <= q(0.25) ? 1 : d.w <= q(0.5) ? 2 : d.w <= q(0.75) ? 3 : 4));

  const kinds = Object.entries(data?.kinds || {})
    .filter(([, v]) => v > 0)
    .sort((x, y) => y[1] - x[1])
    .map(([k, v]) => ({ word: k, n: v }));

  return {
    empty,
    letters,
    hours: { now: h[27], level: levelOf(h[27], bandOf(h)), days: week.map((d) => d.w), dayBand: dayBand('w'), month: sum(last28, 'w') },
    cost: { now: c[27], level: levelOf(c[27], bandOf(c)), days: week.map((d) => d.c), dayBand: dayBand('c') },
    asks: { now: a7, handed: d7, decided: a7 > 0 ? Math.round((d7 / a7) * 100) : null },
    boxes: { now: data?.boxes7 ?? 0, values: week.map((d) => d.b) },
    week: data?.week ?? [],
    streak: { now: streak, longest, levels, month: last28.filter((d) => d.w > 0 || d.m > 0).length },
    kinds: { rows: kinds, total: kinds.reduce((t, k) => t + k.n, 0) },
    today,
  };
}
type Derived = ReturnType<typeof derive>;

// The line over the cards: the week in one sentence.
function headline(m: Derived, busy: boolean) {
  if (busy) return "Counting your boxes' logs.";
  if (m.empty) return 'Your numbers show here once your boxes run.';
  const h = m.hours.now;
  if (!(h > 0)) return 'Your boxes have not worked this week.';
  const min = Math.max(1, Math.round(h * 60));
  const said = h < 1 ? `${min} ${plural(min, 'minute', 'minutes')}` : `${hours(h)} ${hours(h) === '1' ? 'hour' : 'hours'}`;
  const against = { above: ', more than your usual week', under: ', less than your usual week', usual: ', about your usual week' };
  return `Your boxes worked ${said}${m.hours.level ? against[m.hours.level] : ''}.`;
}

// ---- small parts ----

const Svg = ({ d, size = 16, width = 1.75 }: { d: string; size?: number; width?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
const SHARE = 'M12 14.5V3.5M7.5 7.5L12 3l4.5 4.5M5 12v6.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V12';
const LOCK = 'M6.5 10.5h11a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1zM8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3';

function ShareButton({ what, onShare }: { what: string; onShare: () => void }) {
  return (
    <button
      className="ins-share tip"
      data-tip="Share"
      aria-label={`Share ${what}`}
      onClick={(e) => {
        e.stopPropagation();
        onShare();
      }}
    >
      <Svg d={SHARE} />
    </button>
  );
}

// A Your usage card: a label, one number with a word or a chip beside it,
// one chart. It opens in place on a click: it takes the whole row and shows
// the week beside its chart. A second click or Esc folds it back.
function Tile({
  label,
  colour,
  num,
  word,
  level,
  chip,
  note,
  empty,
  onShare,
  open,
  onToggle,
  order,
  detail,
  children,
}: {
  label: string;
  colour?: readonly [string, string];
  num: string;
  word?: string;
  level?: Level | null;
  chip?: string | null;
  note: string;
  empty: boolean;
  onShare?: () => void;
  open: boolean;
  onToggle: () => void;
  order: number;
  detail: React.ReactNode;
  children?: React.ReactNode;
}) {
  const opens = !empty;
  return (
    <section
      className={'ins-card' + (empty ? ' ins-blank' : '') + (opens ? ' ins-opens' : '') + (opens && open ? ' ins-opened' : '')}
      style={{ '--k': colour?.[0], '--kt': colour?.[1], order } as React.CSSProperties}
      tabIndex={opens ? 0 : undefined}
      role={opens ? 'button' : undefined}
      aria-expanded={opens ? open : undefined}
      onClick={
        opens
          ? (e) => {
              if ((e.target as Element).closest('.ins-share, .ins-week') || window.getSelection()?.toString()) return;
              onToggle();
            }
          : undefined
      }
      onKeyDown={
        opens
          ? (e) => {
              if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
              e.preventDefault();
              onToggle();
            }
          : undefined
      }
    >
      <div className="ins-main">
        <span className="ins-label">{label}</span>
        {empty ? (
          <p className="ins-note">{note}</p>
        ) : (
          <div className="ins-num">
            <b>{num}</b>
            {word && <span className={'ins-word' + (level ? ' ins-lv-' + level : '')}>{word}</span>}
            {chip && <span className="ins-chip">{chip}</span>}
          </div>
        )}
        {children}
      </div>
      {onShare && !empty && <ShareButton what={label.toLowerCase()} onShare={onShare} />}
      {opens && open && detail}
    </section>
  );
}

// ---- the week, day by day ----

const KIND_ICON: Record<string, string> = {
  build: 'M4 13.5h7v6.5H4z M13 13.5h7v6.5h-7z M8.5 4h7v6.5h-7z',
  fix: ICON.wrench,
  review: ICON.eye,
  research: 'M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13z M15.5 15.5L20 20',
  write: 'M4 20h4L19 9l-4-4L4 16z M13.5 6.5l4 4',
  run: 'M8 5.5v13l10.5-6.5z',
};

function dayLabel(key: string, today: Date) {
  const d = dateOf(key);
  const ago = Math.round((new Date(today.getFullYear(), today.getMonth(), today.getDate(), 12).getTime() - d.getTime()) / 86400000);
  if (ago === 0) return 'Today';
  if (ago === 1) return 'Yesterday';
  return `${DAY_SHORT[d.getDay()]}, ${short(d)}`;
}

// Each day: one small date line with its time and cost, then a row per job:
// its kind, the box, each working spell, its time and cost. Box names show
// only here, on his own screen.
function WeekList({ week, today }: { week: WeekDay[]; today: Date }) {
  return (
    <div className="ins-week">
      {!week.length && <p className="ins-note">No work in the last seven days.</p>}
      {week.map((d) => (
        <div className="ins-day" key={d.day}>
          <div className="ins-dayline">
            <span className="ins-date">{dayLabel(d.day, today)}</span>
            <span className="ins-tm">{span(d.min)}</span>
            <span className="ins-cs">{money(d.c)}</span>
          </div>
          {d.jobs.map((j, i) => {
            const kind = j.kind && KIND_ICON[j.kind] ? j.kind : null;
            const shown = j.spells.length > 4 ? j.spells.slice(0, 3) : j.spells;
            const more = j.spells.length - shown.length;
            return (
              <div className="ins-job" key={i}>
                <span className="ins-jobicon tip" data-tip={kind ?? 'work'} style={{ background: kind ? KIND_COLOUR[kind] : '#64748b' }}>
                  <Svg d={kind ? KIND_ICON[kind] : ICON.window} size={14} />
                </span>
                <span className="ins-jobtext">
                  <span className="ins-jobname">{j.name || 'A box'}</span>
                  {shown.map((s, k) => (
                    <span className="ins-spell" key={k}>
                      {spellText(s)}
                    </span>
                  ))}
                  {more > 0 && <span className="ins-spell">and {more} more</span>}
                </span>
                <span className="ins-tm">{span(j.min)}</span>
                <span className="ins-cs">{money(j.c)}</span>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

// Two columns, three from 1180 wide, as insights.css lays the cards.
const WIDE = '(min-width: 1180px)';
const wideNow = () => window.matchMedia(WIDE).matches;
const onWide = (f: () => void) => {
  const q = window.matchMedia(WIDE);
  q.addEventListener('change', f);
  return () => q.removeEventListener('change', f);
};

// A paragraph of at most three lines; More opens the rest in place.
function Para({ text }: { text: string }) {
  const [all, setAll] = useState(false);
  const [long, setLong] = useState(false);
  const ref = useRef<HTMLParagraphElement>(null);
  // A narrower window may cut what a wide one showed whole.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setLong(el.scrollHeight > el.clientHeight + 2);
    check();
    const seen = new ResizeObserver(check);
    seen.observe(el);
    return () => seen.disconnect();
  }, [text]);
  return (
    <>
      <p ref={ref} className={'ins-para' + (all ? ' all' : '')}>
        {text}
      </p>
      {long && !all && (
        <button className="ins-more" onClick={() => setAll(true)}>
          More
        </button>
      )}
    </>
  );
}

// ---- the page ----

let last: InsightsData | null = null;
const TAB = 'chiefman.insights.tab';

// Always mounted; draws nothing while closed. at: the box or view the window
// is on; when he goes to another one, Insights closes.
export function Insights({ at }: { at: string }) {
  const [on] = useInsights();
  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (!on) {
      seen.current = null;
      return;
    }
    if (seen.current === null) seen.current = at;
    else if (seen.current !== at) setOpen(false);
  }, [on, at]);
  return on ? <Page /> : null;
}

function Page() {
  const [tab, setTab] = useState<'usage' | 'style'>(() => {
    try {
      return localStorage.getItem(TAB) === 'style' ? 'style' : 'usage';
    } catch {
      return 'usage';
    }
  });
  const [data, setData] = useState<InsightsData | null>(last);
  const [counting, setCounting] = useState<{ done: number; total: number } | null>(null);
  const [share, setShare] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    root.current?.focus();
    const b = bridge();
    if (!b?.insights) return;
    const off = b.onEvent((ev) => {
      if (ev.type === 'insights') {
        if (ev.data) {
          last = ev.data;
          setData(ev.data);
        }
        setCounting(null);
      } else if (ev.type === 'insights-progress') setCounting({ done: ev.done || 0, total: ev.total || 0 });
    });
    b.insights('read').then((r) => {
      if (r && r.data) {
        last = r.data;
        setData(r.data);
      }
      if (r && r.counting) setCounting((c) => c || { done: 0, total: 0 });
    });
    return off;
  }, []);

  const pick = (t: 'usage' | 'style') => {
    setTab(t);
    try {
      localStorage.setItem(TAB, t);
    } catch {}
  };

  const m = useMemo(() => derive(data), [data]);
  const shares = useMemo(() => shareSet(data, m), [data, m]);
  // The sheet opens on its first card: the one with the number he clicked.
  // The others follow in their own order.
  const set = useMemo(() => (share ? [...shares.filter((s) => s.id === share), ...shares.filter((s) => s.id !== share)] : shares), [shares, share]);
  const openShare = (id: string) => setShare(id);
  const busy = !!counting && !data;
  const empty = m.empty && !busy;
  const note = (s: string) => (busy ? 'Counting…' : s);

  return (
    <div className="insights" ref={root} tabIndex={-1} aria-label="Insights">
      <div className="ins-head">
        <h1>Insights</h1>
        <div className="ins-seg" role="tablist" aria-label="Insights">
          <button role="tab" aria-selected={tab === 'usage'} className={tab === 'usage' ? 'ins-on' : ''} onClick={() => pick('usage')}>
            Your usage
          </button>
          <button role="tab" aria-selected={tab === 'style'} className={tab === 'style' ? 'ins-on' : ''} onClick={() => pick('style')}>
            Your style
          </button>
        </div>
      </div>
      {counting && (
        <div className="ins-counting" role="status">
          <span>Counting your boxes' logs</span>
          <span className="ins-track">
            <i style={{ width: counting.total ? `${Math.round((counting.done / counting.total) * 100)}%` : '8%' }} />
          </span>
        </div>
      )}
      <div className="ins-scroll">
        {tab === 'usage' ? (
          <Usage m={m} empty={empty || busy} note={note} head={headline(m, busy)} onShare={openShare} />
        ) : (
          <Style data={data} m={m} empty={empty || busy} note={note} onShare={openShare} />
        )}
        <p className="ins-foot">
          <Svg d={LOCK} size={12} width={2} />
          Counted on this Mac from your boxes' own logs. Nothing leaves the laptop.
        </p>
      </div>
      {share && set.length > 0 && <ShareSheet set={set} name={`chiefman-${data?.today ?? 'insight'}`} onClose={() => setShare(null)} />}
    </div>
  );
}

const CARDS = ['hours', 'boxes', 'asks', 'cost', 'streak', 'kinds'] as const;
type CardId = (typeof CARDS)[number];

function Usage({ m, empty, note, head, onShare }: { m: Derived; empty: boolean; note: (s: string) => string; head: string; onShare: (id: string) => void }) {
  const noKinds = empty || !m.kinds.rows.length;
  const kindRows = noKinds ? KINDS.map((k) => ({ word: k, n: 0 })) : m.kinds.rows;
  const [opened, setOpened] = useState<CardId | null>(null);
  const wide = useSyncExternalStore(onWide, wideNow);
  useEffect(() => (opened ? escOnTop(() => setOpened(null)) : undefined), [opened]);
  // The opened card keeps its row: it moves before the cards left of it, so
  // it stays where he clicked, and they follow under it.
  const cols = wide ? 3 : 2;
  const order = (id: CardId) => {
    const i = CARDS.indexOf(id);
    if (!opened || id !== opened) return i * 2;
    return Math.floor(i / cols) * cols * 2 - 1;
  };
  const card = (id: CardId) => ({
    open: opened === id,
    onToggle: () => setOpened((o) => (o === id ? null : id)),
    order: order(id),
    detail: <WeekList week={m.week} today={m.today} />,
  });
  const streakDays = `${m.streak.now} ${plural(m.streak.now, 'day', 'days')}`;
  return (
    <>
      <div className="ins-topline">
        <span className="ins-kicker">This week</span>
        <h2 className="ins-headline">{head}</h2>
      </div>
      <div className="ins-grid">
        <Tile
          label="Hours your boxes worked"
          colour={C.hours}
          num={`${hours(m.hours.now)} h`}
          word={m.hours.level ? LEVEL_WORD[m.hours.level] : 'this week'}
          level={m.hours.level}
          empty={empty}
          note={note('The hours your boxes work each day, once they run.')}
          onShare={() => onShare('week')}
          {...card('hours')}
        >
          <DotChart values={m.hours.days} labels={m.letters} band={m.hours.dayBand} format={dayHours} empty={empty} />
        </Tile>
        <Tile
          label="Boxes run"
          colour={C.boxes}
          num={String(m.boxes.now)}
          word="this week"
          empty={empty}
          note={note('How many boxes work each day, once they run.')}
          onShare={() => onShare('week')}
          {...card('boxes')}
        >
          <WeekBars values={m.boxes.values} labels={m.letters} empty={empty} />
        </Tile>
        <Tile
          label="Asks you answered"
          num={String(m.asks.now)}
          word={m.asks.decided == null ? 'this week' : undefined}
          chip={m.asks.decided != null ? `You decided ${m.asks.decided}%` : null}
          empty={empty}
          note={note('The questions your boxes asked you, and how many you handed back.')}
          onShare={() => onShare('week')}
          {...card('asks')}
        >
          <SplitBar answered={m.asks.now - m.asks.handed} handed={m.asks.handed} empty={empty} />
        </Tile>
        <Tile
          label="Cost this week"
          colour={C.cost}
          num={money(m.cost.now)}
          word={m.cost.level ? LEVEL_WORD[m.cost.level] : undefined}
          level={m.cost.level}
          empty={empty}
          note={note('What your boxes cost each day, from their own logs.')}
          onShare={() => onShare('cost')}
          {...card('cost')}
        >
          <DotChart values={m.cost.days} labels={m.letters} band={m.cost.dayBand} format={dayMoney} empty={empty} />
        </Tile>
        <Tile
          label="Streak"
          num={streakDays}
          word="in a row"
          empty={empty}
          note={note('The days your boxes worked, twenty weeks of them.')}
          onShare={() => onShare('streak')}
          {...card('streak')}
        >
          <StreakGrid levels={m.streak.levels} today={m.today} empty={empty} />
        </Tile>
        <Tile
          label="What the work was"
          num={String(m.kinds.total)}
          word={`${plural(m.kinds.total, 'job', 'jobs')} in four weeks`}
          empty={noKinds}
          note={note('What you ask your boxes for: build, fix, review, research, write or run.')}
          onShare={() => onShare('kinds')}
          {...card('kinds')}
        >
          <KindBars rows={kindRows} empty={noKinds} />
        </Tile>
      </div>
    </>
  );
}

function profileText(data: InsightsData, m: Derived) {
  const name = data.profile.name || '';
  const [k1, k2] = m.kinds.rows;
  const parts = [OPENING[name]?.[0] || ''];
  if (k1) parts.push(`Most of what you hand them is ${KIND_NOUN[k1.word] || k1.word}${k2 ? `, then ${KIND_NOUN[k2.word] || k2.word}` : ''}.`);
  parts.push(
    `This week they worked ${hours(m.hours.now)} hours across ${m.boxes.now} ${plural(m.boxes.now, 'box', 'boxes')}${
      m.asks.decided != null ? `, and you handed back ${m.asks.decided}% of their questions` : ''
    }.`,
  );
  return parts.filter(Boolean).join(' ');
}

// A Your style card: one insight in its own bold colour, with a small chart
// whose one lit bar is the insight.
function NoteCard({
  label,
  tone,
  big,
  line,
  bars,
  lit,
  empty,
  note,
  onShare,
}: {
  label: string;
  tone: 'tomato' | 'pine' | 'tangerine' | 'violet';
  big?: string;
  line?: string;
  bars: number[];
  lit: number;
  empty: boolean;
  note: string;
  onShare?: () => void;
}) {
  return (
    <section className={`ins-notecard ins-${tone}` + (empty ? ' ins-blank' : '')}>
      <span className="ins-label">{label}</span>
      {empty ? <p className="ins-note">{note}</p> : <span className="ins-big">{big}</span>}
      <MiniBars values={empty || !bars.length ? [3, 5, 4, 7, 6, 9, 8, 10] : bars} lit={empty ? -1 : lit} />
      {!empty && <span className="ins-line">{line}</span>}
      {onShare && !empty && <ShareButton what={label.toLowerCase()} onShare={onShare} />}
    </section>
  );
}

const FIGURE = figureSvg();
const times = (n: number) => `${n} ${plural(n, 'time', 'times')} so far`;
// Eight bars, the most of a list last, so its bar closes the row.
const rising = (list: [string, number][]) => {
  const top = list
    .slice(0, 8)
    .map(([, n]) => n)
    .reverse();
  return [...new Array(8 - top.length).fill(0), ...top];
};

function Style({ data, m, empty, note, onShare }: { data: InsightsData | null; m: Derived; empty: boolean; note: (s: string) => string; onShare: (id: string) => void }) {
  const p = data?.profile;
  const named = !!(data && p && p.name);
  const fill = p ? Math.min(100, Math.max(4, ((p.every - p.next) / p.every) * 100)) : 0;
  const words = data?.words || [];
  const skills = data?.skills || [];
  const peak = data?.peak;
  const busiest = data?.busiest;
  const weeks = busiest?.weeks || [];
  return (
    <div className="ins-style">
      <section className={'ins-profile' + (named ? '' : ' ins-blank')}>
        <div className="ins-profile-text">
          <span className="ins-label">Your style</span>
          <h2 className="ins-name">{named ? p!.name : 'Your style'}</h2>
          {named ? <Para text={profileText(data!, m)} /> : <p className="ins-note">{note('A name for how you work with your boxes, after 20 messages to them.')}</p>}
          {data && p && (
            <div className="ins-next">
              <span className="ins-track">
                <i style={{ width: `${fill}%` }} />
              </span>
              <span>
                {named ? 'Your next insight' : 'Your style shows'} in {p.next} more {plural(p.next, 'message', 'messages')}
              </span>
            </div>
          )}
        </div>
        <span className="ins-figure" dangerouslySetInnerHTML={{ __html: FIGURE }} />
        {named && <ShareButton what="your style" onShare={() => onShare('profile')} />}
      </section>
      <div className="ins-notes">
        <NoteCard
          label="Most sent words"
          tone="tomato"
          big={words[0] && `“${words[0][0]}”`}
          line={words[0] && times(words[0][1])}
          bars={rising(words)}
          lit={7}
          empty={empty || !words[0]}
          note={note('The words you send your boxes most.')}
          onShare={() => onShare('words')}
        />
        <NoteCard
          label="Most used skill"
          tone="pine"
          big={skills[0] && skillName(skills[0][0])}
          line={skills[0] && times(skills[0][1])}
          bars={rising(skills)}
          lit={7}
          empty={empty || !skills[0]}
          note={note('The skill your boxes run most for you.')}
          onShare={words[0] ? () => onShare('words') : undefined}
        />
        <NoteCard
          label="Peak time"
          tone="tangerine"
          big={peak ? `${DAY_NAMES[peak.dow]}, ${clock(peak.hour).replace(' ', TIE)}` : undefined}
          line="when your boxes hear from you most"
          bars={peak?.near || []}
          lit={5}
          empty={empty || !peak}
          note={note('When your boxes hear from you most.')}
          onShare={() => onShare('peak')}
        />
        {/* Its name shows here, on his own screen; its share card has none. */}
        <NoteCard
          label="Busiest box"
          tone="violet"
          big={busiest?.name}
          line={busiest ? `${hours(busiest.hours)} ${hours(busiest.hours) === '1' ? 'hour' : 'hours'} in four weeks` : undefined}
          bars={weeks}
          lit={weeks.indexOf(Math.max(...weeks))}
          empty={empty || !busiest}
          note={note('The box that worked the most hours, once boxes run.')}
          onShare={() => onShare('busiest')}
        />
      </div>
    </div>
  );
}

// ---- the share set: one bold card per insight, never a box name ----

function shareSet(data: InsightsData | null, m: Derived): Share[] {
  if (!data || m.empty) return [];
  const out: Share[] = [];
  const kinds = m.kinds.rows;
  out.push({
    id: 'week',
    title: 'My week with chiefman',
    label: 'My week with chiefman',
    bg: '#ff5a43',
    big: `${hours(m.hours.now)} h`,
    sub: 'my boxes worked for me',
    pairs: [
      [String(m.boxes.now), plural(m.boxes.now, 'box run', 'boxes run')],
      [String(m.asks.now), plural(m.asks.now, 'ask answered', 'asks answered')],
    ],
  });
  if (data.profile.name)
    out.push({
      id: 'profile',
      title: 'My style',
      label: 'My style',
      bg: '#ff9e3d',
      ink: true,
      fig: true,
      big: data.profile.name,
      sub: OPENING[data.profile.name]?.[1] || 'how I work with my boxes',
      pairs: [...(m.asks.decided != null ? ([[`${m.asks.decided}%`, 'handed back']] as [string, string][]) : []), [String(m.streak.now), 'day streak']],
    });
  if (data.peak)
    out.push({
      id: 'peak',
      title: 'My peak time',
      label: 'My peak time',
      bg: '#0d4a3e',
      big: `${DAY_SHORT[data.peak.dow]}, ${clock(data.peak.hour)}`,
      sub: 'when my boxes hear from me most',
      pairs: kinds.slice(0, 2).map((k) => [String(k.n), `${k.word} ${plural(k.n, 'job', 'jobs')}`]),
    });
  if (data.words[0])
    out.push({
      id: 'words',
      title: 'Most sent',
      label: 'Most sent',
      bg: '#ffb2ec',
      ink: true,
      big: `“${data.words[0][0]}”`,
      sub: times(data.words[0][1]),
      pairs: data.skills.slice(0, 2).map(([s, n]) => [String(n), skillName(s)]),
    });
  out.push({
    id: 'streak',
    title: 'My streak',
    label: 'My streak',
    bg: '#3e7bfa',
    big: `${m.streak.now} ${plural(m.streak.now, 'day', 'days')}`,
    sub: 'in a row with my boxes',
    pairs: [
      [String(m.streak.longest), plural(m.streak.longest, 'day at the longest', 'days at the longest')],
      [String(m.streak.month), 'days in four weeks'],
    ],
  });
  if (m.cost.now > 0)
    out.push({
      id: 'cost',
      title: 'What my week cost',
      label: 'What my week cost',
      bg: '#ff9e3d',
      ink: true,
      big: money(m.cost.now),
      sub: 'for a week of work by my boxes',
      pairs: [...(m.hours.now >= 0.1 ? ([[money(m.cost.now / m.hours.now), 'an hour of work']] as [string, string][]) : []), [money(m.cost.now / 7), 'a day']],
    });
  if (kinds.length)
    out.push({
      id: 'kinds',
      title: 'What my boxes did',
      label: 'What my boxes did',
      bg: '#0d4a3e',
      big: `${m.kinds.total} ${plural(m.kinds.total, 'job', 'jobs')}`,
      sub: 'in four weeks',
      pairs: kinds.slice(0, 3).map((k) => [String(k.n), k.word]),
    });
  // The busiest box by its hours alone: its name stays on his own screen.
  const busy = data.busiest;
  if (busy && busy.hours > 0) {
    const best = Math.max(0, ...(busy.weeks || []));
    const part = m.hours.month > 0 ? Math.min(100, Math.round((busy.hours / m.hours.month) * 100)) : 0;
    out.push({
      id: 'busiest',
      title: 'My busiest box',
      label: 'My busiest box',
      bg: '#8b5cf6',
      big: `${hours(busy.hours)} h`,
      sub: 'one box worked this much in four weeks',
      pairs: [...(part > 0 ? ([[`${part}%`, 'of all the work']] as [string, string][]) : []), ...(best > 0 ? ([[`${hours(best)} h`, 'in its best week']] as [string, string][]) : [])],
    });
  }
  return out;
}
