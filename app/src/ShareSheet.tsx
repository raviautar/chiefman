import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { drawFigure, FIG_W } from './Chart';
import { escOnTop } from './Insights';

// The share sheet: his insights as a set of bold image cards, one colour
// each, the one in front full size and its neighbours behind it at the
// sides, swiped with dots. Each card is drawn on a canvas and shown as that
// canvas, so the picture he copies or saves is exactly the card he sees.
// Box names never go on a card.

export type Share = {
  id: string;
  // Said aloud, and the name of its dot.
  title: string;
  // The small capitals on the card.
  label: string;
  bg: string;
  // Ink text, on the two light colours.
  ink?: boolean;
  big: string;
  sub: string;
  pairs: [string, string][];
  fig?: boolean;
};

type Bridge = { insights(what: string, arg?: unknown): Promise<{ ok?: boolean; path?: string; reason?: string }> };
const bridge = () => (window as unknown as { chiefman: Bridge }).chiefman;

const W = 380;
const H = 540;
const PAD = 28;
const SCALE = 3;
// From one card to the next, as a share of a card's height.
const STEP = 330 / H;
const SANS = '-apple-system, "SF Pro Text", system-ui, sans-serif';
const SERIF = 'ui-serif, "New York", Georgia, serif';

function round(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function wrap(ctx: CanvasRenderingContext2D, text: string, max: number) {
  const out: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > max && line) {
      out.push(line);
      line = word;
    } else line = next;
  }
  if (line) out.push(line);
  return out;
}

// One line of text as a page lays it: top is the top of its line box.
function line(ctx: CanvasRenderingContext2D, text: string, x: number, top: number, font: string, height: number) {
  ctx.font = font;
  const m = ctx.measureText('Hg');
  const up = m.fontBoundingBoxAscent || 0;
  const down = m.fontBoundingBoxDescent || 0;
  ctx.fillText(text, x, top + (height - (up + down)) / 2 + up);
}

function spaced(ctx: CanvasRenderingContext2D, px: string) {
  (ctx as unknown as { letterSpacing: string }).letterSpacing = px;
}

// chiefman's mark, as icons.tsx draws it.
function logo(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 64, size / 64);
  const sq = ctx.createLinearGradient(2, 2, 62, 62);
  sq.addColorStop(0, '#1f2a48');
  sq.addColorStop(0.55, '#2c4a92');
  sq.addColorStop(1, '#3e7bfa');
  round(ctx, 2, 2, 60, 60, 15);
  ctx.fillStyle = sq;
  ctx.fill();
  const light = ctx.createRadialGradient(20, 9, 0, 20, 9, 51);
  light.addColorStop(0, 'rgba(255, 255, 255, 0.28)');
  light.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = light;
  ctx.fill();
  const crown = ctx.createLinearGradient(0, 17, 0, 44);
  crown.addColorStop(0, '#fffaf0');
  crown.addColorStop(1, '#f0dcbc');
  const p = new Path2D('M15 43.5L12.6 23l10.6 8.4L32 17l8.8 14.4L51.4 23 49 43.5z');
  ctx.fillStyle = crown;
  ctx.strokeStyle = crown;
  ctx.lineWidth = 2.6;
  ctx.lineJoin = 'round';
  ctx.fill(p);
  ctx.stroke(p);
  round(ctx, 14.6, 44.6, 34.8, 5.4, 2.7);
  ctx.fillStyle = '#f7ead6';
  ctx.fill();
  const jewels: [number, number, number, string][] = [
    [23, 38, 2.9, '#ff9e64'],
    [32, 35.6, 3.2, '#3e7bfa'],
    [41, 38, 2.9, '#9ece6a'],
  ];
  for (const [cx, cy, r, colour] of jewels) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = colour;
    ctx.fill();
  }
  ctx.restore();
}

function draw(s: Share) {
  const canvas = document.createElement('canvas');
  canvas.width = W * SCALE;
  canvas.height = H * SCALE;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(SCALE, SCALE);
  round(ctx, 0, 0, W, H, 24);
  ctx.fillStyle = s.bg;
  ctx.fill();
  ctx.fillStyle = s.ink ? '#16161e' : '#ffffff';
  const inner = W - PAD * 2;

  ctx.globalAlpha = 0.8;
  spaced(ctx, '0.66px');
  line(ctx, s.label.toUpperCase(), PAD, PAD, `600 11px ${SANS}`, 14);
  spaced(ctx, '0px');
  ctx.globalAlpha = 1;
  let y = PAD + 14;

  if (s.fig) {
    drawFigure(ctx, PAD - 8, y + 6, 150 / FIG_W);
    ctx.fillStyle = s.ink ? '#16161e' : '#ffffff';
    y += 6 + 125 - 4;
  }

  // The big words: large when short, and smaller until every line fits.
  let size = s.big.length > 8 ? 44 : 72;
  let lines: string[] = [];
  for (; ; size -= 4) {
    ctx.font = `600 ${size}px ${SERIF}`;
    lines = wrap(ctx, s.big, inner);
    if (size <= 24 || (lines.length <= 3 && lines.every((l) => ctx.measureText(l).width <= inner))) break;
  }
  y += s.fig ? 6 : 28;
  for (const l of lines.slice(0, 3)) {
    line(ctx, l, PAD, y, `600 ${size}px ${SERIF}`, size + 4);
    y += size + 4;
  }

  y += 8;
  ctx.globalAlpha = 0.9;
  ctx.font = `400 17px ${SANS}`;
  for (const l of wrap(ctx, s.sub, inner).slice(0, 2)) {
    line(ctx, l, PAD, y, `400 17px ${SANS}`, 22);
    y += 22;
  }
  ctx.globalAlpha = 1;

  // From the foot up: the mark and the name, then the pairs of a number and
  // its word.
  const foot = H - PAD - 18;
  logo(ctx, PAD, foot, 18);
  ctx.fillStyle = s.ink ? '#16161e' : '#ffffff';
  ctx.globalAlpha = 0.9;
  line(ctx, 'chiefman', PAD + 24, foot, `600 12px ${SANS}`, 18);
  ctx.globalAlpha = 1;
  const top = foot - 20 - 48;
  let x = PAD;
  for (const [n, word] of s.pairs) {
    ctx.font = `400 12px ${SANS}`;
    const ww = ctx.measureText(word).width;
    ctx.font = `600 28px ${SERIF}`;
    const nw = ctx.measureText(n).width;
    if (x > PAD && x + Math.max(nw, ww) > W - PAD) break;
    line(ctx, n, x, top, `600 28px ${SERIF}`, 32);
    ctx.globalAlpha = 0.8;
    line(ctx, word, x, top + 32, `400 12px ${SANS}`, 16);
    ctx.globalAlpha = 1;
    x += Math.max(nw, ww) + 28;
  }
  return canvas;
}

const pngOf = (c: HTMLCanvasElement) =>
  new Promise<Uint8Array | null>((done) => c.toBlob((b) => (b ? b.arrayBuffer().then((a) => done(new Uint8Array(a))) : done(null)), 'image/png'));

const Svg = ({ d, size = 16, width = 2 }: { d: string; size?: number; width?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
const COPY = 'M9 8.5h9.5a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V9.5a1 1 0 0 1 1-1zM5 15.5V5a1 1 0 0 1 1-1h9.5';
const SAVE = 'M12 3.5v11M7.5 10L12 14.5l4.5-4.5M5 19.5h14';
const TICK = 'M5 12.5l4.5 4.5L19 7.5';
const CLOSE = 'M6 6l12 12M18 6L6 18';

// The page's rules allow no data pictures, so a card shows as its own canvas.
function Pic({ c, label }: { c: HTMLCanvasElement; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    c.className = 'share-pic';
    c.setAttribute('role', 'img');
    c.setAttribute('aria-label', label);
    ref.current?.replaceChildren(c);
  }, [c, label]);
  return <div className="share-picbox" ref={ref} />;
}

// It opens on the first card of the set.
export function ShareSheet({ set, name, onClose }: { set: Share[]; name: string; onClose: () => void }) {
  const [pos, setPos] = useState(0);
  const [cards, setCards] = useState<HTMLCanvasElement[]>([]);
  // How far a drag has moved the row, in cards.
  const [drag, setDrag] = useState(0);
  const [done, setDone] = useState<{ what: 'copied' | 'saved' | 'failed'; path?: string; reason?: string } | null>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const wheel = useRef({ sum: 0, until: 0 });
  // A new count may change the set while the sheet is open.
  const at = Math.max(0, Math.min(set.length - 1, pos));
  const now = useRef({ at, n: set.length });
  now.current = { at, n: set.length };

  useEffect(() => setCards(set.map(draw)), [set]);

  const go = (i: number) => {
    const n = Math.max(0, Math.min(now.current.n - 1, i));
    if (n !== now.current.at) setDone(null);
    setPos(n);
  };

  useEffect(() => {
    sheet.current?.focus();
    const off = escOnTop(onClose);
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.altKey || e.ctrlKey) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        go(now.current.at + (e.key === 'ArrowLeft' ? -1 : 1));
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      off();
      window.removeEventListener('keydown', onKey, true);
    };
  }, []);

  // Two fingers sideways on the trackpad move one card per swipe.
  const onWheel = (e: React.WheelEvent) => {
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
    const w = wheel.current;
    const t = Date.now();
    if (t < w.until) return;
    w.sum += e.deltaX;
    if (Math.abs(w.sum) > 40) {
      go(now.current.at + (w.sum > 0 ? 1 : -1));
      w.sum = 0;
      w.until = t + 380;
    }
  };

  // A drag follows the pointer; past 30% of the way to the next card, or a
  // quick flick, it moves on. A click on a card at the side brings it front.
  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const x0 = e.clientX;
    const t0 = Date.now();
    const el = e.currentTarget as HTMLElement;
    const step = Math.max(1, (el.clientHeight - 20) * STEP);
    const hit = (e.target as Element).closest('[data-card]');
    const card = hit ? Number(hit.getAttribute('data-card')) : -1;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => setDrag((ev.clientX - x0) / step);
    const up = (ev: PointerEvent) => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      const dx = ev.clientX - x0;
      const quick = Math.abs(dx) > 24 && Date.now() - t0 < 250;
      setDrag(0);
      if (Math.abs(dx) > step * 0.3 || quick) go(now.current.at + (dx < 0 ? 1 : -1));
      else if (Math.abs(dx) < 5 && card >= 0 && card !== now.current.at) go(card);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  // The page copies the picture itself while his click still counts; if it
  // can't, the app copies it.
  async function copy() {
    const c = cards[at];
    if (!c) return;
    try {
      const blob = new Promise<Blob>((done, fail) => c.toBlob((b) => (b ? done(b) : fail(new Error('no picture'))), 'image/png'));
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setDone({ what: 'copied' });
      return;
    } catch {
      // The app's own clipboard below.
    }
    const png = await pngOf(c);
    const r = png ? await bridge().insights('copy', { png }) : { ok: false };
    setDone(r && r.ok ? { what: 'copied' } : { what: 'failed', reason: (r && r.reason) || "Couldn't copy it." });
  }
  async function save() {
    const c = cards[at];
    const png = c && (await pngOf(c));
    const r = png ? await bridge().insights('save', { png, name: `${name}-${set[at].id}` }) : { ok: false };
    setDone(r && r.ok && r.path ? { what: 'saved', path: r.path } : { what: 'failed', reason: (r && r.reason) || "Couldn't save it." });
  }

  // Over the whole window, the sidebar too.
  return createPortal(
    <>
      <div className="share-scrim" onClick={onClose} />
      <div className="share-sheet" role="dialog" aria-label="Share your numbers" tabIndex={-1} ref={sheet}>
        <div className="share-head">
          <span>Share your numbers</span>
          <button className="share-x" aria-label="Close" onClick={onClose}>
            <Svg d={CLOSE} size={14} />
          </button>
        </div>
        <div className={'share-stage' + (drag ? ' ins-dragging' : '')} onWheel={onWheel} onPointerDown={onDown}>
          {set.map((s, i) => {
            const p = i - at + drag;
            const far = Math.min(1, Math.abs(p));
            if (Math.abs(p) > 1.6) return null;
            return (
              <div
                className={'share-slide' + (i === at ? ' ins-on' : '')}
                key={s.id}
                data-card={i}
                aria-hidden={i !== at}
                style={
                  {
                    '--sh': s.bg,
                    transform: `translateX(calc(var(--share-h) * ${(p * STEP).toFixed(4)})) scale(${(1 - 0.16 * far).toFixed(3)})`,
                    opacity: 1 - 0.45 * far,
                    zIndex: i === at ? 2 : 1,
                  } as React.CSSProperties
                }
              >
                {cards[i] ? <Pic c={cards[i]} label={s.title} /> : <div className="share-wait" style={{ background: s.bg }} />}
              </div>
            );
          })}
        </div>
        {set.length > 1 && (
          <div className="share-dots" role="tablist" aria-label="Cards">
            {set.map((s, i) => (
              <button key={s.id} role="tab" aria-selected={i === at} aria-label={s.title} className={i === at ? 'ins-on' : ''} onClick={() => go(i)} />
            ))}
          </div>
        )}
        <div className="share-acts">
          <button className={'share-copy' + (done?.what === 'copied' ? ' ins-done' : '')} onClick={copy} disabled={!cards[at]}>
            <Svg d={done?.what === 'copied' ? TICK : COPY} />
            {done?.what === 'copied' ? 'Copied' : 'Copy image'}
          </button>
          <button className="share-save" onClick={save} disabled={!cards[at]}>
            <Svg d={done?.what === 'saved' ? TICK : SAVE} />
            {done?.what === 'saved' ? 'Saved' : 'Save'}
          </button>
        </div>
        <div className="share-note" role="status">
          {done?.what === 'saved' && (
            <>
              In Downloads ·{' '}
              <button className="share-link" onClick={() => done.path && bridge().insights('show', done.path)}>
                Show
              </button>
            </>
          )}
          {done?.what === 'failed' && done.reason}
        </div>
      </div>
    </>,
    document.body,
  );
}
