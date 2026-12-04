import { useEffect, useRef, useState } from 'react';
import { drawFigure, figureShapes } from './Chart';
import { escOnTop } from './Insights';

// The share sheet: his insights as a set of bold image cards, one colour
// each, swiped with dots. Each card is drawn on a canvas and shown as that
// canvas, so the picture he copies or saves is exactly the card he sees.
// Box names never go on a card.

type Base = { id: string; title: string; bg: string; ink?: boolean };
export type Share = Base &
  (
    | { kind: 'numbers'; rows: [string, string][] }
    | { kind: 'profile'; name: string; label: string; text: string; marks: { colour: string; share: number }[] }
    | { kind: 'quote'; head: string; label: string; text: string }
    | { kind: 'bars'; label: string; rows: { word: string; n: number; colour: string }[] }
    | { kind: 'grid'; rows: [string, string][]; levels: number[]; todayDow: number; colour: string }
  );

type Bridge = { insights(what: string, arg?: unknown): Promise<{ ok?: boolean; path?: string; reason?: string }> };
const bridge = () => (window as unknown as { chiefman: Bridge }).chiefman;

const W = 600;
const H = 360;
const SCALE = 2;
const SANS = '-apple-system, "SF Pro Text", system-ui, sans-serif';
const SERIF = 'ui-serif, "New York", Georgia, serif';
const CROWN = 'M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z';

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

function caps(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, colour: string) {
  ctx.font = `600 10px ${SANS}`;
  ctx.fillStyle = colour;
  (ctx as unknown as { letterSpacing: string }).letterSpacing = '1px';
  ctx.fillText(text.toUpperCase(), x, y);
  (ctx as unknown as { letterSpacing: string }).letterSpacing = '0px';
}

// The crown mark; a small one gets soft corners from a thin line round it.
function crown(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, colour: string, alpha: number, turn = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(turn);
  ctx.scale(size / 24, size / 24);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = colour;
  const p = new Path2D(CROWN);
  ctx.fill(p);
  if (size < 60) {
    ctx.lineJoin = 'round';
    ctx.strokeStyle = colour;
    ctx.lineWidth = 2;
    ctx.stroke(p);
  }
  ctx.restore();
}

function draw(s: Share, foot: string) {
  const canvas = document.createElement('canvas');
  canvas.width = W * SCALE;
  canvas.height = H * SCALE;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(SCALE, SCALE);
  const fg = s.ink ? '#0c0c0e' : '#ffffff';
  round(ctx, 0, 0, W, H, 24);
  ctx.fillStyle = s.bg;
  ctx.fill();
  ctx.save();
  ctx.clip();
  // A big faint crown rises behind the top right corner, the card's own mark.
  crown(ctx, 372, -30, 300, fg, s.ink ? 0.08 : 0.12, 0.1);
  ctx.restore();

  ctx.fillStyle = fg;
  ctx.font = `600 24px ${SANS}`;
  ctx.fillText(s.title, 36, 52);

  // The white card inside.
  const ix = 36;
  const iy = 76;
  const iw = W - 72;
  const ih = 200;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.12)';
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 4;
  round(ctx, ix, iy, iw, ih, 16);
  ctx.fillStyle = '#fdfdfd';
  ctx.fill();
  ctx.restore();

  const ink = '#0c0c0e';
  const quiet = '#5f5f67';
  const px = ix + 24;
  if (s.kind === 'numbers') {
    const gap = s.rows.length > 2 ? 54 : 70;
    const top = iy + ih / 2 - ((s.rows.length - 1) * gap) / 2 + 14;
    s.rows.forEach(([num, word], i) => {
      const y = top + i * gap;
      ctx.font = `400 42px ${SERIF}`;
      ctx.fillStyle = ink;
      ctx.fillText(num, px, y);
      const nw = ctx.measureText(num).width;
      ctx.font = `400 18px ${SANS}`;
      ctx.fillStyle = ink;
      ctx.fillText(word, px + nw + 10, y);
    });
  } else if (s.kind === 'profile' || s.kind === 'quote') {
    const head = s.kind === 'profile' ? s.name : s.head;
    const textW = s.kind === 'profile' ? 290 : iw - 48;
    ctx.font = `400 30px ${SERIF}`;
    ctx.fillStyle = ink;
    ctx.fillText(head, px, iy + 52);
    caps(ctx, s.label, px, iy + 74, ink);
    ctx.font = `400 14px ${SANS}`;
    ctx.fillStyle = quiet;
    wrap(ctx, s.text, textW)
      .slice(0, 5)
      .forEach((l, i) => ctx.fillText(l, px, iy + 104 + i * 21));
    if (s.kind === 'profile') drawFigure(ctx, figureShapes(s.marks), ix + iw - 198, iy + 40, 0.84);
  } else if (s.kind === 'bars') {
    caps(ctx, s.label, px, iy + 34, quiet);
    const max = Math.max(1, ...s.rows.map((r) => r.n));
    const rows = s.rows.slice(0, 6);
    const step = Math.min(26, 140 / Math.max(1, rows.length));
    rows.forEach((r, i) => {
      const y = iy + 56 + i * step;
      const bw = 240;
      round(ctx, px, y, bw, 10, 5);
      ctx.fillStyle = '#f0f0f3';
      ctx.fill();
      round(ctx, px, y, Math.max(10, (r.n / max) * bw), 10, 5);
      ctx.fillStyle = r.colour;
      ctx.fill();
      ctx.font = `600 15px ${SANS}`;
      ctx.fillStyle = ink;
      const n = String(r.n);
      ctx.fillText(n, px + bw + 16, y + 10);
      const nw = ctx.measureText(n).width;
      ctx.font = `400 15px ${SANS}`;
      ctx.fillStyle = quiet;
      ctx.fillText(r.word, px + bw + 22 + nw, y + 10);
    });
  } else if (s.kind === 'grid') {
    s.rows.forEach(([num, word], i) => {
      const y = iy + 78 + i * 64;
      ctx.font = `400 42px ${SERIF}`;
      ctx.fillStyle = ink;
      ctx.fillText(num, px, y);
      const nw = ctx.measureText(num).width;
      ctx.font = `400 16px ${SANS}`;
      ctx.fillText(word, px + nw + 10, y);
    });
    const cell = 10;
    const gap = 3;
    const cols = 16;
    const gx = ix + iw - 24 - (cols * (cell + gap) - gap);
    const gy = iy + (ih - (7 * (cell + gap) - gap)) / 2;
    const row = (s.todayDow + 6) % 7;
    const op = [0, 0.28, 0.5, 0.75, 1];
    for (let c = cols - 1, i = s.levels.length - 1; c >= 0; c--) {
      for (let r = c === cols - 1 ? row : 6; r >= 0 && i >= 0; r--, i--) {
        const v = s.levels[i];
        round(ctx, gx + c * (cell + gap), gy + r * (cell + gap), cell, cell, 2.5);
        ctx.fillStyle = v ? s.colour : '#ececf0';
        ctx.globalAlpha = v ? op[Math.min(4, v)] : 1;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }
  }

  // The foot: the mark and the name, and the date.
  crown(ctx, 36, 311, 20, fg, 1);
  ctx.fillStyle = fg;
  ctx.font = `600 18px ${SANS}`;
  ctx.fillText('chiefman', 62, 328);
  ctx.font = `400 14px ${SANS}`;
  ctx.globalAlpha = 0.8;
  ctx.textAlign = 'right';
  ctx.fillText(foot, W - 36, 328);
  ctx.textAlign = 'left';
  ctx.globalAlpha = 1;
  return canvas;
}

const pngOf = (c: HTMLCanvasElement) =>
  new Promise<Uint8Array | null>((done) => c.toBlob((b) => (b ? b.arrayBuffer().then((a) => done(new Uint8Array(a))) : done(null)), 'image/png'));

const Svg = ({ d }: { d: string }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
const COPY =
  'M10.5 9h8a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5h-8A1.5 1.5 0 0 1 9 18.5v-8A1.5 1.5 0 0 1 10.5 9z M15 6V5.5A1.5 1.5 0 0 0 13.5 4h-8A1.5 1.5 0 0 0 4 5.5v8A1.5 1.5 0 0 0 5.5 15H6';
const SAVE = 'M12 4v11 M7.5 10.5L12 15l4.5-4.5 M5 20h14';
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
  return <div ref={ref} />;
}

export function ShareSheet({ set, start, foot, name, onClose }: { set: Share[]; start: number; foot: string; name: string; onClose: () => void }) {
  const [at, setAt] = useState(Math.max(0, Math.min(set.length - 1, start)));
  const [cards, setCards] = useState<HTMLCanvasElement[]>([]);
  const [drag, setDrag] = useState(0);
  const [done, setDone] = useState<{ what: 'copied' | 'saved' | 'failed'; path?: string; reason?: string } | null>(null);
  const view = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const wheel = useRef({ sum: 0, until: 0 });
  const atRef = useRef(at);
  atRef.current = at;

  useEffect(() => setCards(set.map((s) => draw(s, foot))), [set, foot]);

  const go = (i: number) => {
    const n = Math.max(0, Math.min(set.length - 1, i));
    if (n !== atRef.current) setDone(null);
    setAt(n);
  };

  useEffect(() => {
    sheet.current?.focus();
    const off = escOnTop(onClose);
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.altKey || e.ctrlKey) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        go(atRef.current + (e.key === 'ArrowLeft' ? -1 : 1));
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
    const now = Date.now();
    if (now < w.until) return;
    w.sum += e.deltaX;
    if (Math.abs(w.sum) > 40) {
      go(atRef.current + (w.sum > 0 ? 1 : -1));
      w.sum = 0;
      w.until = now + 380;
    }
  };

  // A drag follows the pointer; past 30% of the card, or a quick flick, it moves on.
  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const x0 = e.clientX;
    const t0 = Date.now();
    const width = view.current?.clientWidth || 1;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => setDrag(ev.clientX - x0);
    const up = (ev: PointerEvent) => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      const dx = ev.clientX - x0;
      const quick = Math.abs(dx) > 24 && Date.now() - t0 < 250;
      setDrag(0);
      if (Math.abs(dx) > width * 0.3 || quick) go(atRef.current + (dx < 0 ? 1 : -1));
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

  return (
    <>
      <div className="share-scrim" onClick={onClose} />
      <div className="share-sheet" role="dialog" aria-label="Share" tabIndex={-1} ref={sheet}>
        <button className="ins-glass share-x tip" data-tip="Close  Esc" aria-label="Close" onClick={onClose}>
          <Svg d={CLOSE} />
        </button>
        <div className="share-view" ref={view} onWheel={onWheel} onPointerDown={onDown}>
          <div className={'share-track' + (drag ? ' ins-dragging' : '')} style={{ transform: `translateX(calc(${-at * 100}% + ${drag}px))` }}>
            {set.map((s, i) => (
              <div className="share-slide" key={s.id} aria-hidden={i !== at}>
                {cards[i] ? <Pic c={cards[i]} label={s.title} /> : <div className="share-wait" style={{ background: s.bg }} />}
              </div>
            ))}
          </div>
        </div>
        {set.length > 1 && (
          <div className="share-dots" role="tablist" aria-label="Cards">
            {set.map((s, i) => (
              <button key={s.id} role="tab" aria-selected={i === at} aria-label={s.title} className={i === at ? 'ins-on' : ''} onClick={() => go(i)} />
            ))}
          </div>
        )}
        <div className="share-acts">
          <button className="share-copy" onClick={copy} disabled={!cards[at]}>
            {done?.what === 'copied' ? 'Copied' : 'Copy image'}
            <Svg d={done?.what === 'copied' ? TICK : COPY} />
          </button>
          <button className="share-save tip" data-tip="Save to Downloads" aria-label="Save to Downloads" onClick={save} disabled={!cards[at]}>
            <Svg d={done?.what === 'saved' ? TICK : SAVE} />
          </button>
        </div>
        <div className="share-note" role="status">
          {done?.what === 'saved' && (
            <>
              Saved to Downloads ·{' '}
              <button className="share-link" onClick={() => done.path && bridge().insights('show', done.path)}>
                Show
              </button>
            </>
          )}
          {done?.what === 'failed' && done.reason}
        </div>
      </div>
    </>
  );
}
