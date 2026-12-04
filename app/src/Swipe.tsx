import { CSSProperties, ReactNode, useEffect, useRef, useState } from 'react';
import { Icon } from './icons';
import './swipe.css';

// One way a row or card can be swiped: its words and icon, the colour that
// grows behind it, and what it does once it goes.
export type SwipeSide = { label: string; icon: string; color?: string; run: () => void };

// A row, card or drill item he can swipe: two fingers on the trackpad, a
// mouse drag, or the arrow keys while it has focus. right: what moving it to
// the right does; left: to the left. A side left out does not move.
//
//   <Swipe right={{ label: 'Seen', icon: 'tick', color: 'var(--done)', run }} left={{ label: 'Hide', icon: 'hide', run }}>
//     <button className="row">…</button>
//   </Swipe>
//
// Past 30% of the width, or a quick flick, it goes and run() is called; the
// caller hides it and offers the undo bar (UndoBar.tsx). Short of that it
// springs back. drag={false} leaves mouse drags to text selection.
type Props = {
  right?: SwipeSide | null;
  left?: SwipeSide | null;
  drag?: boolean;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
};

const GO = 0.3;
const FLICK = 0.7;
const SLOP = 6;
// Momentum from a swipe that just went must not swipe the row that slides
// into its place.
let calmUntil = 0;

// follow and snap move with no easing; rest and out ease in 100 ms.
type Phase = 'rest' | 'follow' | 'out' | 'snap';

const typing = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return !!el?.closest?.('input, textarea, select, [contenteditable="true"], [role="radiogroup"], [role="listbox"], [role="slider"]');
};

// A part inside that scrolls sideways (a code block) keeps its own scroll.
function scrollsSideways(t: EventTarget | null, root: HTMLElement, dx: number) {
  for (let el = t as HTMLElement | null; el && el !== root; el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth + 1) {
      const ox = getComputedStyle(el).overflowX;
      if (ox !== 'auto' && ox !== 'scroll') continue;
      if (dx > 0 ? el.scrollLeft + el.clientWidth < el.scrollWidth - 1 : el.scrollLeft > 0) return true;
    }
  }
  return false;
}

export function Swipe({ right, left, drag = true, className, style, children }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const [x, setX] = useState(0);
  const [phase, setPhase] = useState<Phase>('rest');
  const sides = useRef({ right, left });
  sides.current = { right, left };
  const xRef = useRef(0);
  const live = useRef({ phase: 'rest' as Phase });
  live.current.phase = phase;
  const ate = useRef(false);
  const samples = useRef<{ x: number; t: number }[]>([]);
  const outTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const move = (v: number) => {
    const s = sides.current;
    // No side that way: it stays put.
    if ((v > 0 && !s.right) || (v < 0 && !s.left)) v = 0;
    xRef.current = v;
    setX(v);
    const now = performance.now();
    samples.current = [...samples.current.filter((p) => now - p.t < 90), { x: v, t: now }];
  };

  const go = (dir: 1 | -1) => {
    const side = dir > 0 ? sides.current.right : sides.current.left;
    if (!side) return back();
    const w = root.current?.offsetWidth || 300;
    setPhase('out');
    xRef.current = dir * w;
    setX(dir * w);
    calmUntil = performance.now() + 450;
    if (outTimer.current) clearTimeout(outTimer.current);
    outTimer.current = setTimeout(() => {
      side.run();
      // Kept by its caller (Seen leaves the row in place): it is back at once.
      xRef.current = 0;
      setX(0);
      setPhase('snap');
    }, 100);
  };

  const back = () => {
    xRef.current = 0;
    setX(0);
    setPhase('rest');
  };

  // Let go: far enough, or fast enough the same way, and it goes.
  const settle = () => {
    const v = xRef.current;
    const w = root.current?.offsetWidth || 300;
    const s = samples.current;
    const speed = s.length > 1 ? (s[s.length - 1].x - s[0].x) / Math.max(1, s[s.length - 1].t - s[0].t) : 0;
    samples.current = [];
    if (v !== 0 && (Math.abs(v) > w * GO || (Math.abs(speed) > FLICK && Math.sign(speed) === Math.sign(v)))) go(v > 0 ? 1 : -1);
    else back();
  };

  // Two fingers on the trackpad come as sideways wheel events; the row
  // follows them and settles once they stop.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let on = false;
    let quiet: ReturnType<typeof setTimeout> | null = null;
    let lastAt = 0;
    const onWheel = (e: WheelEvent) => {
      const now = performance.now();
      const fresh = now - lastAt > 160;
      lastAt = now;
      if (live.current.phase === 'out') return;
      if (!on) {
        if (!fresh || now < calmUntil) return;
        if (Math.abs(e.deltaX) < 2 || Math.abs(e.deltaX) <= Math.abs(e.deltaY) * 1.2) return;
        if (scrollsSideways(e.target, el, e.deltaX)) return;
        if (!sides.current.right && !sides.current.left) return;
        on = true;
        samples.current = [];
        setPhase('follow');
      }
      e.preventDefault();
      move(xRef.current - e.deltaX);
      if (quiet) clearTimeout(quiet);
      quiet = setTimeout(() => {
        on = false;
        settle();
      }, 120);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      if (quiet) clearTimeout(quiet);
    };
  }, []);

  useEffect(
    () => () => {
      if (outTimer.current) clearTimeout(outTimer.current);
    },
    [],
  );

  const start = useRef<{ x: number; y: number; id: number; on: boolean } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    if (!drag || e.button !== 0 || phase === 'out' || typing(e.target)) return;
    if ((e.target as HTMLElement).closest('pre, code, [data-noswipe]')) return;
    start.current = { x: e.clientX, y: e.clientY, id: e.pointerId, on: false };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const s = start.current;
    if (!s || s.id !== e.pointerId) return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    if (!s.on) {
      if (Math.abs(dy) > SLOP && Math.abs(dy) >= Math.abs(dx)) {
        start.current = null;
        return;
      }
      if (Math.abs(dx) < SLOP || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      s.on = true;
      try {
        root.current?.setPointerCapture(e.pointerId);
      } catch {}
      window.getSelection()?.removeAllRanges();
      samples.current = [];
      setPhase('follow');
    }
    move(dx);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const s = start.current;
    start.current = null;
    if (!s || !s.on || s.id !== e.pointerId) return;
    // The click that ends a drag does not open the row.
    ate.current = true;
    setTimeout(() => (ate.current = false), 0);
    settle();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.metaKey || e.altKey || e.ctrlKey || e.shiftKey || typing(e.target)) return;
    if (e.key === 'ArrowRight' && sides.current.right) {
      e.preventDefault();
      go(1);
    } else if (e.key === 'ArrowLeft' && sides.current.left) {
      e.preventDefault();
      go(-1);
    }
  };

  const side = x > 0 ? right : x < 0 ? left : null;
  const w = root.current?.offsetWidth || 300;
  const p = Math.min(1, Math.abs(x) / (w * GO));
  return (
    <div
      ref={root}
      className={'swiper' + (x !== 0 ? ' moving' : '') + (className ? ' ' + className : '')}
      style={style}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        if (start.current?.on) back();
        start.current = null;
      }}
      onClickCapture={(e) => {
        if (!ate.current) return;
        e.preventDefault();
        e.stopPropagation();
      }}
      onKeyDown={onKeyDown}
    >
      {side && (
        <div
          className={'swipe-back' + (x > 0 ? ' to-right' : ' to-left') + (p >= 1 ? ' past' : '')}
          style={{ '--swipe': side.color || 'var(--t3, #9b9ba3)', '--p': p, '--w': `${Math.abs(x)}px` } as CSSProperties}
          aria-hidden="true"
        >
          <span className="swipe-ic">
            <Icon name={side.icon} />
          </span>
          <span className="swipe-label">{side.label}</span>
        </div>
      )}
      <div className={'swipe-front ' + phase} style={x ? { transform: `translate3d(${x}px,0,0)` } : undefined}>
        {children}
      </div>
    </div>
  );
}
