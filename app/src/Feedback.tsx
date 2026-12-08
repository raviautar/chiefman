import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './icons';

// Feedback pins on the app's own parts. Pin mode is a crosshair: the part
// under it gets a blue frame with its name, a click opens a small note under
// that part, Enter keeps it as a numbered pin at the part's corner, Esc
// leaves pin mode. Off by default. The pins are kept by the comments API the
// app serves on this Mac (electron/review.js), so a terminal reads and
// answers the same pins: curl "$(cat <state>/review/api)/comments".

type Where = { api: string; author: string };
const review = () => (window as unknown as { chiefman: { review(): Promise<Where | null> } }).chiefman.review();

// The switch: one value for the whole page, so the Settings row, Cmd+K and
// the sidebar's pin button always agree. With it, how many pins are open,
// for the badge on that button.
const KEY = 'chiefman.feedback';
let pinsOn = (() => {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
})();
let openPins = 0;
const subs = new Set<() => void>();
export function setFeedback(next: boolean) {
  if (next === pinsOn) return;
  pinsOn = next;
  try {
    localStorage.setItem(KEY, next ? '1' : '0');
  } catch {}
  subs.forEach((f) => f());
}
function setOpenPins(n: number) {
  if (n === openPins) return;
  openPins = n;
  subs.forEach((f) => f());
}
export const toggleFeedback = () => setFeedback(!pinsOn);
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => subs.delete(f);
};
// The count is read once when the app starts, then kept by pin mode.
let counted = false;
function countOnce() {
  if (counted) return;
  counted = true;
  review()
    .then((w) => (w ? fetch(`${w.api}/comments`) : null))
    .then((r) => (r && r.ok ? r.json() : null))
    .then((d) => Array.isArray(d) && setOpenPins(d.filter((p: Pin) => !p.resolved).length))
    .catch(() => {});
}
export function useFeedbackSwitch() {
  const on = useSyncExternalStore(subscribe, () => pinsOn);
  const count = useSyncExternalStore(subscribe, () => openPins);
  useEffect(countOnce, []);
  return [on, toggleFeedback, count] as const;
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

// The pins' own parts, and the app's pin button: a click on that one, lit,
// turns pin mode off.
const mine = (el: Element | null) => !!el && !!el.closest('[data-pins], [aria-label^="Feedback pins"]');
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

// Whether a spot shows: not scrolled out of what holds it, not off the
// window, and not under the top bar.
function inView(el: Element, x: number, y: number) {
  if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return false;
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const s = getComputedStyle(p);
    if (s.overflowY === 'visible' && s.overflowX === 'visible') continue;
    const r = p.getBoundingClientRect();
    if (x < r.left || x > r.right || y < r.top || y > r.bottom) return false;
  }
  const head = document.querySelector('.main > .head');
  return !head || head.contains(el) || y > head.getBoundingClientRect().bottom;
}

// Where a pin sits now: at the top right corner of its part, just outside
// it, so it never covers the part's words. Null when the corner scrolled
// away.
function spotOf(p: Pin) {
  const a = p.anchor || p.anchors?.[0];
  const el = a && findEl(a);
  if (!a || !el) return null;
  const r = el.getBoundingClientRect();
  if (!r.width && !r.height) return null;
  if (!inView(el, r.right - 1, r.top + 1)) return null;
  return { x: r.right + 12 > innerWidth - 14 ? r.right - 12 : r.right + 12, y: Math.max(r.top, 14) };
}

// The part of the app a spot belongs to, and its name in a few words:
// "Timeline line", "Reply", "Message box", "app-test-act row", "“Open”".
function partOf(t: Element): { el: Element; name: string } {
  for (let el: Element | null = t; el && el !== document.body; el = el.parentElement) {
    if (el.matches('.composer-wrap, .composer')) return { el, name: 'Message box' };
    if (el.matches('.nav .row')) return { el, name: `${el.querySelector('.name')?.textContent?.trim() || 'Box'} row` };
    if (el.matches('.dp-row, .dp-line, .dp-tray')) return { el, name: 'Drill-down item' };
    if (el.matches('.tl-row, .turn-row')) return { el, name: 'Timeline line' };
    if (el.matches('.wcard-line')) return { el, name: 'Grey line' };
    if (el.matches('button, [role="button"], a, label')) {
      const words = (el.getAttribute('aria-label') || textOf(el)).replace(/^\/\S+\s*/, '');
      return { el, name: words && words.length <= 28 && !/[{}<>=]/.test(words) ? `“${words}”` : 'Button' };
    }
    if (el.matches('.wcard')) {
      const label = el.querySelector('.wcard-label')?.textContent?.trim().toLowerCase();
      return { el, name: label ? `${label.charAt(0).toUpperCase()}${label.slice(1)} card` : 'Card' };
    }
    if (el.matches('.you')) return { el, name: 'Your message' };
    if (el.matches('.say')) return { el, name: 'Reply' };
    if (el.matches('.head-name')) return { el, name: 'Box name' };
    if (el.matches('.drill')) return { el, name: 'Drill-down' };
    if (el.matches('.nav')) return { el, name: 'Sidebar' };
    if (el.matches('.head')) return { el, name: 'Top bar' };
  }
  return { el: t, name: 'This part' };
}

const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  return m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

// A note being written on a part, or a kept pin's note.
type Note = { el: Element; what: string; anchor: Anchor } | { pin: Pin };

// A note he left half typed, by the box it was started in: it waits there.
const halfTyped: Record<string, { note: Note; text: string }> = {};

// The room for the bar over the top bar: right of the box's name and state
// word, left of the buttons at the right. below: just under the top bar.
function barRoom() {
  const head = document.querySelector('.main > .head');
  if (!head) return null;
  const h = head.getBoundingClientRect();
  let from = h.left + 12;
  let to = h.right - 12;
  for (const el of head.querySelectorAll('.name-btn, .name-new, .head-name > .word, .head-meter')) {
    const r = el.getBoundingClientRect();
    if (r.width) from = Math.max(from, r.right + 12);
  }
  const right = head.querySelector('.head-right')?.getBoundingClientRect();
  if (right?.width) to = Math.min(to, right.left - 12);
  return { from, to, mid: h.left + h.width / 2, below: h.bottom + 6 };
}

// route: "/" and the open box's name, so a pin comes back with its box.
export function Feedback({ route }: { route: string; onNavigate?: (route: string) => void }) {
  const [where, setWhere] = useState<Where | null>(null);
  const [pins, setPins] = useState<Pin[]>([]);
  const [note, setNote] = useState<Note | null>(null);
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const [hover, setHover] = useState<{ el: Element; name: string } | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [, setTick] = useState(0);
  const noteRef = useRef<Note | null>(null);
  noteRef.current = note;
  const textRef = useRef(text);
  textRef.current = text;
  const barRef = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const loaded = useRef(false);

  // Another box: a half-typed note stays with the box it was started in,
  // and comes back when he does. It is never kept on the box he went to.
  const was = useRef<string | null>(null);
  useLayoutEffect(() => {
    const from = was.current;
    was.current = route;
    if (from === route) return;
    const n = noteRef.current;
    if (from != null && n && 'anchor' in n && textRef.current.trim()) halfTyped[from] = { note: n, text: textRef.current };
    const back = halfTyped[route];
    delete halfTyped[route];
    if (from == null && !back) return;
    setNote(back ? back.note : null);
    setText(back ? back.text : '');
    setErr('');
    setHover(null);
  }, [route]);

  // Every pin, oldest first: a pin's number is its place in this list.
  const all = useMemo(() => [...pins].sort((a, b) => a.createdAt - b.createdAt), [pins]);
  const numberOf = (id: string) => all.findIndex((p) => p.id === id) + 1;
  const here = all.filter((p) => !p.resolved && (p.page || '/') === route);

  const load = (base: string) =>
    fetch(`${base}/comments`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d: Pin[]) => {
        if (!Array.isArray(d)) return;
        loaded.current = true;
        setPins(d);
      })
      .catch(() => {});

  // The badge on the sidebar's pin button counts the open pins.
  useEffect(() => {
    if (loaded.current) setOpenPins(pins.filter((p) => !p.resolved).length);
  }, [pins]);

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

  // The crosshair: every click on the app opens a note on the part under it
  // instead of doing what it would. Scrolling and the keyboard still work.
  useLayoutEffect(() => {
    busy = true;
    document.documentElement.classList.add('pinning');
    // Cmd+K and the app's sheets stay usable, and so does the sidebar's pin
    // button, which ends pin mode.
    const block = (e: Event) => {
      const t = e.target as Element | null;
      if (!t || mine(t) || t.closest('.switcher, .sheet, .scrim, .set-sheet, .set-scrim')) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.type !== 'click') return;
      const m = e as MouseEvent;
      if (noteRef.current) {
        setNote(null);
        return;
      }
      const at = document.elementFromPoint(m.clientX, m.clientY);
      if (!at || mine(at) || at.tagName === 'HTML') return;
      const part = partOf(at);
      setText('');
      setErr('');
      setHover(null);
      // The pin goes to the part's top right corner.
      setNote({ el: part.el, what: part.name, anchor: { selector: selectorOf(part.el), ox: 1, oy: 0, element: infoOf(part.el) } });
    };
    let raf = 0;
    const move = (e: MouseEvent) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const t = e.target as Element | null;
        if (!t || mine(t) || noteRef.current || t.tagName === 'HTML' || t === document.body) return setHover(null);
        setHover(partOf(t));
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

  // Esc closes the note, then leaves pin mode.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Cmd+K or a sheet of the app's own, open over the pins, closes first.
      if (!noteRef.current && document.querySelector('.switcher, .sheet, .set-sheet')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (noteRef.current) setNote(null);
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

  // The note's one line grows as his words wrap.
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = '';
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, [text, note]);

  async function keep() {
    if (!where || !note || !('anchor' in note)) return;
    const words = text.trim();
    if (!words) return;
    const el = note.el.isConnected ? note.el : findEl(note.anchor);
    const r = el?.getBoundingClientRect();
    const pin: Pin = {
      id: `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
      text: words,
      x: ((r ? r.right : innerWidth / 2) / innerWidth) * 100,
      y: ((r ? r.top : innerHeight / 2) / innerHeight) * 100,
      createdAt: Date.now(),
      author: where.author,
      page: route,
      anchor: note.anchor,
      anchors: [note.anchor],
      viewport: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio, ua: navigator.userAgent, device: 'Mac' },
    };
    const res = await fetch(`${where.api}/comments`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(pin) }).catch(() => null);
    if (!res || !res.ok) return setErr('Not kept. Try Enter again.');
    loaded.current = true;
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

  const next = all.length + 1;

  // The part with the blue frame and its name: the one under the crosshair,
  // or the one the open note is on.
  const partEl = note && 'anchor' in note ? (note.el.isConnected ? note.el : findEl(note.anchor)) : !note && hover?.el.isConnected ? hover.el : null;
  const partName = note && 'anchor' in note ? note.what : hover?.name ?? '';
  const frame = partEl?.getBoundingClientRect();

  // A new note opens under its part; over it when there is no room under.
  // A kept pin's note opens under the pin.
  const pinAt = note && 'pin' in note ? spotOf(note.pin) : null;
  let noteAt: { left: number; top?: number; bottom?: number } | null = null;
  if (note && 'anchor' in note) {
    const left = Math.min(Math.max((frame ? frame.left : innerWidth / 2 - 150) + 6, 12), innerWidth - 312);
    if (!frame) noteAt = { left, top: 56 };
    else if (frame.bottom + 128 <= innerHeight) noteAt = { left, top: frame.bottom + 8 };
    else if (frame.top - 128 >= 48) noteAt = { left, bottom: innerHeight - frame.top + 8 };
    else noteAt = { left, top: Math.min(Math.max(frame.top + 32, 56), innerHeight - 136) };
  } else if (note) {
    const x = pinAt ? pinAt.x : innerWidth / 2;
    const y = pinAt ? pinAt.y : 56;
    noteAt = { left: Math.min(Math.max(x - 24, 12), innerWidth - 312), top: Math.min(y + 18, innerHeight - 200) };
  }

  // The bar never lies on the box's name or its state word: it takes the
  // room beside them, loses its words when that is tight, and drops under
  // the top bar when there is none.
  const room = barRoom();
  const wide = room ? room.to - room.from : innerWidth;
  const slim = wide < 300;
  const barW = barRef.current?.offsetWidth || (slim ? 110 : 280);
  const under = wide < barW;
  const barX = room ? (under ? Math.min(Math.max(room.mid, barW / 2 + 8), innerWidth - barW / 2 - 8) : Math.min(Math.max(room.mid, room.from + barW / 2), room.to - barW / 2)) : innerWidth / 2;
  const barY = room && under ? room.below : 10;

  return createPortal(
    <div className="pins" data-pins="">
      {frame && (
        <div className="pins-hover" style={{ left: frame.left - 5, top: frame.top - 4, width: frame.width + 10, height: frame.height + 8 }}>
          <span className={'pins-hover-name' + (frame.top < 76 ? ' in' : '')}>{partName}</span>
        </div>
      )}
      {here.map((p) => {
        const at = spotOf(p);
        if (!at) return null;
        const n = numberOf(p.id);
        return (
          <button key={p.id} className={'pin-dot' + (flash === p.id ? ' pop' : '')} style={{ left: at.x, top: at.y }} aria-label={`Pin ${n}: ${p.text}`} onClick={() => setNote({ pin: p })}>
            {n}
          </button>
        );
      })}

      {!note && (
        <div className="pins-bar" ref={barRef} role="status" aria-label="Feedback pins" style={{ left: barX, top: barY }} title="Click any part to pin a note. Esc leaves.">
          <Icon name="pin" />
          {!slim && <span>Click any part to pin a note</span>}
          <kbd className="pins-key">esc</kbd>
          <span>leaves</span>
        </div>
      )}

      {note && noteAt && 'anchor' in note && (
        <div className="pin-note" style={noteAt} role="dialog" aria-label={`New pin ${next} on ${note.what}`}>
          <span className="pin-note-el">{note.what}</span>
          <textarea
            ref={field}
            autoFocus
            rows={1}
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
          <div className="pin-note-foot">{err || 'Enter keeps it · esc cancels'}</div>
        </div>
      )}

      {note && noteAt && 'pin' in note && (
        <div className="pin-note" style={noteAt} role="dialog" aria-label={`Pin ${numberOf(note.pin.id)}`}>
          <span className="pin-note-el">
            Pin {numberOf(note.pin.id)} · {note.pin.author ? `${note.pin.author.split(' ')[0]} · ` : ''}
            {ago(note.pin.createdAt)}
          </span>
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
