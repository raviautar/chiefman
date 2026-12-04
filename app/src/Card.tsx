import { isValidElement, useEffect, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKey, type MouseEvent as ReactMouse, type PointerEvent as ReactPointer, type ReactNode, type WheelEvent as ReactWheel } from 'react';
import { createRoot } from 'react-dom/client';
import { Check, Icon, KindIcon, type Kind } from './icons';
import { plainText } from './plain';
import './card.css';

// The state word on the right takes a colour only for a state.
export type Tone = 'failed' | 'passed' | 'asks' | 'working' | 'waiting';

export interface CardButton {
  label: string;
  onClick: () => void;
  // The one main button is dark.
  main?: boolean;
  // Quiet: an outlined pill with grey words, for handing the ask back.
  quiet?: boolean;
  // At the row's left edge, apart from the others.
  left?: boolean;
  disabled?: boolean;
  title?: string;
  // Its number key, shown while the row is hovered.
  k?: string;
}

// Each kind's label, in its colour on the card's head.
const LABEL: Record<Kind, string> = {
  ask: 'Question',
  turn: 'Your turn',
  waiting: 'Waiting',
  draft: 'Draft',
  permission: 'Allow',
  plan: 'Plan',
  runs: 'Runs',
  made: 'Made',
};

const kindOf = (icon: ReactNode): Kind | undefined => (isValidElement(icon) && icon.type === KindIcon ? (icon.props as { kind: Kind }).kind : undefined);

// ---- swipe and undo, until the app's own Swipe and UndoBar take over ----

// One side of a swipe: what it does, the colour and the icon that grow
// behind the card, and the words on the undo bar.
export interface SwipeSide {
  label: string;
  icon: ReactNode;
  // go: green, away: grey, end: red, or any colour.
  tone: 'go' | 'away' | 'end' | string;
  run: () => void;
}

const TONE: Record<string, string> = { go: 'var(--done, #9ece6a)', away: 'var(--t3, #9b9ba3)', end: 'var(--limit, #dc2626)' };

// A row or a card that swipes: two fingers on the trackpad, a mouse drag,
// or the left and right keys while it has the focus. It follows the pointer
// one to one; past 30% of its width, or a quick flick, it goes.
export function Swipe({ left, right, className, children }: { left?: SwipeSide; right?: SwipeSide; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [x, setX] = useState(0);
  const [moving, setMoving] = useState(false);
  const drag = useRef<{ x0: number; y0: number; id: number; on: boolean; t: number; px: number; v: number } | null>(null);
  const wheel = useRef<{ x: number; t: number; v: number; timer: number } | null>(null);
  const calm = useRef(0);
  const width = () => ref.current?.offsetWidth || 400;
  const side = (dx: number) => (dx > 0 ? right : dx < 0 ? left : undefined);
  const clamp = (dx: number) => (side(dx) ? Math.max(-width(), Math.min(width(), dx)) : dx / 6);

  function go(s: SwipeSide, dir: number) {
    calm.current = Date.now() + 500;
    setMoving(false);
    setX(dir * width());
    window.setTimeout(() => {
      s.run();
      setX(0);
    }, 100);
  }
  function settle(dx: number, v: number) {
    const s = side(dx);
    setMoving(false);
    if (s && (Math.abs(dx) > width() * 0.3 || (Math.abs(v) > 0.8 && Math.sign(v) === Math.sign(dx)))) go(s, Math.sign(dx));
    else setX(0);
  }

  // A drag may start anywhere but on a control; a card's head folds on a
  // click, so a drag from there swipes and the click that ends it is dropped.
  const busy = (t: EventTarget | null) => !!(t as Element | null)?.closest?.('button:not(.wcard-head), a, input, textarea, select, [contenteditable="true"], .md-file, [role="checkbox"]');
  const dragged = useRef(0);
  const onPointerDown = (e: ReactPointer) => {
    if (e.button !== 0 || busy(e.target) || (!left && !right)) return;
    drag.current = { x0: e.clientX, y0: e.clientY, id: e.pointerId, on: false, t: e.timeStamp, px: e.clientX, v: 0 };
  };
  const onPointerMove = (e: ReactPointer) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x0;
    const dy = e.clientY - d.y0;
    if (!d.on) {
      if (Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx)) {
        drag.current = null;
        return;
      }
      if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      d.on = true;
      window.getSelection()?.removeAllRanges();
      try {
        ref.current?.setPointerCapture(e.pointerId);
      } catch {}
      setMoving(true);
    }
    const dt = Math.max(1, e.timeStamp - d.t);
    d.v = (e.clientX - d.px) / dt;
    d.px = e.clientX;
    d.t = e.timeStamp;
    setX(clamp(dx));
  };
  const onPointerUp = (e: ReactPointer) => {
    const d = drag.current;
    drag.current = null;
    if (!d || !d.on) return;
    dragged.current = Date.now();
    settle(clamp(e.clientX - d.x0), d.v);
  };
  const onClickCapture = (e: ReactMouse) => {
    if (Date.now() - dragged.current > 300) return;
    e.preventDefault();
    e.stopPropagation();
  };
  const onWheel = (e: ReactWheel) => {
    if ((!left && !right) || Math.abs(e.deltaX) <= Math.abs(e.deltaY) || Date.now() < calm.current) return;
    const w = wheel.current ?? { x: 0, t: e.timeStamp, v: 0, timer: 0 };
    window.clearTimeout(w.timer);
    const dt = Math.max(1, e.timeStamp - w.t);
    w.v = -e.deltaX / dt;
    w.t = e.timeStamp;
    w.x = clamp(w.x - e.deltaX);
    wheel.current = w;
    setMoving(true);
    setX(w.x);
    if (side(w.x) && Math.abs(w.x) > width() * 0.3) {
      wheel.current = null;
      go(side(w.x)!, Math.sign(w.x));
      return;
    }
    w.timer = window.setTimeout(() => {
      wheel.current = null;
      settle(w.x, 0);
    }, 140);
  };
  const onKeyDown = (e: ReactKey) => {
    if (e.target !== e.currentTarget || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'ArrowRight' && right) go(right, 1);
    else if (e.key === 'ArrowLeft' && left) go(left, -1);
    else return;
    e.preventDefault();
  };

  const s = side(x);
  const reach = Math.min(1, Math.abs(x) / (width() * 0.3));
  return (
    <div
      ref={ref}
      className={'swipe' + (className ? ' ' + className : '')}
      tabIndex={left || right ? 0 : undefined}
      aria-keyshortcuts={[right && 'ArrowRight', left && 'ArrowLeft'].filter(Boolean).join(' ') || undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onClickCapture={onClickCapture}
      onWheel={onWheel}
      onKeyDown={onKeyDown}
    >
      {s && x !== 0 && (
        <div className={'swipe-under ' + (x > 0 ? 'to-right' : 'to-left')} style={{ background: TONE[s.tone] || s.tone, opacity: 0.35 + 0.65 * reach }} aria-hidden="true">
          <span className="swipe-icon" style={{ transform: `scale(${0.6 + 0.4 * reach})` }}>
            {s.icon}
          </span>
          <span className="swipe-word">{s.label}</span>
        </div>
      )}
      <div className={'swipe-top' + (moving ? ' moving' : '')} style={x ? { transform: `translateX(${x}px)` } : undefined}>
        {children}
      </div>
    </div>
  );
}

// The undo bar: one at a time, above the message box, for 4 s or until
// Cmd+Z. What it holds runs only once the bar ends; a new bar ends the one
// before it at once.
interface Held {
  text: string;
  run: () => void;
  undo?: () => void;
  timer: number;
}
let held: Held | null = null;
const heard = new Set<() => void>();
const tell = () => heard.forEach((f) => f());
const UNDO_MS = 4000;

export function holdUndo(text: string, run: () => void, undo?: () => void) {
  const was = held;
  if (was) {
    window.clearTimeout(was.timer);
    held = null;
    was.run();
  }
  const me: Held = { text, run, undo, timer: 0 };
  me.timer = window.setTimeout(() => {
    if (held !== me) return;
    held = null;
    tell();
    me.run();
  }, UNDO_MS);
  held = me;
  mountUndo();
  tell();
}

export function undoNow() {
  const h = held;
  if (!h) return false;
  window.clearTimeout(h.timer);
  held = null;
  tell();
  h.undo?.();
  return true;
}

let mounted = false;
function mountUndo() {
  if (mounted) return;
  mounted = true;
  const host = document.createElement('div');
  document.body.appendChild(host);
  createRoot(host).render(<UndoBar />);
  window.addEventListener(
    'keydown',
    (e) => {
      if (!held || e.key.toLowerCase() !== 'z' || !e.metaKey || e.shiftKey || e.altKey || e.ctrlKey) return;
      const el = document.activeElement as HTMLInputElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') && el.value) return;
      e.preventDefault();
      e.stopPropagation();
      undoNow();
    },
    true,
  );
}

// Where the bar sits: centred just above the message box, else at the foot
// of the window.
function undoPlace() {
  const field = document.querySelector('.composer-wrap') || document.getElementById('composer');
  const r = field?.getBoundingClientRect();
  if (!r || !r.width) return { left: window.innerWidth / 2, bottom: 24 };
  return { left: r.left + r.width / 2, bottom: window.innerHeight - r.top + 8 };
}

function UndoBar() {
  const h = useSyncExternalStore(
    (f) => {
      heard.add(f);
      return () => heard.delete(f);
    },
    () => held,
  );
  if (!h) return null;
  const at = undoPlace();
  return (
    <div className="undo-bar" role="status" style={{ left: at.left, bottom: at.bottom }}>
      <span className="undo-t">{h.text}</span>
      {h.undo && (
        <button type="button" className="undo-btn" title="⌘Z" onClick={undoNow}>
          Undo
        </button>
      )}
    </div>
  );
}

// ---- the card ----

// The fold arrow: the app's 16px "right" mark, turned down when open.
export function Fold({ open }: { open: boolean }) {
  return <Icon name="right" className={'wcard-fold' + (open ? ' open' : '')} />;
}

// One button of the app's one family (styles.css, .btn).
export function CardBtn({ b }: { b: CardButton }) {
  return (
    <button type="button" className={'btn' + (b.main ? ' dark' : '') + (b.quiet ? ' quiet' : '') + (b.left ? ' wcard-left' : '')} disabled={b.disabled} title={b.title} onClick={b.onClick}>
      {b.label}
      {b.k && <kbd className="btn-key">{b.k}</kbd>}
    </button>
  );
}

function Buttons({ list, only, hint }: { list: CardButton[]; only?: boolean; hint?: string }) {
  const keys = list.some((b) => b.k);
  return (
    <div className={(only ? 'wcard-only' : 'wcard-buttons') + (keys ? ' keys' : '')} title={hint}>
      {list.map((b) => (
        <CardBtn key={b.label} b={b} />
      ))}
    </div>
  );
}

// One card for every widget: white, lifted off the page, 16px corners. Its
// head: a round tile in the kind's colour, the kind's label in that colour,
// the status word on the right, and under them its title. A soft wash of
// the kind's colour sits at its top left. The body folds and unfolds on a
// click of the head, and a row of buttons ends it, the main one dark. A
// finished card (done) is one grey line in place: a click opens it, and its
// head folds it back to the line.
// Its other forms: buttons only (no title: the row of buttons alone, close
// under what it answers, on its left edge), fixed (always open, its head
// does not fold it), floating (a shadow, for a card over the window), and a
// finished line of several lines (lines). swipe: the card swipes, right to
// hand it back, left to put it away.
export function Card({
  icon,
  kind,
  label,
  title,
  state,
  tone,
  children,
  buttons,
  done,
  line,
  lineIcon,
  lines,
  bare,
  hint,
  open,
  onOpen,
  defaultOpen = true,
  fixed,
  float,
  swipe,
  className,
}: {
  icon?: ReactNode;
  // Its kind; read from a KindIcon when not given.
  kind?: Kind;
  // The kind's label in its colour; the kind's own name when not given.
  label?: string;
  // None: the card is its row of buttons only.
  title?: ReactNode;
  state?: ReactNode;
  tone?: Tone;
  children?: ReactNode;
  buttons?: CardButton[];
  done?: boolean;
  // What the finished card's one line says; the title when not given.
  line?: ReactNode;
  // The finished line's icon; the card's own when not given.
  lineIcon?: ReactNode;
  // The finished line runs over several lines, its icon at the top.
  lines?: boolean;
  // The finished line without its icon.
  bare?: boolean;
  // Shown on hover of the line or the title row.
  hint?: string;
  // Open from outside; otherwise the card keeps its own.
  open?: boolean;
  onOpen?: (open: boolean) => void;
  defaultOpen?: boolean;
  fixed?: boolean;
  float?: boolean;
  swipe?: { left?: SwipeSide; right?: SwipeSide };
  className?: string;
}) {
  const [own, setOwn] = useState<boolean | null>(null);
  const bodyId = useId();
  const isOpen = fixed || (open ?? own ?? (done ? false : defaultOpen));
  const set = (v: boolean) => {
    if (open === undefined) setOwn(v);
    onOpen?.(v);
  };
  const k = kind ?? kindOf(icon);
  // Prefixed: the app has bare classes such as .main and .asks.
  const cls = (base: string) => [base, k && 'wcard-k-' + k, tone && 'wcard-' + tone, float && 'wcard-float', className].filter(Boolean).join(' ');

  if (title == null) return buttons && buttons.length ? <Buttons list={buttons} only hint={hint} /> : null;

  if (done && !isOpen)
    return (
      <button type="button" className={cls('wcard-line') + (lines ? ' wcard-lines' : '')} aria-expanded={false} title={hint} onClick={() => set(true)}>
        {(lineIcon ?? icon) && !bare && <span className="wcard-icon">{lineIcon ?? icon}</span>}
        <span className="wcard-line-t">{line ?? title}</span>
        {state != null && <span className="wcard-state">{state}</span>}
      </button>
    );

  const name = label ?? (k ? LABEL[k] : undefined);
  // A title that only says the label again is not shown twice.
  const said = typeof title === 'string' ? plainText(title).trim() : null;
  const sub = title !== '' && (!name || said == null || said.toLowerCase() !== name.toLowerCase());
  const folds = !fixed && (!!children || !!done);
  const head = (
    <>
      {icon && <span className="wcard-icon">{icon}</span>}
      <span className="wcard-names">
        {name && <span className="wcard-label">{name}</span>}
        {sub && <span className="wcard-title">{title}</span>}
      </span>
      {state != null && <span className="wcard-state">{state}</span>}
      {folds && <Fold open={isOpen} />}
    </>
  );
  const card = (
    <section className={cls('wcard') + (isOpen ? ' open' : '') + (name ? ' named' : '')}>
      {folds ? (
        <button type="button" className="wcard-head" aria-expanded={isOpen} aria-controls={bodyId} title={hint} onClick={() => set(!isOpen)}>
          {head}
        </button>
      ) : (
        <div className="wcard-head still" title={hint}>
          {head}
        </div>
      )}
      {isOpen && children && (
        <div className="wcard-body" id={bodyId}>
          {children}
        </div>
      )}
      {(isOpen || !folds) && buttons && buttons.length > 0 && <Buttons list={buttons} />}
    </section>
  );
  if (!swipe || (!swipe.left && !swipe.right)) return card;
  return (
    <Swipe left={swipe.left} right={swipe.right} className="wcard-swipe">
      {card}
    </Swipe>
  );
}

// The two ways a card swipes. Right hands the ask back (its words: what the
// hand-back is called); left puts the card away. Both wait for the undo bar.
export const handBack = (label: string, run: () => void): SwipeSide => ({ label, icon: <Check />, tone: 'go', run });
export const putAway = (run: () => void, label = 'Put away'): SwipeSide => ({ label, icon: <Icon name="down" />, tone: 'away', run });

// Cards he put away, while the app runs, by their own key.
const away = new Set<string>();
export function usePutAway(key: string) {
  const [, tick] = useState(0);
  return {
    gone: away.has(key),
    set: (v: boolean) => {
      if (v) away.add(key);
      else away.delete(key);
      tick((n) => n + 1);
    },
  };
}

// Whether the card is still on the page: a timer that ends after it went
// must not touch it.
export function useAlive() {
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  return alive;
}
