import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { KindBars, LineChart, StreakGrid, usual, WeekBars } from './Chart';
import { Share, ShareSheet } from './ShareSheet';
import './insights.css';

// Insights: what his boxes did and how he works with them, counted on this
// Mac from the boxes' own logs (electron/insights.js). It takes the chat's
// place; the sidebar stays. Two tabs: Your usage, six small cards each with
// one number and one chart over his usual range; Your style, his profile and
// four small cards. Every card shares as a bold image card.

type Day = { w: number; c: number; a: number; d: number; m: number; b: number };
export type InsightsData = {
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
    hours: { now: h[27], series: h, band: hBand, word: word(h[27], hBand) },
    cost: { now: c[27], series: c, band: cBand, word: word(c[27], cBand) },
    asks: { now: a7, series: a, band: aBand, word: word(a7, aBand), decided },
    boxes: { now: data?.boxes7 ?? 0, values: week.map((d) => d.b), band: bBand, labels: week.map((_, i) => DAY_LETTERS[new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6 + i).getDay()]) },
    streak: { now: streak, longest, levels, todayDow: today.getDay() },
    kinds: { rows: kinds, total: kindsTotal, top: kinds[0] ? Math.round((kinds[0].n / Math.max(1, kindsTotal)) * 100) : 0 },
    today,
  };
}
type Derived = ReturnType<typeof derive>;

// ---- the profile drawing ----

// A faceless figure at a laptop, under three arcs; on each arc a small box
// in the colour of a kind of work, placed further right the more of his
// work it is (it moves with his numbers).
export function figureSvg(marks: { colour: string; share: number }[]) {
  const cx = 110;
  const cy = 146;
  const arcs = [
    [100, 98],
    [80, 78],
    [60, 58],
  ];
  const arc = ([rx, ry]: number[]) => `<path d="M${cx - rx},${cy} A${rx},${ry} 0 0 1 ${cx + rx},${cy}" fill="none" stroke="#3b5b9a" stroke-opacity=".22" stroke-width="1.5"/>`;
  const boxes = marks.slice(0, 3).map((m, i) => {
    const [rx, ry] = arcs[i];
    const t = Math.PI * (1 - (0.14 + 0.72 * Math.max(0, Math.min(1, m.share))));
    const x = cx + rx * Math.cos(t);
    const y = cy - ry * Math.sin(t);
    return `<g class="fig-box" style="transform-origin:${x.toFixed(1)}px ${y.toFixed(1)}px"><rect x="${(x - 8).toFixed(1)}" y="${(y - 8).toFixed(1)}" width="16" height="16" rx="4.5" fill="${m.colour}"/><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2" fill="#fff"/></g>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 150" width="220" height="150">
<defs><linearGradient id="fig-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3b5b9a" stop-opacity=".16"/><stop offset="1" stop-color="#f59a4a" stop-opacity=".16"/></linearGradient></defs>
<path d="M${cx - 100},${cy} A100,98 0 0 1 ${cx + 100},${cy} Z" fill="url(#fig-sky)"/>
${arcs.map(arc).join('')}
<g transform="translate(80 90)">
<ellipse cx="30" cy="56" rx="34" ry="3.5" fill="#1f2a48" fill-opacity=".14"/>
<path d="M13 54V33c0-8 7.6-13 17-13s17 5 17 13v21z" fill="#3b5b9a"/>
<rect x="26" y="15" width="8" height="8" rx="3" fill="#f7ead6"/>
<circle cx="30" cy="11" r="9" fill="#f7ead6"/>
<path d="M21 11c0-6.5 4-10 9-10s9 3.4 9 9c-3-3.4-10.5-4.2-18 1z" fill="#1f2a48"/>
<rect x="14" y="34" width="32" height="20" rx="3" fill="#f59a4a"/>
<path d="M26.5 41.5l1.6 1.5 1.9-2.7 1.9 2.7 1.6-1.5-.8 4.2h-5.4z" fill="#f7ead6"/>
<rect x="0" y="53" width="60" height="4" rx="2" fill="#1f2a48"/>
<path d="M50 4l1 2.6 2.6 1-2.6 1-1 2.6-1-2.6-2.6-1 2.6-1z" fill="#f59a4a"/>
</g>
${boxes.join('')}
</svg>`;
}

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
    <button className={`ins-glass ins-open tip up ${className}${on ? ' on' : ''}`} data-tip="Insights  ⌘I" aria-label="Insights" aria-pressed={on} onClick={() => showInsights()}>
      <Svg d={BARS} />
    </button>
  );
}
export const InsightsIcon = () => <Svg d={BARS} />;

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
  children?: React.ReactNode;
}) {
  return (
    <section className={'ins-card ' + className + (empty ? ' empty' : '')} style={{ '--k': colour[0], '--kt': colour[1] } as React.CSSProperties}>
      <div className="ins-top">
        <span className="ins-label">{label}</span>
        {onShare && !empty && (
          <button className="ins-glass ins-share tip" data-tip="Share" aria-label={`Share ${label.toLowerCase()}`} onClick={onShare}>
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
    </section>
  );
}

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
          <button role="tab" aria-selected={tab === 'usage'} className={tab === 'usage' ? 'on' : ''} onClick={() => pick('usage')}>
            Your usage
          </button>
          <button role="tab" aria-selected={tab === 'style'} className={tab === 'style' ? 'on' : ''} onClick={() => pick('style')}>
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

function Usage({ m, empty, note, onShare }: { m: Derived; empty: boolean; note: (s: string) => string; onShare: (id: string) => void }) {
  const kindRows = m.kinds.rows.length ? m.kinds.rows : ['build', 'fix', 'research'].map((k) => ({ word: k, n: 0, colour: KIND_COLOUR[k] }));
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
      >
        <LineChart values={m.hours.series} band={m.hours.band} colour={C.hours[0]} labels={m.labels} empty={empty} chip={`This week: ${hours(m.hours.now)} h`} />
      </Tile>
      <Tile
        label="Boxes run"
        colour={C.boxes}
        value={String(m.boxes.now)}
        unit={plural(m.boxes.now, 'box this week', 'boxes this week')}
        empty={empty}
        note={note('How many boxes work each day, once they run.')}
        onShare={() => onShare('week')}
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
      >
        {!empty && m.asks.decided != null && <span className="ins-chip">Handed back: {m.asks.decided}%</span>}
        <LineChart values={m.asks.series} band={m.asks.band} colour={C.asks[0]} labels={m.labels} empty={empty} chip={`This week: ${m.asks.now}`} />
      </Tile>
      <Tile
        label="Cost"
        colour={C.cost}
        value={money(m.cost.now)}
        unit="this week"
        status={m.cost.word}
        empty={empty}
        note={note('What your boxes cost each week, from their own logs.')}
      >
        <LineChart values={m.cost.series} band={m.cost.band} colour={C.cost[0]} labels={m.labels} empty={empty} chip={`This week: ${money(m.cost.now)}`} />
      </Tile>
      <Tile
        label="Streak"
        colour={C.streak}
        className="streak"
        value={String(m.streak.now)}
        unit={plural(m.streak.now, 'day in a row', 'days in a row')}
        empty={empty}
        note={note('The days your boxes worked, sixteen weeks of them.')}
        onShare={() => onShare('streak')}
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
  const figure = useMemo(() => figureSvg(named ? marksOf(m) : []), [named, m]);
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
      <section className={'ins-card ins-profile' + (named ? '' : ' empty')} style={{ '--k': C.profile[0], '--kt': C.profile[1] } as React.CSSProperties}>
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
      <div className="ins-grid two">
        <Tile label="Most sent words" colour={C.words} empty={empty || !w1} note={note('The words you send your boxes most.')} onShare={() => onShare('words')} className="quote">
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
        <Tile label="Most used skill" colour={C.skill} empty={empty || !skill} note={note('The skill your boxes run most for you.')} onShare={() => onShare('words')} className="quote">
          {skill && !empty && (
            <>
              <div className="ins-quote plain">/{skill[0]}</div>
              <p className="ins-line">
                Used {skill[1]} {plural(skill[1], 'time', 'times')}.
              </p>
            </>
          )}
        </Tile>
        <Tile label="Your peak time" colour={C.peak} empty={empty || !peak} note={note('When your boxes hear from you most.')} onShare={() => onShare('peak')} className="quote">
          {peak && !empty && (
            <>
              <div className="ins-quote plain">
                {DAY_NAMES[peak.dow]} at {clock(peak.hour)}
              </div>
              <p className="ins-line">Your boxes hear from you most then.</p>
            </>
          )}
        </Tile>
        <Tile label="Busiest box" colour={C.busiest} empty={empty || !busiest} note={note('The box that worked the most hours, once boxes run.')} className="quote">
          {busiest && !empty && (
            <>
              <div className="ins-quote plain">{busiest.name}</div>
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
    out.push({ id: 'profile', kind: 'profile', title: 'My chiefman profile', bg: '#0d4a3e', name: data.profile.name, label: 'Profile', text: profileText(data, m), figure: figureSvg(marksOf(m)) });
  if (data.peak)
    out.push({
      id: 'peak',
      kind: 'quote',
      title: 'When I work most',
      bg: '#ff9e3d',
      ink: true,
      head: `${DAY_NAMES[data.peak.dow]} at ${clock(data.peak.hour)}`,
      label: 'Peak time',
      text: `My boxes hear from me most then. This week they worked ${hours(m.hours.now)} hours, and I am on a ${m.streak.now} day streak.`,
    });
  if (m.kinds.rows.length) out.push({ id: 'kinds', kind: 'bars', title: 'What my boxes did', bg: '#3e7bfa', label: 'The last four weeks', rows: m.kinds.rows });
  out.push({
    id: 'streak',
    kind: 'grid',
    title: 'My streak',
    bg: '#8b5cf6',
    rows: [
      [String(m.streak.now), plural(m.streak.now, 'day in a row', 'days in a row')],
      [String(m.streak.longest), 'days at most'],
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
