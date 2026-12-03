import { useEffect, useState } from 'react';
import { api, type Box } from './api';

// "Do it for me" on a your-turn step the app can do itself: a slash command,
// or words in quotes, for one of his boxes ("Type /reload-plugins in the
// chief window"). The app types it into that box once the box is idle at an
// empty prompt, and the step is ticked. The jobs outlive the card, so a
// switch to another box does not stop them.

export interface Typing {
  box: string;
  text: string;
}

export interface Job extends Typing {
  state: 'waiting' | 'typing' | 'typed' | 'failed';
  why?: string;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Words that end a command's arguments: "/model opus in docs so …".
const STOP = String.raw`(?:in|into|on|to|at|so|and|then|for|once|when|after|from|now)\b`;
// Places that are the box's own window, when no box is named.
const OWN_PLACE = /^(?:window|terminal|box|tab|pane|session|prompt|chat|here)$/i;

const running = (b: Box) => !!b.paneId && !b.ended && b.status !== 'ended' && b.status !== 'off' && b.status !== 'failed';

// What the app would type for a step, and where; null when the step is not
// one it can do. own: the box that asks, for a slash command with no box
// named.
export function typingOf(step: string, boxes: Box[], own: string | undefined): Typing | null {
  const s = step.replace(/\*\*|__/g, '').trim();
  const verb = /\b(?:type|run|enter|send|paste)\b/i.exec(s);
  if (!verb) return null;
  const after = s.slice(verb.index + verb[0].length);
  let text = '';
  let m = /^\s*[`"“]([^`"”\n]{1,200})[`"”]/.exec(after);
  if (m) text = m[1].trim();
  else if ((m = new RegExp(String.raw`^\s*(\/[\w:.-]+(?:\s+(?!${STOP})[^\s,;.]+)*)`, 'i').exec(after))) text = m[1].trim();
  if (!text) return null;
  const rest = s.slice(0, verb.index) + ' ' + after.slice((m?.index ?? 0) + (m?.[0].length ?? 0));
  const names = boxes
    .filter(running)
    .map((b) => b.name)
    .sort((a, b) => b.length - a.length);
  for (const n of names) {
    const re = new RegExp(String.raw`\b(?:in|into|to|on|at)\s+(?:the\s+)?[\`"“]?${esc(n)}[\`"”]?(?:'s)?(?![\w-])`, 'i');
    if (re.test(rest)) return { box: n, text };
  }
  // No box named: a slash command goes to the box that asks, unless the
  // step names another place (a console, a browser).
  if (!text.startsWith('/') || !own || !names.includes(own)) return null;
  for (const p of rest.matchAll(/\b(?:in|into|on|at)\s+(?:the\s+|your\s+|a\s+|this\s+)?([\w-]+)/gi)) if (!OWN_PLACE.test(p[1])) return null;
  return { box: own, text };
}

type Held = Job & { until: number; next: number; done: ((j: Job) => void)[] };

// A box busy for this long: the app gives up and tells the box.
const WAIT = 15 * 60000;

const jobs = new Map<string, Held>();
const subs = new Set<() => void>();
// When a box may take its next one: one at a time, a little apart.
const apart = new Map<string, number>();
let boxes: Box[] = [];
let off: (() => void) | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let busy = false;

const changed = () => subs.forEach((f) => f());

function settle(j: Held, state: 'typed' | 'failed', why?: string) {
  j.state = state;
  if (why) j.why = why;
  for (const f of j.done.splice(0)) f(j);
  changed();
}

const open = (j: Held) => j.state === 'waiting' || j.state === 'typing';

async function pump() {
  if (busy) return;
  busy = true;
  try {
    for (const j of jobs.values()) {
      const now = Date.now();
      if (j.state !== 'waiting' || now < j.next) continue;
      if (now > j.until) {
        settle(j, 'failed', `${j.box} stayed busy`);
        continue;
      }
      const b = boxes.find((x) => x.name === j.box);
      if (!b || !running(b)) {
        settle(j, 'failed', `${j.box} is not running`);
        continue;
      }
      if ((b.status !== 'idle' && b.status !== 'resumed') || b.menu || now < (apart.get(j.box) ?? 0)) continue;
      j.state = 'typing';
      changed();
      apart.set(j.box, now + 3000);
      const r = await api().send(b.paneId!, j.text);
      if (r.ok) settle(j, 'typed');
      // Something he typed there, or a question on screen: later.
      else if (r.ask === 'replace' || /choice|question/i.test(r.reason || '')) {
        j.state = 'waiting';
        j.next = Date.now() + 5000;
        changed();
      } else settle(j, 'failed', (r.reason || 'it did not go').replace(/\.$/, ''));
    }
  } finally {
    busy = false;
  }
  if (![...jobs.values()].some(open)) {
    off?.();
    off = null;
    if (timer) clearInterval(timer);
    timer = null;
  }
}

// Types it for the step with this key; the same key again waits on the
// same job. now: his boxes as the card sees them.
export function typeFor(key: string, t: Typing, now: Box[]): Promise<Job> {
  boxes = now;
  const had = jobs.get(key);
  if (had && had.state !== 'failed') return had.state === 'typed' ? Promise.resolve(had) : new Promise((res) => had.done.push(res));
  const j: Held = { ...t, state: 'waiting', until: Date.now() + WAIT, next: 0, done: [] };
  jobs.set(key, j);
  const p = new Promise<Job>((res) => j.done.push(res));
  if (!off)
    off = api().onEvent((ev) => {
      if (ev.type !== 'boxes') return;
      boxes = ev.boxes;
      void pump();
    });
  if (!timer) timer = setInterval(() => void pump(), 1500);
  changed();
  void pump();
  return p;
}

// The jobs by key, kept fresh while the card shows.
export function useTyping() {
  const [, set] = useState(0);
  useEffect(() => {
    const f = () => set((n) => n + 1);
    subs.add(f);
    return () => {
      subs.delete(f);
    };
  }, []);
  return (key: string): Job | undefined => jobs.get(key);
}
