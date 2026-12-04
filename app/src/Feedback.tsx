import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';

// Feedback pins on the app's own parts. Pin mode is a crosshair: a click on
// any part opens a small note there, Enter keeps it as a numbered pin, Esc
// leaves pin mode. Off by default. The pins are kept by the comments API the
// app serves on this Mac (electron/review.js), so a terminal reads and
// answers the same pins: curl "$(cat <state>/review/api)/comments".

type Where = { api: string; author: string };
const review = () => (window as unknown as { chiefman: { review(): Promise<Where | null> } }).chiefman.review();

// The switch: one value for the whole page, so the Settings row, Cmd+K and
// the sidebar's pin button always agree.
const KEY = 'chiefman.feedback';
let pinsOn = (() => {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
})();
const subs = new Set<() => void>();
export function setFeedback(next: boolean) {
  if (next === pinsOn) return;
  pinsOn = next;
  try {
    localStorage.setItem(KEY, next ? '1' : '0');
  } catch {}
  subs.forEach((f) => f());
}
export const toggleFeedback = () => setFeedback(!pinsOn);
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => subs.delete(f);
};
export function useFeedbackSwitch() {
  const on = useSyncExternalStore(subscribe, () => pinsOn);
  return [on, toggleFeedback] as const;
}

// Esc in pin mode is the pins' own: it never also stops a box or answers
// its question (App reads this).
let busy = false;
export const feedbackBusy = () => busy;

// One element a pin is on, in the shape the comments API keeps.
type Info = { tag: string; id?: string; classes?: string[]; testId?: string; ariaLabel?: string; role?: string; text?: string };
type Anchor = { selector: string; ox: number; oy: number; element: Info };
type Pin = {
  id: string;
  text: string;
  x: number;
  y: number;
  createdAt: number;
  author?: string;
  page?: string;
  anchor?: Anchor;
  anchors?: Anchor[];
  resolved?: boolean;
  replies?: { id: string; text: string; author?: string; createdAt: number }[];
  viewport?: { w: number; h: number; dpr: number; ua: string; device: string };
};

const mine = (el: Element | null) => !!el && !!el.closest('[data-pins]');
const esc = (s: string) => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(s) : s.replace(/[^a-zA-Z0-9_-]/g, '\\$&'));
const textOf = (el: Element) => (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 80);

function selectorOf(el: Element) {
  if (el.id) return `#${esc(el.id)}`;
  const parts: string[] = [];
  let cur: Element | null = el;
  while (cur && cur.tagName !== 'BODY' && cur.tagName !== 'HTML' && parts.length < 12) {
    const tag = cur.tagName.toLowerCase();
    const parent: Element | null = cur.parentElement;
    if (parent) {
      const same = Array.from(parent.children).filter((c) => c.tagName === cur!.tagName);
      parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(cur) + 1})` : tag);
      if (parent.id) {
        parts.unshift(`#${esc(parent.id)}`);
        break;
      }
    } else parts.unshift(tag);
    cur = parent;
  }
  return parts.join(' > ');
}

function infoOf(el: Element): Info {
  const text = textOf(el);
  const classes = Array.from(el.classList).slice(0, 4);
  return {
    tag: el.tagName.toLowerCase(),
    id: el.id || undefined,
    classes: classes.length ? classes : undefined,
    testId: el.getAttribute('data-testid') ?? undefined,
    ariaLabel: el.getAttribute('aria-label') ?? undefined,
    role: el.getAttribute('role') ?? undefined,
    text: text || undefined,
  };
}

function matches(el: Element, info: Info) {
  if (el.tagName.toLowerCase() !== info.tag) return false;
  if (info.id && el.id !== info.id) return false;
  if (info.ariaLabel && el.getAttribute('aria-label') !== info.ariaLabel) return false;
  if (info.role && el.getAttribute('role') !== info.role) return false;
  if (info.text === undefined) return true;
  const t = textOf(el);
  if (t === info.text) return true;
  return info.text.length >= 24 && t.length >= 24 && t.slice(0, 24) === info.text.slice(0, 24);
}

function findEl(a: Anchor): Element | null {
  let el: Element | null = null;
  try {
    el = document.querySelector(a.selector);
  } catch {}
  if (el && !mine(el) && matches(el, a.element)) return el;
  const info = a.element;
  if (!info.text && !info.id && !info.ariaLabel) return null;
  const hits = Array.from(document.querySelectorAll(info.tag)).filter((c) => !mine(c) && matches(c, info));
  return hits.length === 1 ? hits[0] : null;
}

// Where a pin sits now. Never on the message box: a pin on it hangs just
// above its top edge.
function spotOf(p: Pin) {
  const a = p.anchor || p.anchors?.[0];
  const el = a && findEl(a);
  if (!a || !el) return null;
  const r = el.getBoundingClientRect();
  if (!r.width && !r.height) return null;
  const x = r.left + a.ox * r.width;
  let y = r.top + a.oy * r.height;
  const box = document.querySelector('.composer')?.getBoundingClientRect();
  if (box && x > box.left - 12 && x < box.right + 12 && y > box.top - 12 && y < box.bottom + 12) y = box.top - 16;
  return { x: Math.min(Math.max(x, 14), innerWidth - 14), y: Math.min(Math.max(y, 14), innerHeight - 14) };
}

// What a part is, in his words: "the message box", "the app-test-act row",
// "“Drill down”", or "this part".
function plainWhat(el: Element) {
  if (el.closest('.composer, .composer-wrap')) return 'the message box';
  const row = el.closest('.nav .row');
  const name = row?.querySelector('.name')?.textContent?.trim();
  if (name) return `the ${name} row`;
  if (el.closest('.nav')) return 'the sidebar';
  if (el.closest('.drill, .drill-dock')) return 'the drill-down';
  const own = el.closest('button, [role="button"], a, h1, h2, h3, label') || el;
  const words = (own.getAttribute('aria-label') || textOf(own)).replace(/^\/\S+\s*/, '');
  if (words && words.length <= 36 && !/[{}<>=]/.test(words)) return `“${words}”`;
  if (el.closest('.head')) return 'the top bar';
  return 'this part';
}

// "in app-test-act", "in the app".
const placeOf = (page?: string) => {
  const name = (page || '/').replace(/^\/+/, '').split(/[?#]/)[0];
  return name ? `in ${name}` : 'in the app';
};

const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  return m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

const PinIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z" />
    <circle cx="12" cy="10" r="2.3" />
  </svg>
);

type Note = { x: number; y: number; what: string; anchor: Anchor } | { x: number; y: number; pin: Pin };

// route: "/" and the open box's name, so a pin comes back with its box.
export function Feedback({ route, onNavigate }: { route: string; onNavigate: (route: string) => void }) {
  const [where, setWhere] = useState<Where | null>(null);
  const [pins, setPins] = useState<Pin[]>([]);
  const [note, setNote] = useState<Note | null>(null);
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const [list, setList] = useState(false);
  const [hover, setHover] = useState<DOMRect | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [, setTick] = useState(0);
  const noteRef = useRef<Note | null>(null);
  noteRef.current = note;
  const listRef = useRef(list);
  listRef.current = list;

  // Every pin, oldest first: a pin's number is its place in this list.
  const all = useMemo(() => [...pins].sort((a, b) => a.createdAt - b.createdAt), [pins]);
  const numberOf = (id: string) => all.findIndex((p) => p.id === id) + 1;
  const here = all.filter((p) => !p.resolved && (p.page || '/') === route);
  const open = all.filter((p) => !p.resolved).length;

  const load = (base: string) =>
    fetch(`${base}/comments`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d: Pin[]) => Array.isArray(d) && setPins(d))
      .catch(() => {});

  useEffect(() => {
    let live = true;
    review()
      .then((w) => {
        if (!live || !w) return;
        setWhere(w);
        load(w.api);
      })
      .catch(() => setErr('Pins are not available right now.'));
    return () => {
      live = false;
    };
  }, []);

  // An agent may answer or close a pin from the terminal.
  useEffect(() => {
    if (!where) return;
    const t = setInterval(() => load(where.api), 5000);
    return () => clearInterval(t);
  }, [where]);

  // Pins follow their parts as the chat scrolls and the window changes.
  useEffect(() => {
    let raf = 0;
    const again = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setTick((n) => n + 1));
    };
    const t = setInterval(again, 250);
    window.addEventListener('scroll', again, true);
    window.addEventListener('resize', again);
    return () => {
      clearInterval(t);
      cancelAnimationFrame(raf);
      window.removeEventListener('scroll', again, true);
      window.removeEventListener('resize', again);
    };
  }, []);

  // The crosshair: every click on the app opens a note there instead of
  // doing what it would. Scrolling and the keyboard still work.
  useLayoutEffect(() => {
    busy = true;
    document.documentElement.classList.add('pinning');
    // Cmd+K and the app's sheets stay usable, and so does any button that
    // carries data-pins (the sidebar's pin button, which ends pin mode).
    const block = (e: Event) => {
      const t = e.target as Element | null;
      if (!t || mine(t) || t.closest('.switcher, .sheet, .scrim, .set-sheet, .set-scrim')) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.type !== 'click') return;
      const m = e as MouseEvent;
      if (noteRef.current || listRef.current) {
        setNote(null);
        setList(false);
        return;
      }
      const el = document.elementFromPoint(m.clientX, m.clientY);
      if (!el || mine(el) || el.tagName === 'HTML') return;
      const r = el.getBoundingClientRect();
      const anchor: Anchor = {
        selector: selectorOf(el),
        ox: r.width > 0 ? (m.clientX - r.left) / r.width : 0.5,
        oy: r.height > 0 ? (m.clientY - r.top) / r.height : 0.5,
        element: infoOf(el),
      };
      setText('');
      setErr('');
      setHover(null);
      setNote({ x: m.clientX, y: m.clientY, what: plainWhat(el), anchor });
    };
    let raf = 0;
    const move = (e: MouseEvent) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const t = e.target as Element | null;
        if (!t || mine(t) || noteRef.current || t.tagName === 'HTML' || t === document.body) return setHover(null);
        setHover(t.getBoundingClientRect());
      });
    };
    const kinds = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick', 'contextmenu', 'auxclick'];
    for (const k of kinds) window.addEventListener(k, block, true);
    window.addEventListener('mousemove', move, true);
    return () => {
      busy = false;
      cancelAnimationFrame(raf);
      document.documentElement.classList.remove('pinning');
      for (const k of kinds) window.removeEventListener(k, block, true);
      window.removeEventListener('mousemove', move, true);
    };
  }, []);

  // Esc closes the note or the list, then leaves pin mode.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Cmd+K or a sheet of the app's own, open over the pins, closes first.
      if (!noteRef.current && !listRef.current && document.querySelector('.switcher, .sheet, .set-sheet')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (noteRef.current) setNote(null);
      else if (listRef.current) setList(false);
      else setFeedback(false);
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, []);

  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 1200);
    return () => clearTimeout(t);
  }, [flash]);

  async function keep() {
    if (!where || !note || !('anchor' in note)) return;
    const words = text.trim();
    if (!words) return;
    const pin: Pin = {
      id: `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
      text: words,
      x: (note.x / innerWidth) * 100,
      y: (note.y / innerHeight) * 100,
      createdAt: Date.now(),
      author: where.author,
      page: route,
      anchor: note.anchor,
      anchors: [note.anchor],
      viewport: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio, ua: navigator.userAgent, device: 'Mac' },
    };
    const r = await fetch(`${where.api}/comments`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(pin) }).catch(() => null);
    if (!r || !r.ok) return setErr('Not kept. Try Enter again.');
    setPins((l) => [...l, pin]);
    setNote(null);
    setText('');
    setFlash(pin.id);
  }

  async function remove(p: Pin) {
    if (!where) return;
    setPins((l) => l.filter((x) => x.id !== p.id));
    if (noteRef.current && 'pin' in noteRef.current && noteRef.current.pin.id === p.id) setNote(null);
    await fetch(`${where.api}/comments/${encodeURIComponent(p.id)}`, { method: 'DELETE' }).catch(() => null);
  }

  // A pin in the list: its box opens, and the pin pops once.
  function show(p: Pin) {
    setList(false);
    if ((p.page || '/') !== route) onNavigate(p.page || '/');
    setFlash(p.id);
  }

  const noteAt = note ? { left: Math.min(Math.max(note.x + 14, 12), innerWidth - 300), top: Math.min(Math.max(note.y - 18, 52), innerHeight - 200) } : null;
  const next = all.length + 1;

  return createPortal(
    <div className="pins" data-pins="">
      {hover && !note && <div className="pins-hover" style={{ left: hover.left - 3, top: hover.top - 3, width: hover.width + 6, height: hover.height + 6 }} />}
      {here.map((p) => {
        const at = spotOf(p);
        if (!at) return null;
        const n = numberOf(p.id);
        return (
          <button
            key={p.id}
            className={'pin-dot' + (flash === p.id ? ' pop' : '')}
            style={{ left: at.x, top: at.y }}
            aria-label={`Pin ${n}: ${p.text}`}
            onClick={() => {
              setList(false);
              setNote({ x: at.x, y: at.y, pin: p });
            }}
          >
            {n}
          </button>
        );
      })}
      {note && 'anchor' in note && <span className="pin-dot ghost" style={{ left: note.x, top: note.y }}>{next}</span>}

      <div className="pins-bar" role="toolbar" aria-label="Feedback pins">
        <span className="pins-say">
          <PinIcon />
          Click a part to pin a note
        </span>
        <button className={'pins-btn' + (list ? ' on' : '')} onClick={() => setList(!list)} aria-expanded={list}>
          Pins{open > 0 && <b>{open}</b>}
        </button>
        <button className="pins-btn" onClick={() => setFeedback(false)} title="Esc">
          Done
        </button>
      </div>

      {list && (
        <div className="pins-list" role="list" aria-label="Your pins">
          {all.length === 0 && <div className="pins-none">No pins yet. Click any part of the app to leave one.</div>}
          {[...all].reverse().map((p) => (
            <div key={p.id} role="listitem" className={'pins-row' + (p.resolved ? ' done' : '')}>
              <button className="pins-row-main" onClick={() => show(p)}>
                <span className="pin-num">{p.resolved ? '✓' : numberOf(p.id)}</span>
                <span className="pins-row-txt">
                  <span className="pins-row-text">{p.text}</span>
                  <span className="pins-row-sub">
                    {p.resolved ? 'Done · ' : ''}
                    {placeOf(p.page)} · {ago(p.createdAt)}
                    {p.replies?.length ? ` · ${p.replies.length} ${p.replies.length === 1 ? 'answer' : 'answers'}` : ''}
                  </span>
                </span>
              </button>
              <button className="pins-x" aria-label="Delete this pin" onClick={() => remove(p)}>
                ×
              </button>
            </div>
          ))}
        </div>
      )}

      {note && noteAt && 'anchor' in note && (
        <div className="pin-note" style={noteAt} role="dialog" aria-label="New pin">
          <div className="pin-note-head">
            <span className="pin-num">{next}</span>
            On {note.what}
          </div>
          <textarea
            autoFocus
            rows={3}
            value={text}
            placeholder="What should change here?"
            onChange={(e) => {
              setText(e.target.value);
              setErr('');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void keep();
              }
            }}
          />
          <div className="pin-note-foot">{err || 'Enter keeps it · Esc closes'}</div>
        </div>
      )}

      {note && noteAt && 'pin' in note && (
        <div className="pin-note" style={noteAt} role="dialog" aria-label={`Pin ${numberOf(note.pin.id)}`}>
          <div className="pin-note-head">
            <span className="pin-num">{numberOf(note.pin.id)}</span>
            {note.pin.author ? `${note.pin.author.split(' ')[0]} · ` : ''}
            {ago(note.pin.createdAt)}
          </div>
          <div className="pin-note-text">{note.pin.text}</div>
          {(note.pin.replies || []).map((r) => (
            <div key={r.id} className="pin-note-reply">
              {r.text}
            </div>
          ))}
          <div className="pin-note-foot">
            <button className="pins-link" onClick={() => remove(note.pin)}>
              Delete
            </button>
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
