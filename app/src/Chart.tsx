import { useLayoutEffect, useRef, useState } from 'react';

// The Insights charts: one per card, no grid lines, axis words small and
// quiet. His usual range is a band behind the marks.

export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.round(el.clientWidth)));
    ro.observe(el);
    setW(Math.round(el.clientWidth));
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

type Band = [number, number] | null;

// The middle half of a list: his usual range.
export function usual(values: number[]): Band {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (v.length < 7) return null;
  const q = (p: number) => {
    const i = (v.length - 1) * p;
    const lo = Math.floor(i);
    return v[lo] + (v[Math.min(v.length - 1, lo + 1)] - v[lo]) * (i - lo);
  };
  let lo = q(0.25);
  let hi = q(0.75);
  if (hi <= 0) return null;
  // Too thin to see: it gets a little room.
  const min = Math.max(hi * 0.08, 0.02);
  if (hi - lo < min) {
    lo = Math.max(0, lo - min / 2);
    hi = hi + min / 2;
  }
  return [lo, hi];
}

// Every chart with an axis is this tall, so the axis words of a row of cards
// stand on one line.
const PLOT = 150;
const AXIS = 20;
// Room for a day's number over the highest dot.
const TOP = 26;

// A day against his usual range: under, usual or above. Each has its colour
// (insights.css); with no range yet, a day takes the card's own colour.
export type Level = 'under' | 'usual' | 'above';
export const LEVEL_WORD: Record<Level, string> = { under: 'Under usual', usual: 'Usual', above: 'Above usual' };
export const levelOf = (v: number, band: Band): Level | null => (!band ? null : v > band[1] ? 'above' : v < band[0] ? 'under' : 'usual');

// A dot per day with its number above, joined by a thin grey line, over his
// usual band. A day with nothing done is a small grey dot with no number.
// The key names the three colours once he hovers the card (insights.css); it
// lies in the card's own foot, so showing it moves nothing.
export function DotChart({ values, labels, band, format, empty }: { values: number[]; labels: string[]; band: Band; format: (v: number) => string; empty?: boolean }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const right = band && !empty ? 40 : 0;
  const pw = Math.max(0, w - right);
  const max = Math.max(...values, band ? band[1] : 0, 0) * 1.08 || 1;
  const y = (v: number) => PLOT - (v / max) * (PLOT - TOP);
  const step = pw / Math.max(1, values.length);
  const x = (i: number) => step * i + step / 2;
  const pts = values.map((v, i) => [x(i), y(v)] as const);
  const line = pts.map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)},${py.toFixed(1)}`).join('');
  return (
    <div className="ins-chart ins-dots" ref={ref}>
      {w > 0 && (
        <svg width={w} height={PLOT + AXIS} aria-hidden="true">
          {band && !empty && (
            <>
              <rect className="ins-band" x={0} y={y(band[1])} width={pw} height={Math.max(2, y(band[0]) - y(band[1]))} rx={4} />
              <text className="ins-axis" x={pw + 6} y={(y(band[0]) + y(band[1])) / 2 + 4}>
                Usual
              </text>
            </>
          )}
          {empty ? (
            <path className="ins-emptyline" d={`M${x(0)},${TOP + (PLOT - TOP) * 0.62} C${pw * 0.3},${TOP + (PLOT - TOP) * 0.4} ${pw * 0.6},${TOP + (PLOT - TOP) * 0.8} ${x(values.length - 1)},${TOP + (PLOT - TOP) * 0.5}`} />
          ) : (
            <>
              <path className="ins-dotline" d={line} />
              {values.map((v, i) => {
                const [cx, cy] = pts[i];
                const today = i === values.length - 1;
                if (!(v > 0)) return <circle key={i} className="ins-lv-zero" cx={cx} cy={cy} r={3} />;
                const lv = 'ins-lv-' + (levelOf(v, band) || 'none');
                return (
                  <g key={i} className={lv}>
                    {today && <circle className="ins-halo" cx={cx} cy={cy} r={8} />}
                    <circle className="ins-dot" cx={cx} cy={cy} r={4.5} />
                    <text className="ins-dotn" x={cx} y={cy - 10} textAnchor="middle">
                      {format(v)}
                    </text>
                  </g>
                );
              })}
            </>
          )}
          {labels.map((l, i) => (
            <text key={i} className={'ins-axis' + (i === labels.length - 1 ? ' ins-today' : '')} x={x(i)} y={PLOT + AXIS - 4} textAnchor="middle">
              {l}
            </text>
          ))}
        </svg>
      )}
      {band && !empty && (
        <div className="ins-key">
          {(['under', 'usual', 'above'] as Level[]).map((l) => (
            <span key={l} className={'ins-lv-' + l}>
              <i />
              {LEVEL_WORD[l]}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

// Seven bars of one length with a dot at each day's value.
export function WeekBars({ values, labels, empty }: { values: number[]; labels: string[]; empty?: boolean }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const max = Math.max(...values, 1) * 1.1;
  const top = 10;
  const bottom = PLOT - 10;
  const y = (v: number) => bottom - (v / max) * (bottom - top);
  const x = (i: number) => 12 + (i * Math.max(0, w - 24)) / Math.max(1, values.length - 1);
  return (
    <div className="ins-chart" ref={ref}>
      {w > 0 && (
        <svg width={w} height={PLOT + AXIS} aria-hidden="true">
          {values.map((v, i) => (
            <g key={i}>
              <line className="ins-bar0" x1={x(i)} x2={x(i)} y1={top} y2={bottom} />
              {!empty && <circle className="ins-bardot" cx={x(i)} cy={y(v)} r={6} />}
              <text className={'ins-axis' + (i === values.length - 1 ? ' ins-today' : '')} x={x(i)} y={PLOT + AXIS - 4} textAnchor="middle">
                {labels[i]}
              </text>
            </g>
          ))}
        </svg>
      )}
    </div>
  );
}

// The asks of the week as one bar in two parts: what he answered himself and
// what he handed back, each named under it.
export function SplitBar({ answered, handed, empty }: { answered: number; handed: number; empty?: boolean }) {
  const none = empty || answered + handed === 0;
  return (
    <div className="ins-split">
      <div className="ins-splitbar">
        {none ? (
          <span className="ins-split0" />
        ) : (
          <>
            {answered > 0 && <span className="ins-splita" style={{ flex: `${answered} 1 0` }} />}
            {handed > 0 && <span className="ins-splitb" style={{ flex: `${handed} 1 0` }} />}
          </>
        )}
      </div>
      {!empty && (
        <div className="ins-splitkey">
          <span>
            <i className="ins-splita" />
            {answered} you answered
          </span>
          <span>
            <i className="ins-splitb" />
            {handed} you handed back
          </span>
        </div>
      )}
    </div>
  );
}

const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Twenty weeks of days, a week per column, Monday at the top; four shades of
// one colour, this week outlined. levels: one per day, oldest first, ending
// on today.
export function StreakGrid({ levels, today, empty }: { levels: number[]; today: Date; empty?: boolean }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  // 12 px days on a 16 px step; a wide card gets a little more of each.
  const step = Math.max(16, Math.min(20, Math.floor((w + 4) / 20)));
  const cell = step - 4;
  const row = (today.getDay() + 6) % 7;
  const cols = Math.max(4, Math.min(20, Math.floor((w + 4) / step)));
  const cells: { c: number; r: number; v: number }[] = [];
  for (let c = cols - 1, i = levels.length - 1; c >= 0; c--) {
    for (let r = c === cols - 1 ? row : 6; r >= 0 && i >= 0; r--, i--) cells.push({ c, r, v: levels[i] });
  }
  const top = 8;
  const tall = 7 * step - 4;
  const wide = cols * step - 4;
  // A month's name stands under its first week, clear of "This week". The
  // grid's first month gives way when the next one starts right beside it.
  const marks: { x: number; word: string }[] = [];
  let month = -1;
  for (let c = 0; c < cols; c++) {
    const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - row - (cols - 1 - c) * 7, 12);
    if (monday.getMonth() === month) continue;
    month = monday.getMonth();
    const x = c * step;
    if (x > wide - 84) continue;
    const last = marks[marks.length - 1];
    if (last && x - last.x < 32) marks.pop();
    marks.push({ x, word: MONTH[month] });
  }
  return (
    <div className="ins-chart" ref={ref}>
      {w > 0 && (
        <svg width={w} height={top + tall + 12 + AXIS} aria-hidden="true">
          {cells.map(({ c, r, v }) => (
            <rect key={c * 7 + r} className={'ins-s' + (empty ? 0 : Math.max(0, Math.min(4, v)))} x={c * step} y={top + r * step} width={cell} height={cell} rx={2} />
          ))}
          <rect className="ins-thisweek" x={(cols - 1) * step - 2} y={top - 4} width={cell + 4} height={tall + 8} rx={3} />
          {marks.map((m) => (
            <text key={m.x} className="ins-axis" x={m.x} y={top + tall + 12 + AXIS - 4}>
              {m.word}
            </text>
          ))}
          <text className="ins-axis" x={wide} y={top + tall + 12 + AXIS - 4} textAnchor="end">
            This week
          </text>
        </svg>
      )}
    </div>
  );
}

// A word, a bar and a count per kind of work.
export function KindBars({ rows, empty }: { rows: { word: string; n: number }[]; empty?: boolean }) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return (
    <div className="ins-kinds">
      {rows.map((r) => (
        <div className="ins-kind" key={r.word}>
          <span className="ins-kindw">{r.word}</span>
          <span className="ins-kindbar">{!empty && r.n > 0 && <i style={{ width: `max(6px, ${(r.n / max) * 100}%)` }} />}</span>
          <span className="ins-kindn">{empty ? '–' : r.n}</span>
        </div>
      ))}
    </div>
  );
}

// A Your style card's small chart: a few bars, the one that counts lit.
export function MiniBars({ values, lit }: { values: number[]; lit: number }) {
  const max = Math.max(1, ...values);
  return (
    <div className="ins-mini" aria-hidden="true">
      {values.map((v, i) => (
        <span key={i} className={i === lit ? 'ins-lit' : undefined} style={{ height: `${Math.max(6, Math.round((v / max) * 100))}%` }} />
      ))}
    </div>
  );
}

// ---- the profile drawing ----

// A faceless figure with its arms up, five small boxes on two arcs round it,
// on a cream disc. One list of shapes draws it twice: as SVG in the page and
// on a share card's canvas.
type Shape = {
  k: 'path' | 'rect' | 'circle';
  d?: string;
  a?: number[];
  fill?: string;
  stroke?: string;
  sop?: number;
  sw?: number;
  dash?: number[];
  box?: boolean;
};
export const FIG_W = 240;
export const FIG_H = 200;

const BOXES: [number, number, string][] = [
  [38, 88, '#3e7bfa'],
  [66, 44, '#ff9e64'],
  [108, 24, '#8b5cf6'],
  [150, 44, '#9ece6a'],
  [178, 88, '#ff79c6'],
];
const FIGURE: Shape[] = [
  { k: 'circle', a: [120, 108, 86], fill: '#f7ead6' },
  { k: 'path', d: 'M44 128A78 78 0 0 1 196 128', stroke: '#3b5b9a', sop: 0.3, sw: 2, dash: [2, 7] },
  { k: 'path', d: 'M70 120A52 52 0 0 1 170 120', stroke: '#3b5b9a', sop: 0.22, sw: 2, dash: [2, 7] },
  { k: 'path', d: 'M111 150v34M129 150v34', stroke: '#1f2a48', sw: 10 },
  { k: 'path', d: 'M100 156q0-48 20-48q20 0 20 48z', fill: '#3b5b9a' },
  { k: 'path', d: 'M104 126l-17-15M136 126l17-15', stroke: '#3b5b9a', sw: 8 },
  { k: 'circle', a: [120, 94, 12.5], fill: '#f6c493' },
  { k: 'path', d: 'M107.6 93a12.5 12.5 0 0 1 24.8-1.5q-12.4-7-24.8 1.5z', fill: '#1f2a48' },
  ...BOXES.map(([x, y, fill]) => ({ k: 'rect' as const, a: [x, y, 24, 24, 8], fill, box: true })),
  { k: 'path', d: 'M45 100.5l3.5 3.5l6.5-7M73 56h10M115 36h10M157 56h10M185 100h10', stroke: '#ffffff', sw: 2.4 },
];

export function figureSvg() {
  const el = (s: Shape) => {
    const paint = [
      s.fill ? `fill="${s.fill}"` : 'fill="none"',
      s.stroke ? `stroke="${s.stroke}" stroke-width="${s.sw ?? 1}" stroke-linecap="round" stroke-linejoin="round"` : '',
      s.sop != null ? `stroke-opacity="${s.sop}"` : '',
      s.dash ? `stroke-dasharray="${s.dash.join(' ')}"` : '',
      s.box ? 'class="fig-box"' : '',
    ].join(' ');
    const a = s.a || [];
    if (s.k === 'path') return `<path d="${s.d}" ${paint}/>`;
    if (s.k === 'rect') return `<rect x="${a[0]}" y="${a[1]}" width="${a[2]}" height="${a[3]}" rx="${a[4] ?? 0}" ${paint}/>`;
    return `<circle cx="${a[0]}" cy="${a[1]}" r="${a[2]}" ${paint}/>`;
  };
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${FIG_W} ${FIG_H}" aria-hidden="true">${FIGURE.map(el).join('')}</svg>`;
}

export function drawFigure(ctx: CanvasRenderingContext2D, x: number, y: number, scale: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const s of FIGURE) {
    const a = s.a || [];
    let p: Path2D;
    if (s.k === 'path') p = new Path2D(s.d);
    else {
      p = new Path2D();
      if (s.k === 'rect') p.roundRect(a[0], a[1], a[2], a[3], a[4] ?? 0);
      else p.arc(a[0], a[1], a[2], 0, Math.PI * 2);
    }
    if (s.fill) {
      ctx.fillStyle = s.fill;
      ctx.fill(p);
    }
    if (s.stroke) {
      ctx.strokeStyle = s.stroke;
      ctx.lineWidth = s.sw ?? 1;
      ctx.globalAlpha = s.sop ?? 1;
      ctx.setLineDash(s.dash || []);
      ctx.stroke(p);
      ctx.globalAlpha = 1;
    }
  }
  ctx.restore();
}
