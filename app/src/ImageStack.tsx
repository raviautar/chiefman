import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type WheelEvent } from 'react';
import './viewer.css';

// A picture in a chat: the address the window shows it from, the file it
// is (for a note to the box), and its name.
export type Pic = { url: string; path: string; name: string };

// Several pictures in one message: one fanned stack, the count under it.
// Two fingers sideways, a drag, or ← → while it has focus turn it: the top
// picture goes, the next comes forward, and after the last the first comes
// round again. ← brings the one before back. A click opens the one on top.
//
//   <ImageStack pics={pics} onOpen={(p) => view(p.url)} />

// Past this share of the width, or a quick flick, the top picture goes.
const GO = 0.3;
const SLOP = 6;
// The top picture and up to three behind it.
const SHOWN = 4;

type Phase = 'rest' | 'follow' | 'out' | 'snap';

const Deck = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M8 7h11a1.5 1.5 0 0 1 1.5 1.5v10A1.5 1.5 0 0 1 19 20H8a1.5 1.5 0 0 1-1.5-1.5v-10A1.5 1.5 0 0 1 8 7z M3.5 15.5V5.5A1.5 1.5 0 0 1 5 4h10.5" />
  </svg>
);

export function ImageStack({ pics, onOpen }: { pics: Pic[]; onOpen: (p: Pic) => void }) {
  const [bad, setBad] = useState<Set<string>>(() => new Set());
  const list = pics.filter((p) => !bad.has(p.url));
  const n = list.length;
  const [top, setTop] = useState(0);
  const at = n ? ((top % n) + n) % n : 0;
  const [x, setX] = useState(0);
  const [phase, setPhase] = useState<Phase>('rest');
  const deck = useRef<HTMLDivElement>(null);
  const now = useRef({ x: 0, phase: 'rest' as Phase, at: 0, n: 0 });
  now.current = { x, phase, at, n };
  const calm = useRef(0);
  const wheel = useRef<{ t0: number; timer: number } | null>(null);
  const dragged = useRef(false);
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const width = () => deck.current?.offsetWidth || 300;
  const later = (fn: () => void, ms: number) => timers.current.push(window.setTimeout(fn, ms));
  // The next frame, after the browser has drawn this one with no easing.
  const nextFrame = (fn: () => void) => requestAnimationFrame(() => requestAnimationFrame(fn));

  // The top picture leaves the way it moved (-1 left, 1 right); the next
  // comes forward and the one that left goes to the back.
  function go(way: number) {
    const { at: a, n: count, phase: p } = now.current;
    if (count < 2 || p === 'out') return;
    setPhase('out');
    setX((way < 0 ? -1 : 1) * (width() + 48));
    later(() => {
      setTop(a + 1);
      setX(0);
      setPhase('snap');
      nextFrame(() => setPhase('rest'));
    }, 100);
  }

  // The one before comes back on top, in from the left.
  function back() {
    const { at: a, n: count, phase: p } = now.current;
    if (count < 2 || p === 'out') return;
    setTop(a - 1);
    setX(-(width() + 48));
    setPhase('snap');
    nextFrame(() => {
      setPhase('rest');
      setX(0);
    });
  }

  // Wheel events come faster than frames: the newest place is kept at once.
  function follow(v: number) {
    now.current.x = v;
    setPhase('follow');
    setX(v);
  }

  function release(v: number, quick: boolean) {
    if (Math.abs(v) > width() * GO || (quick && Math.abs(v) > 24)) {
      calm.current = performance.now() + 450;
      go(v);
    } else {
      setPhase('rest');
      setX(0);
    }
  }

  // Two fingers sideways: the top picture follows them, and goes once they
  // let go past the mark. The trackpad's coasting after that is ignored.
  function onWheel(e: WheelEvent) {
    if (n < 2 || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
    const t = performance.now();
    if (t < calm.current || now.current.phase === 'out') return;
    e.stopPropagation();
    const w = wheel.current ?? { t0: t, timer: 0 };
    clearTimeout(w.timer);
    const v = now.current.x - e.deltaX;
    follow(v);
    if (Math.abs(v) > width() * 0.6) {
      wheel.current = null;
      release(v, false);
      return;
    }
    w.timer = window.setTimeout(() => {
      wheel.current = null;
      release(now.current.x, t - w.t0 < 250);
    }, 120);
    wheel.current = w;
  }

  // A mouse drag moves it the same way; a press that hardly moves is a click.
  function onPointerDown(e: PointerEvent<HTMLButtonElement>) {
    if (e.button !== 0 || n < 2) return;
    const x0 = e.clientX;
    const t0 = performance.now();
    const el = e.currentTarget;
    dragged.current = false;
    let moving = false;
    const move = (ev: globalThis.PointerEvent) => {
      const dx = ev.clientX - x0;
      if (!moving && Math.abs(dx) < SLOP) return;
      if (!moving) {
        moving = true;
        dragged.current = true;
        el.setPointerCapture(ev.pointerId);
      }
      follow(dx);
    };
    const up = (ev: globalThis.PointerEvent) => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      if (moving) release(ev.clientX - x0, performance.now() - t0 < 250);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.metaKey || e.altKey || e.ctrlKey || e.shiftKey) return;
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'ArrowRight') go(-1);
    else back();
  }

  if (!n) return null;
  const cards = list
    .map((p, k) => {
      const pos = (k - at + n) % n;
      // While the top one leaves, the rest are already a place forward.
      const place = phase === 'out' && pos > 0 ? pos - 1 : pos;
      return { p, pos, place };
    })
    .filter((c) => c.pos === 0 || c.place < SHOWN);
  const ease = phase === 'rest' || phase === 'out';

  return (
    <div className="stack" role="group" aria-label={`${n} images`}>
      <div className="stack-deck" ref={deck} onWheel={onWheel}>
        {cards.map(({ p, pos, place }) => {
          const topCard = pos === 0;
          const style = topCard
            ? { transform: `translateX(${x}px) rotate(${x / 40}deg)`, zIndex: SHOWN + 1 }
            : { zIndex: SHOWN - place };
          const cls = 'stack-card' + (topCard ? ' top' : ` back b${Math.min(place, SHOWN - 1)}`) + (ease && !(topCard && phase === 'follow') ? ' ease' : '');
          if (!topCard)
            return (
              <div key={p.url} className={cls} style={style} aria-hidden="true">
                <img src={p.url} alt="" draggable={false} onError={() => setBad((b) => new Set(b).add(p.url))} />
              </div>
            );
          return (
            <button
              key={p.url}
              type="button"
              className={cls}
              style={style}
              title={p.name}
              aria-label={`Open image ${at + 1} of ${n}, ${p.name}`}
              aria-keyshortcuts="ArrowLeft ArrowRight"
              onPointerDown={onPointerDown}
              onKeyDown={onKeyDown}
              onClick={() => {
                if (dragged.current) {
                  dragged.current = false;
                  return;
                }
                onOpen(p);
              }}
            >
              <img src={p.url} alt="" draggable={false} onError={() => setBad((b) => new Set(b).add(p.url))} />
            </button>
          );
        })}
      </div>
      <div className="stack-count">
        <Deck />
        {n === 1 ? '1 image' : `${n} images`}
      </div>
    </div>
  );
}
