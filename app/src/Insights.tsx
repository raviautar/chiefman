import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { DotChart, figureShapes, figureSvg, KindBars, LineChart, StreakGrid, usual, WeekBars } from './Chart';
import { ICON } from './icons';
import { Share, ShareSheet } from './ShareSheet';
import './insights.css';

// Insights: what his boxes did and how he works with them, counted on this
// Mac from the boxes' own logs (electron/insights.js). It takes the chat's
// place; the sidebar stays. Two tabs: Your usage, six small cards each with
// one number and one chart over his usual range; Your style, his profile and
// four small cards. Every card shares as a bold image card.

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
  peak: { dow: number; hour: number; n: number } | null;
  busiest: { name: string; hours: number } | null;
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
// Esc closes what is on top: the share sheet, else Insights.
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

// Each card its own colour: the base for marks, a darker one for small text
// on light (the base on dark, insights.css).
const C = {
  hours: ['#3e7bfa', '#2563eb'],
  boxes: ['#8b5cf6', '#6d28d9'],
  asks: ['#f5883a', '#c2410c'],
  cost: ['#14a39a', '#0f766e'],
  streak: ['#0d4a3e', '#0d4a3e'],
  kinds: ['#ff5a43', '#c8341f'],
  words: ['#e5559f', '#be185d'],
  skill: ['#5b5fe6', '#4338ca'],
  peak: ['#ff9e3d', '#c2410c'],
  busiest: ['#3e7bfa', '#2563eb'],
  profile: ['#8b5cf6', '#6d28d9'],
} as const;
const KIND_COLOUR: Record<string, string> = { build: '#3e7bfa', fix: '#e5484d', review: '#8b5cf6', research: '#f5883a', write: '#14a39a', run: '#64748b' };
const KIND_NOUN: Record<string, string> = { build: 'new features', fix: 'bug fixes', review: 'reviews', research: 'research', write: 'writing', run: 'runs and releases' };
const OPENING: Record<string, string> = {
  'The Delegator': 'You trust your boxes with the calls.',
  'The Conductor': 'You run many boxes at once.',
  'The Night Owl': 'Your boxes work late with you.',
  'The Builder': 'You use your boxes to make new things.',
  'The Fixer': 'You send your boxes after what is broken.',
  'The Reviewer': 'Your boxes are your second pair of eyes.',
  'The Explorer': 'You use your boxes to find things out.',
  'The Writer': 'Your boxes help you put things into words.',
  'The Operator': 'Your boxes keep things running.',
};
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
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
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
// A day's number over its dot: hours, or minutes under six of them.
const dayHours = (h: number) => (h < 0.1 ? `${Math.max(1, Math.round(h * 60))}m` : `${h < 10 ? Math.round(h * 10) / 10 : Math.round(h)}h`);
const dayMoney = (c: number) => (c >= 1000 ? `$${(c / 1000).toFixed(1)}k` : c >= 1 ? `$${Math.round(c)}` : `$${c.toFixed(2)}`);
const span = (min: number) => (min < 1 ? '<1m' : min < 60 ? `${min}m` : `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m`);
const at = (ms: number) => {
  const d = new Date(ms);
  const h = d.getHours();
  return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
};
const spellText = ([a, b]: [number, number]) => (at(a) === at(b) ? at(a) : `${at(a)} – ${at(b)}`);
const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const SPAN = 112;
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
  const word = (v: number, band: [number, number] | null) => (!band ? null : v > band[1] ? 'Above usual' : v < band[0] ? 'Below usual' : 'Usual');
  const ago = (k: number) => short(new Date(today.getFullYear(), today.getMonth(), today.getDate() - k, 12));
  const labels: [string, string, string] = [ago(27), ago(14), 'Today'];

  const h = roll('w');
  const hBand = bandOf(h);
  const c = roll('c');
  const cBand = bandOf(c);
  const a = roll('a');
  const aBand = bandOf(a);
  const week = days.slice(-7);
  // A day against his usual day: the middle half of the days with work in
  // the last four weeks.
  const dayBand = (k: keyof Day) => (history >= 14 ? usual(days.slice(Math.max(firstAt, n - 28)).map((d) => d[k]).filter((v) => v > 0)) : null);
  const letters = week.map((_, i) => DAY_LETTERS[new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6 + i).getDay()]);
  const a7 = sum(week, 'a');
  const d7 = sum(week, 'd');
  const last28 = days.slice(-28);
  const a28 = sum(last28, 'a');
  const decided = a7 >= 3 ? Math.round((d7 / a7) * 100) : a28 > 0 ? Math.round((sum(last28, 'd') / a28) * 100) : null;
  const bBand = history >= 14 ? usual(days.slice(Math.max(firstAt, n - 28)).map((d) => d.b)) : null;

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
    .map(([k, v]) => ({ word: k, n: v, colour: KIND_COLOUR[k] || '#64748b' }));
  const kindsTotal = kinds.reduce((t, k) => t + k.n, 0);

  return {
    empty,
    labels,
    letters,
    hours: { now: h[27], word: word(h[27], hBand), days: week.map((d) => d.w), dayBand: dayBand('w') },
    cost: { now: c[27], word: word(c[27], cBand), days: week.map((d) => d.c), dayBand: dayBand('c') },
    asks: { now: a7, series: a, band: aBand, word: word(a7, aBand), decided },
    boxes: { now: data?.boxes7 ?? 0, values: week.map((d) => d.b), band: bBand, labels: letters },
    week: data?.week ?? [],
    streak: { now: streak, longest, levels, todayDow: today.getDay() },
    kinds: { rows: kinds, total: kindsTotal, top: kinds[0] ? Math.round((kinds[0].n / Math.max(1, kindsTotal)) * 100) : 0 },
    today,
  };
}
type Derived = ReturnType<typeof derive>;

// ---- small parts ----

const Svg = ({ d, size = 16 }: { d: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
const SHARE = 'M12 3.5v11 M8 7.5l4-4 4 4 M6.5 11H6a1.5 1.5 0 0 0-1.5 1.5v6A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5v-6A1.5 1.5 0 0 0 18 11h-.5';
const CLOSE = 'M6 6l12 12M18 6L6 18';
const BARS = 'M5 20v-5 M12 20V9 M19 20V4';

// The sidebar foot's button: Insights, on while it is open.
export function InsightsButton({ className = '' }: { className?: string }) {
  const [on] = useInsights();
  return (
    <button className={`ins-glass ins-open tip up ${className}${on ? ' ins-on' : ''}`} data-tip="Insights  ⌘I" aria-label="Insights" aria-pressed={on} onClick={() => showInsights()}>
      <Svg d={BARS} />
    </button>
  );
}
export const InsightsIcon = () => <Svg d={BARS} />;

// A Your usage card opens in place on a click: it takes the whole row and
// shows the week beside its chart. A second click or Esc folds it back.
function Tile({
  label,
  colour,
  value,
  unit,
  status,
  note,
  empty,
  onShare,
  className = '',
  open,
  onToggle,
  order,
  detail,
  children,
}: {
  label: string;
  colour: readonly [string, string];
  value?: string;
  unit?: string;
  status?: string | null;
  note: string;
  empty: boolean;
  onShare?: () => void;
  className?: string;
  open?: boolean;
  onToggle?: () => void;
  order?: number;
  detail?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const opens = !!onToggle && !empty;
  return (
    <section
      className={'ins-card ' + className + (empty ? ' ins-blank' : '') + (opens ? ' ins-opens' : '') + (opens && open ? ' ins-opened' : '')}
      style={{ '--k': colour[0], '--kt': colour[1], order } as React.CSSProperties}
      tabIndex={opens ? 0 : undefined}
      role={opens ? 'button' : undefined}
      aria-expanded={opens ? !!open : undefined}
      aria-label={opens ? `${label}: the week, day by day` : undefined}
      onClick={
        opens
          ? (e) => {
              if ((e.target as Element).closest('.ins-share, .ins-week') || window.getSelection()?.toString()) return;
              onToggle!();
            }
          : undefined
      }
      onKeyDown={
        opens
          ? (e) => {
              if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
              e.preventDefault();
              onToggle!();
            }
          : undefined
      }
    >
      <div className="ins-main">
        <div className="ins-top">
          <span className="ins-label">{label}</span>
          {onShare && !empty && (
            <button
              className="ins-glass ins-share tip"
              data-tip="Share"
              aria-label={`Share ${label.toLowerCase()}`}
              onClick={(e) => {
                e.stopPropagation();
                onShare();
              }}
            >
              <Svg d={SHARE} size={14} />
            </button>
          )}
        </div>
        {empty ? (
          <p className="ins-note">{note}</p>
        ) : (
          <div className="ins-num">
            <b>{value}</b>
            {unit && <span className="ins-unit">{unit}</span>}
            {status && <span className="ins-status">{status}</span>}
          </div>
        )}
        {children}
      </div>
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
  useEffect(() => {
    const el = ref.current;
    if (el) setLong(el.scrollHeight > el.clientHeight + 2);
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
        <button className="ins-glass ins-close tip" data-tip="Close  Esc" aria-label="Close Insights" onClick={() => setOpen(false)}>
          <Svg d={CLOSE} />
        </button>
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
        {tab === 'usage' ? <Usage m={m} empty={empty || busy} note={note} onShare={openShare} /> : <Style data={data} m={m} empty={empty || busy} busy={busy} onShare={openShare} />}
        <p className="ins-foot">Counted on this Mac from your boxes' own logs. Nothing leaves it.</p>
      </div>
      {share && shares.length > 0 && (
        <ShareSheet
          set={shares}
          start={Math.max(0, shares.findIndex((s) => s.id === share))}
          foot={short(m.today) + ' ' + m.today.getFullYear()}
          name={`chiefman-${data?.today ?? 'insight'}`}
          onClose={() => setShare(null)}
        />
      )}
    </div>
  );
}

const CARDS = ['hours', 'boxes', 'asks', 'cost', 'streak', 'kinds'] as const;
type CardId = (typeof CARDS)[number];

function Usage({ m, empty, note, onShare }: { m: Derived; empty: boolean; note: (s: string) => string; onShare: (id: string) => void }) {
  const kindRows = m.kinds.rows.length ? m.kinds.rows : ['build', 'fix', 'research'].map((k) => ({ word: k, n: 0, colour: KIND_COLOUR[k] }));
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
  return (
    <div className="ins-grid">
      <Tile
        label="Hours worked"
        colour={C.hours}
        value={hours(m.hours.now)}
        unit="h this week"
        status={m.hours.word}
        empty={empty}
        note={note('The hours your boxes work each week, once they run.')}
        onShare={() => onShare('week')}
        {...card('hours')}
      >
        <DotChart values={m.hours.days} labels={m.letters} band={m.hours.dayBand} format={dayHours} empty={empty} />
      </Tile>
      <Tile
        label="Boxes run"
        colour={C.boxes}
        value={String(m.boxes.now)}
        unit={plural(m.boxes.now, 'box this week', 'boxes this week')}
        empty={empty}
        note={note('How many boxes work each day, once they run.')}
        onShare={() => onShare('week')}
        {...card('boxes')}
      >
        <WeekBars values={m.boxes.values} labels={m.boxes.labels} band={m.boxes.band} colour={C.boxes[0]} empty={empty} />
      </Tile>
      <Tile
        label="Asks answered"
        colour={C.asks}
        value={String(m.asks.now)}
        unit="this week"
        status={m.asks.word}
        empty={empty}
        note={note('The questions your boxes asked you, and how many you let them decide.')}
        onShare={() => onShare('week')}
        {...card('asks')}
      >
        {!empty && m.asks.decided != null && <span className="ins-chip">Handed back: {m.asks.decided}%</span>}
        <LineChart values={m.asks.series} band={m.asks.band} colour={C.asks[0]} labels={m.labels} empty={empty} chip={`This week: ${m.asks.now}`} />
      </Tile>
      {/* No share: cost never goes on a share card. */}
      <Tile
        label="Cost"
        colour={C.cost}
        value={money(m.cost.now)}
        unit="this week"
        status={m.cost.word}
        empty={empty}
        note={note('What your boxes cost each week, from their own logs.')}
        {...card('cost')}
      >
        <DotChart values={m.cost.days} labels={m.letters} band={m.cost.dayBand} format={dayMoney} empty={empty} />
      </Tile>
      <Tile
        label="Streak"
        colour={C.streak}
        className="ins-streakcard"
        value={String(m.streak.now)}
        unit={plural(m.streak.now, 'day in a row', 'days in a row')}
        empty={empty}
        note={note('The days your boxes worked, sixteen weeks of them.')}
        onShare={() => onShare('streak')}
        {...card('streak')}
      >
        {!empty && <span className="ins-chip">Longest: {m.streak.longest} days</span>}
        <StreakGrid levels={m.streak.levels} colour="var(--ins-streak)" todayDow={m.streak.todayDow} empty={empty} />
      </Tile>
      <Tile
        label="What the work was"
        colour={C.kinds}
        value={`${m.kinds.top}%`}
        unit={m.kinds.rows[0]?.word ?? ''}
        empty={empty || !m.kinds.rows.length}
        note={note('What you ask your boxes for: build, fix, review, research, write or run.')}
        onShare={() => onShare('kinds')}
        {...card('kinds')}
      >
        <KindBars rows={kindRows} empty={empty || !m.kinds.rows.length} />
      </Tile>
    </div>
  );
}

function profileText(data: InsightsData, m: Derived) {
  const name = data.profile.name || '';
  const [k1, k2] = m.kinds.rows;
  const parts = [OPENING[name] || ''];
  if (k1) parts.push(`Most of what you hand them is ${KIND_NOUN[k1.word] || k1.word}${k2 ? `, then ${KIND_NOUN[k2.word] || k2.word}` : ''}.`);
  parts.push(
    `This week they worked ${hours(m.hours.now)} hours across ${m.boxes.now} ${plural(m.boxes.now, 'box', 'boxes')}${
      m.asks.decided != null ? `, and you let them decide ${m.asks.decided}% of their questions` : ''
    }.`,
  );
  return parts.filter(Boolean).join(' ');
}

function marksOf(m: Derived) {
  return m.kinds.rows.slice(0, 3).map((k) => ({ colour: k.colour, share: k.n / Math.max(1, m.kinds.total) }));
}

function Style({ data, m, empty, busy, onShare }: { data: InsightsData | null; m: Derived; empty: boolean; busy: boolean; onShare: (id: string) => void }) {
  const p = data?.profile;
  const named = !!(data && p && p.name);
  const figure = useMemo(() => figureSvg(figureShapes(named ? marksOf(m) : [])), [named, m]);
  const fill = p ? Math.min(100, Math.max(4, ((p.every - p.next) / p.every) * 100)) : 0;
  const [w1, w2, w3] = data?.words || [];
  const skill = data?.skills?.[0];
  const peak = data?.peak;
  const busiest = data?.busiest;
  const note = (s: string) => (busy ? 'Counting…' : s);
  return (
    <div className="ins-style">
      {data && p && (
        <div className="ins-next">
          <span className="ins-track">
            <i style={{ width: `${fill}%` }} />
          </span>
          <span>{named ? `Made ${short(new Date(p.at))}` : 'Your profile'}</span>
          <span>
            {named ? 'Next profile in' : 'Shows in'} {p.next} more {plural(p.next, 'message', 'messages')}
          </span>
        </div>
      )}
      <section className={'ins-card ins-profile' + (named ? '' : ' ins-blank')} style={{ '--k': C.profile[0], '--kt': C.profile[1] } as React.CSSProperties}>
        <div className="ins-profile-text">
          <div className="ins-top">
            <span className="ins-label">Your profile</span>
          </div>
          <h2 className="ins-name">{named ? p!.name : 'Your profile'}</h2>
          {named ? <Para text={profileText(data!, m)} /> : <p className="ins-note">{note('A name for how you work with your boxes, after 20 messages to them.')}</p>}
        </div>
        <span className="ins-figure" dangerouslySetInnerHTML={{ __html: figure }} />
        {named && (
          <button className="ins-glass ins-share tip" data-tip="Share" aria-label="Share your profile" onClick={() => onShare('profile')}>
            <Svg d={SHARE} size={14} />
          </button>
        )}
      </section>
      <div className="ins-grid ins-two">
        <Tile label="Most sent words" colour={C.words} empty={empty || !w1} note={note('The words you send your boxes most.')} onShare={() => onShare('words')} className="ins-quotecard">
          {w1 && !empty && (
            <>
              <div className="ins-quote">“{w1[0]}”</div>
              <p className="ins-line">
                {w2 ? `Then “${w2[0]}”${w3 ? ` and “${w3[0]}”` : ''}. ` : ''}
                {w1[1]} times so far.
              </p>
            </>
          )}
        </Tile>
        <Tile label="Most used skill" colour={C.skill} empty={empty || !skill} note={note('The skill your boxes run most for you.')} onShare={() => onShare('words')} className="ins-quotecard">
          {skill && !empty && (
            <>
              <div className="ins-quote ins-plain">/{skill[0]}</div>
              <p className="ins-line">
                Used {skill[1]} {plural(skill[1], 'time', 'times')}.
              </p>
            </>
          )}
        </Tile>
        <Tile label="Your peak time" colour={C.peak} empty={empty || !peak} note={note('When your boxes hear from you most.')} onShare={() => onShare('peak')} className="ins-quotecard">
          {peak && !empty && (
            <>
              <div className="ins-quote ins-plain">
                {DAY_NAMES[peak.dow]} at {clock(peak.hour)}
              </div>
              <p className="ins-line">Your boxes hear from you most then.</p>
            </>
          )}
        </Tile>
        {/* No share: box names never go on a share card. */}
        <Tile label="Busiest box" colour={C.busiest} empty={empty || !busiest} note={note('The box that worked the most hours, once boxes run.')} className="ins-quotecard">
          {busiest && !empty && (
            <>
              <div className="ins-quote ins-plain">{busiest.name}</div>
              <p className="ins-line">{hours(busiest.hours)} hours of work in four weeks.</p>
            </>
          )}
        </Tile>
      </div>
    </div>
  );
}

// ---- the share set: one bold card per insight, never a box name ----

function shareSet(data: InsightsData | null, m: Derived): Share[] {
  if (!data || m.empty) return [];
  const out: Share[] = [];
  out.push({
    id: 'week',
    kind: 'numbers',
    title: 'My boxes this week',
    bg: '#ff5a43',
    rows: [
      [`${hours(m.hours.now)} h`, 'of work'],
      [String(m.boxes.now), plural(m.boxes.now, 'box', 'boxes')],
      [String(m.asks.now), plural(m.asks.now, 'ask answered', 'asks answered')],
    ],
  });
  if (data.profile.name)
    out.push({ id: 'profile', kind: 'profile', title: 'My chiefman profile', bg: '#0d4a3e', name: data.profile.name, label: 'Profile', text: profileText(data, m), marks: marksOf(m) });
  if (data.peak)
    out.push({
      id: 'peak',
      kind: 'quote',
      title: 'When I work most',
      bg: '#ff9e3d',
      ink: true,
      head: `${DAY_NAMES[data.peak.dow]} at ${clock(data.peak.hour)}`,
      label: 'Peak time',
      text: `My boxes hear from me most then. This week they worked ${hours(m.hours.now)} hours, and they worked ${m.streak.now} ${plural(m.streak.now, 'day', 'days')} in a row.`,
    });
  if (m.kinds.rows.length) out.push({ id: 'kinds', kind: 'bars', title: 'What my boxes did', bg: '#3e7bfa', label: 'The last four weeks', rows: m.kinds.rows });
  out.push({
    id: 'streak',
    kind: 'grid',
    title: 'My streak',
    bg: '#8b5cf6',
    rows: [
      [String(m.streak.now), plural(m.streak.now, 'day in a row', 'days in a row')],
      [String(m.streak.longest), plural(m.streak.longest, 'day at the longest', 'days at the longest')],
    ],
    levels: m.streak.levels,
    todayDow: m.streak.todayDow,
    colour: '#8b5cf6',
  });
  const words = data.words.slice(0, 3).map(([w]) => `“${w}”`);
  const skill = data.skills[0];
  if (words.length)
    out.push({
      id: 'words',
      kind: 'quote',
      title: 'My words',
      bg: '#ffb2ec',
      ink: true,
      head: words.join(' '),
      label: 'Most sent words',
      text: `“${data.words[0][0]}” went to my boxes ${data.words[0][1]} times.${skill ? ` My most used skill is /${skill[0]}, ${skill[1]} times.` : ''}`,
    });
  return out;
}
