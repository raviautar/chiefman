import { useEffect, useSyncExternalStore } from 'react';
import type { Item } from './api';
import { showInsights } from './Insights';
import './wins.css';

// Small wins on the work: a turn that sets a mark (a new day in his streak,
// his most jobs in a week) shows one line under it: a flame tile with the
// number, one sentence, and View, which opens Insights. At most one a day,
// never a pop-up. The marks come from the Insights counts on this Mac
// (electron/insights.js), read only; a job is a message he sent a box.

type Day = { w: number; m: number };
type Data = { today: string; days: Day[] };
type Bridge = {
  insights?(what: 'read'): Promise<{ data?: Data | null; counting?: boolean } | null>;
  onEvent(cb: (ev: { type: string; data?: Data | null }) => void): () => void;
};
const bridge = () => (window as unknown as { chiefman?: Bridge }).chiefman;

type Win = { id: string; day: string; kind: 'streak' | 'week'; n: number; week?: string };

const KEY = 'chiefman.wins';
// A streak shows from its third day; a week's record needs three earlier
// weeks with work and ten jobs this week.
const STREAK_FROM = 3;
const WEEKS_BEFORE = 3;
const WEEK_FROM = 10;
// With no mark, the counts are read again at most this often.
const AGAIN = 10 * 60000;

const pad = (n: number) => String(n).padStart(2, '0');
const dayKey = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

function load(): Win[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(v) ? v.filter((w) => w && typeof w.id === 'string' && typeof w.n === 'number') : [];
  } catch {
    return [];
  }
}
let wins = load();
let seq = 0;
const subs = new Set<() => void>();
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
};
const version = () => seq;

const shownToday = () => wins.some((w) => w.day === dayKey(Date.now()));

// The turns on screen that ended today, by id, with when they ended; the
// newest one carries today's win.
const ready = new Map<string, number>();
let timer = 0;
let checked = 0;
let waiting = false;

function consider(item: Item) {
  const end = item.ts ? Date.parse(item.ts) : NaN;
  if (!Number.isFinite(end) || dayKey(end) !== dayKey(Date.now()) || shownToday()) return;
  ready.set(item.id, end);
  window.clearTimeout(timer);
  timer = window.setTimeout(check, 400);
}

async function check() {
  if (!ready.size || shownToday() || waiting || Date.now() - checked < AGAIN) return;
  const b = bridge();
  if (!b?.insights) return;
  let r: Awaited<ReturnType<NonNullable<Bridge['insights']>>> = null;
  try {
    r = await b.insights('read');
  } catch {
    return;
  }
  if (r?.data) return decide(r.data);
  if (!r?.counting) return;
  // The first count on this Mac: wait for it once.
  waiting = true;
  const stop = window.setTimeout(() => done(), 120000);
  const off = b.onEvent((ev) => {
    if (ev.type !== 'insights') return;
    done();
    if (ev.data) decide(ev.data);
  });
  function done() {
    waiting = false;
    window.clearTimeout(stop);
    off();
  }
}

function markOf(data: Data): Pick<Win, 'kind' | 'n' | 'week'> | null {
  const days = data.days || [];
  const n = days.length;
  if (!n) return null;
  // The turn he sees worked today, counted or not yet.
  const on = days.map((d, i) => i === n - 1 || d.w > 0 || d.m > 0);
  let streak = 0;
  for (let i = n - 1; i >= 0 && on[i]; i--) streak++;
  const now = new Date();
  const since = (now.getDay() + 6) % 7;
  const monday = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - since, 12).getTime());
  const jobs = (l: Day[]) => l.reduce((t, d) => t + (d.m || 0), 0);
  const week = jobs(days.slice(n - 1 - since));
  const before: number[] = [];
  for (let end = n - 1 - since; end - 7 >= 0; end -= 7) before.push(jobs(days.slice(end - 7, end)));
  const record = before.filter((x) => x > 0).length >= WEEKS_BEFORE && week >= WEEK_FROM && week > Math.max(...before);
  if (record && !wins.some((w) => w.kind === 'week' && w.week === monday)) return { kind: 'week', n: week, week: monday };
  if (streak >= STREAK_FROM) return { kind: 'streak', n: streak };
  return null;
}

function decide(data: Data) {
  if (!ready.size || shownToday()) return;
  checked = Date.now();
  const mark = markOf(data);
  if (!mark) return;
  const [id] = [...ready.entries()].sort((a, b) => b[1] - a[1])[0];
  ready.clear();
  wins = [...wins, { id, day: dayKey(Date.now()), ...mark }].slice(-60);
  try {
    localStorage.setItem(KEY, JSON.stringify(wins));
  } catch {}
  seq++;
  subs.forEach((f) => f());
}

const sayOf = (w: Win) => (w.kind === 'week' ? `${w.n} jobs this week, your most yet` : `${w.n} days in a row`);

// A flame with the number in its middle.
const FLAME =
  'M12.6 2.2c.5 2.9-1 4.6-2.6 6.3C8.2 10.3 6.2 12.3 6.2 15.5c0 3.6 2.6 6.3 5.8 6.3s5.8-2.7 5.8-6.3c0-2.6-1.2-4.6-2.6-6.1-.2 1.5-.9 2.6-2 3.2.6-3.8-.2-7.6-.6-10.4z M17 3.4c1.9 1.5 2.8 3.4 2.5 5.3-.6-.9-1.5-1.5-2.5-1.8.5-1.1.5-2.3 0-3.5z';

function Flame({ n }: { n: number }) {
  const s = String(n);
  return (
    <svg className="win-flame" viewBox="0 0 24 24" aria-hidden="true">
      <defs>
        <linearGradient id="win-fire" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ff9e3d" />
          <stop offset="1" stopColor="#ff5a43" />
        </linearGradient>
      </defs>
      <path d={FLAME} fill="url(#win-fire)" />
      <text x="12" y={s.length > 2 ? 18.4 : 18.8} textAnchor="middle" fontSize={s.length > 2 ? 5.6 : s.length > 1 ? 7 : 8} fontWeight={700} fill="#fff">
        {s}
      </text>
    </svg>
  );
}

// Under a finished turn: its win, if it set today's mark.
export function WinLine({ item }: { item: Item }) {
  useSyncExternalStore(subscribe, version);
  useEffect(() => {
    consider(item);
    return () => {
      ready.delete(item.id);
    };
  }, [item.id, item.ts]);
  const w = wins.find((x) => x.id === item.id);
  if (!w) return null;
  return (
    <div className="win" role="note">
      <span className="win-tile">
        <Flame n={w.n} />
      </span>
      <span className="win-say">{sayOf(w)}</span>
      <button type="button" className="win-view" onClick={() => showInsights(true)}>
        View
      </button>
    </div>
  );
}
