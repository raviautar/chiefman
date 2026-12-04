import { useLayoutEffect, useRef, useState } from 'react';

// The Insights charts: one per card, no grid lines, axis words small and
// quiet. His usual range is a band behind the line; the newest point is a
// dot with a halo; "now" is a thin line with a chip on top.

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

// A smooth line that never swings past its points (monotone cubic).
export function smooth(pts: [number, number][]) {
  const n = pts.length;
  if (n === 0) return '';
  if (n === 1) return `M${pts[0][0]},${pts[0][1]}`;
  const dx: number[] = [];
  const m: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx.push(pts[i + 1][0] - pts[i][0]);
    m.push((pts[i + 1][1] - pts[i][1]) / (dx[i] || 1));
  }
  const t: number[] = [m[0]];
  for (let i = 1; i < n - 1; i++) t.push(m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2);
  t.push(m[n - 2]);
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) {
      t[i] = 0;
      t[i + 1] = 0;
      continue;
    }
    const a = t[i] / m[i];
    const b = t[i + 1] / m[i];
    const s = a * a + b * b;
    if (s > 9) {
      const k = 3 / Math.sqrt(s);
      t[i] = k * a * m[i];
      t[i + 1] = k * b * m[i];
    }
  }
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[i + 1];
    const h = dx[i] / 3;
    d += `C${(x0 + h).toFixed(1)},${(y0 + t[i] * h).toFixed(1)} ${(x1 - h).toFixed(1)},${(y1 - t[i + 1] * h).toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`;
  }
  return d;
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

const PLOT_H = 88;
const TOP = 26;
const AXIS = 16;

export function LineChart({
  values,
  band,
  colour,
  chip,
  labels,
  empty,
}: {
  values: number[];
  band: Band;
  colour: string;
  chip?: string;
  labels: [string, string, string];
  empty?: boolean;
}) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const right = band ? 40 : 4;
  const pw = Math.max(0, w - right);
  const max = Math.max(...values, band ? band[1] : 0, 0) * 1.15 || 1;
  const y = (v: number) => TOP + PLOT_H - (v / max) * PLOT_H;
  const x = (i: number) => (values.length > 1 ? (i / (values.length - 1)) * (pw - 8) + 4 : pw / 2);
  const pts = values.map((v, i) => [x(i), y(v)] as [number, number]);
  const line = smooth(pts);
  const last = pts[pts.length - 1];
  return (
    <div className="ins-chart" ref={ref}>
      {w > 0 && (
        <svg width={w} height={TOP + PLOT_H + AXIS} aria-hidden="true">
          {band && (
            <>
              <rect className="ins-band"x={0} y={y(band[1])} width={pw} height={Math.max(2, y(band[0]) - y(band[1]))} rx={4} />
              <text className="ins-axis"x={pw + 6} y={(y(band[0]) + y(band[1])) / 2 + 4}>
                Usual
              </text>
            </>
          )}
          {empty ? (
            <path className="ins-emptyline"d={`M4,${TOP + PLOT_H * 0.62} C${pw * 0.3},${TOP + PLOT_H * 0.4} ${pw * 0.6},${TOP + PLOT_H * 0.8} ${pw - 4},${TOP + PLOT_H * 0.5}`} />
          ) : (
            <>
              <path d={line} fill="none" stroke={colour} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
              {last && (
                <>
                  <line className="ins-nowline"x1={last[0]} x2={last[0]} y1={TOP - 4} y2={TOP + PLOT_H} />
                  <circle cx={last[0]} cy={last[1]} r={6} fill={colour} opacity={0.25} />
                  <circle cx={last[0]} cy={last[1]} r={3} fill={colour} />
                </>
              )}
            </>
          )}
          <text className="ins-axis"x={0} y={TOP + PLOT_H + AXIS - 2}>
            {labels[0]}
          </text>
          <text className="ins-axis"x={pw / 2} y={TOP + PLOT_H + AXIS - 2} textAnchor="middle">
            {labels[1]}
          </text>
          <text className="ins-axis"x={pw} y={TOP + PLOT_H + AXIS - 2} textAnchor="end">
            {labels[2]}
          </text>
        </svg>
      )}
      {chip && last && !empty && (
        <span className="ins-nowchip"style={{ right: Math.max(0, w - last[0] - 8) }}>
          {chip}
        </span>
      )}
    </div>
  );
}

// A day against his usual range: under, usual or above. Each has its colour
// (insights.css); with no range yet, a day takes the card's own colour.
export type Level = 'under' | 'usual' | 'above';
export const LEVEL_WORD: Record<Level, string> = { under: 'Under usual', usual: 'Usual', above: 'Above usual' };
export const levelOf = (v: number, band: Band): Level | null => (!band ? null : v > band[1] ? 'above' : v < band[0] ? 'under' : 'usual');

// A dot per day with its number above, joined by a thin grey line, over his
// usual band. A day with nothing done is a small grey dot with no number.
// The key names the three colours once he hovers the card (insights.css).
export function DotChart({ values, labels, band, format, empty }: { values: number[]; labels: string[]; band: Band; format: (v: number) => string; empty?: boolean }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const right = band ? 40 : 0;
  const pw = Math.max(0, w - right);
  const max = Math.max(...values, band ? band[1] : 0, 0) * 1.15 || 1;
  const y = (v: number) => TOP + PLOT_H - (v / max) * PLOT_H;
  const step = pw / Math.max(1, values.length);
  const x = (i: number) => step * i + step / 2;
  const pts = values.map((v, i) => [x(i), y(v)] as const);
  const line = pts.map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)},${py.toFixed(1)}`).join('');
  const bottom = TOP + PLOT_H;
  // The key lies in the card's own foot, under the day letters, so showing it
  // moves nothing.
  return (
    <div className="ins-chart ins-dots" ref={ref}>
      {w > 0 && (
        <svg width={w} height={bottom + AXIS - 1} aria-hidden="true">
          {band && !empty && (
            <>
              <rect className="ins-band" x={0} y={y(band[1])} width={pw} height={Math.max(2, y(band[0]) - y(band[1]))} rx={4} />
              <text className="ins-axis" x={pw + 6} y={(y(band[0]) + y(band[1])) / 2 + 4}>
                Usual
              </text>
            </>
          )}
          {empty ? (
            <path className="ins-emptyline" d={`M${x(0)},${TOP + PLOT_H * 0.62} C${pw * 0.3},${TOP + PLOT_H * 0.4} ${pw * 0.6},${TOP + PLOT_H * 0.8} ${x(values.length - 1)},${TOP + PLOT_H * 0.5}`} />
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
            <text key={i} className={'ins-axis' + (i === labels.length - 1 ? ' ins-today' : '')} x={x(i)} y={bottom + AXIS - 3} textAnchor="middle">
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

// Seven bars of one length with a dot at each day's value; his usual range
// as a band across them.
export function WeekBars({ values, labels, band, colour, empty }: { values: number[]; labels: string[]; band: Band; colour: string; empty?: boolean }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const right = band ? 40 : 0;
  const pw = Math.max(0, w - right);
  const max = Math.max(...values, band ? band[1] : 0, 1) * 1.15;
  const top = 8;
  const y = (v: number) => top + PLOT_H + TOP - 8 - (v / max) * (PLOT_H + TOP - 8);
  const step = pw / values.length;
  const bottom = top + PLOT_H + TOP - 8;
  return (
    <div className="ins-chart" ref={ref}>
      {w > 0 && (
        <svg width={w} height={bottom + AXIS + 4} aria-hidden="true">
          {band && !empty && (
            <>
              <rect className="ins-band"x={0} y={y(band[1])} width={pw} height={Math.max(2, y(band[0]) - y(band[1]))} rx={4} />
              <text className="ins-axis"x={pw + 6} y={(y(band[0]) + y(band[1])) / 2 + 4}>
                Usual
              </text>
            </>
          )}
          {values.map((v, i) => {
            const cx = step * i + step / 2;
            const today = i === values.length - 1;
            return (
              <g key={i}>
                <rect className="ins-cell0"x={cx - 3} y={top} width={6} height={bottom - top} rx={3} />
                {!empty && v > 0 && (
                  <>
                    {today && <circle cx={cx} cy={y(v)} r={7} fill={colour} opacity={0.25} />}
                    <circle cx={cx} cy={y(v)} r={4} fill={colour} />
                  </>
                )}
                <text className={'ins-axis' + (today ? ' ins-today' : '')} x={cx} y={bottom + AXIS} textAnchor="middle">
                  {labels[i]}
                </text>
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}

// Sixteen weeks of days, Monday at the top; four shades of one colour, this
// week outlined. levels: one per day, oldest first, ending today.
export function StreakGrid({ levels, colour, todayDow, empty }: { levels: number[]; colour: string; todayDow: number; empty?: boolean }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const cell = 10;
  const gap = 3;
  // Monday is row 0; the last column ends with today and the days left in
  // this week.
  const pad = 2;
  const row = (todayDow + 6) % 7;
  const cols = Math.max(4, Math.min(16, Math.floor((w - pad * 2 + gap) / (cell + gap))));
  const cells: { c: number; r: number; v: number }[] = [];
  for (let c = cols - 1, i = levels.length - 1; c >= 0; c--) {
    for (let r = c === cols - 1 ? row : 6; r >= 0 && i >= 0; r--, i--) cells.push({ c, r, v: levels[i] });
  }
  const tall = 7 * (cell + gap) - gap;
  const op = [0, 0.28, 0.5, 0.75, 1];
  return (
    <div className="ins-chart ins-gridwrap" ref={ref}>
      {w > 0 && (
        <svg width={pad * 2 + cols * (cell + gap) - gap} height={pad * 2 + tall} aria-hidden="true">
          {cells.map(({ c, r, v }) => (
            <rect
              key={c * 7 + r}
              x={pad + c * (cell + gap)}
              y={pad + r * (cell + gap)}
              width={cell}
              height={cell}
              rx={2.5}
              className={!v || empty ? 'ins-cell0' : undefined}
              style={!v || empty ? undefined : { fill: colour, fillOpacity: op[Math.min(4, v)] }}
            />
          ))}
          <rect className="ins-thisweek"x={pad + (cols - 1) * (cell + gap) - 1.5} y={pad - 1.5} width={cell + 3} height={tall + 3} rx={4} />
        </svg>
      )}
    </div>
  );
}

// ---- the profile drawing ----

// A faceless figure at a laptop, under three arcs; on each arc a small box
// in the colour of a kind of work, further along the more of his work it is
// (it moves with his numbers). One list of shapes draws it twice: as SVG in
// the page and on a share card's canvas.
type Shape = {
  k: 'path' | 'rect' | 'circle' | 'ellipse';
  d?: string;
  a?: number[];
  fill?: string;
  op?: number;
  stroke?: string;
  sop?: number;
  sw?: number;
  t?: [number, number];
  box?: boolean;
};
export const FIG_W = 220;
export const FIG_H = 150;

export function figureShapes(marks: { colour: string; share: number }[]): Shape[] {
  const cx = 110;
  const cy = 146;
  const arcs = [
    [100, 98],
    [80, 78],
    [60, 58],
  ];
  const t: [number, number] = [80, 90];
  const out: Shape[] = [
    { k: 'path', d: `M${cx - 100},${cy}A100,98 0 0 1 ${cx + 100},${cy}Z`, fill: 'sky' },
    ...arcs.map(([rx, ry]) => ({ k: 'path' as const, d: `M${cx - rx},${cy}A${rx},${ry} 0 0 1 ${cx + rx},${cy}`, stroke: '#3b5b9a', sop: 0.22, sw: 1.5 })),
    { k: 'ellipse', a: [30, 56, 34, 3.5], fill: '#1f2a48', op: 0.14, t },
    { k: 'path', d: 'M13 54V33c0-8 7.6-13 17-13s17 5 17 13v21z', fill: '#3b5b9a', t },
    { k: 'rect', a: [26, 15, 8, 8, 3], fill: '#f7ead6', t },
    { k: 'circle', a: [30, 11, 9], fill: '#f7ead6', t },
    { k: 'path', d: 'M21 11c0-6.5 4-10 9-10s9 3.4 9 9c-3-3.4-10.5-4.2-18 1z', fill: '#1f2a48', t },
    { k: 'rect', a: [14, 34, 32, 20, 3], fill: '#f59a4a', t },
    { k: 'path', d: 'M26.5 41.5l1.6 1.5 1.9-2.7 1.9 2.7 1.6-1.5-.8 4.2h-5.4z', fill: '#f7ead6', t },
    { k: 'rect', a: [0, 53, 60, 4, 2], fill: '#1f2a48', t },
    { k: 'path', d: 'M50 4l1 2.6 2.6 1-2.6 1-1 2.6-1-2.6-2.6-1 2.6-1z', fill: '#f59a4a', t },
  ];
  const most = Math.max(0.0001, ...marks.map((m) => m.share));
  marks.slice(0, 3).forEach((m, i) => {
    const [rx, ry] = arcs[i];
    const at = Math.PI * (1 - (0.18 + 0.64 * Math.max(0, Math.min(1, m.share / most))));
    const x = cx + rx * Math.cos(at);
    const y = cy - ry * Math.sin(at);
    out.push({ k: 'rect', a: [x - 8, y - 8, 16, 16, 4.5], fill: m.colour, box: true }, { k: 'circle', a: [x, y, 2], fill: '#ffffff', box: true });
  });
  return out;
}

const f1 = (n: number) => +n.toFixed(1);

export function figureSvg(shapes: Shape[]) {
  const el = (s: Shape) => {
    const paint = [
      s.fill ? `fill="${s.fill === 'sky' ? 'url(#fig-sky)' : s.fill}"` : 'fill="none"',
      s.op != null ? `fill-opacity="${s.op}"` : '',
      s.stroke ? `stroke="${s.stroke}" stroke-width="${s.sw ?? 1}"` : '',
      s.sop != null ? `stroke-opacity="${s.sop}"` : '',
      s.t ? `transform="translate(${s.t[0]} ${s.t[1]})"` : '',
      s.box ? 'class="fig-box"' : '',
    ].join(' ');
    const a = (s.a || []).map(f1);
    if (s.k === 'path') return `<path d="${s.d}" ${paint}/>`;
    if (s.k === 'rect') return `<rect x="${a[0]}" y="${a[1]}" width="${a[2]}" height="${a[3]}" rx="${a[4] ?? 0}" ${paint}/>`;
    if (s.k === 'circle') return `<circle cx="${a[0]}" cy="${a[1]}" r="${a[2]}" ${paint}/>`;
    return `<ellipse cx="${a[0]}" cy="${a[1]}" rx="${a[2]}" ry="${a[3]}" ${paint}/>`;
  };
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${FIG_W} ${FIG_H}" aria-hidden="true"><defs><linearGradient id="fig-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3b5b9a" stop-opacity=".16"/><stop offset="1" stop-color="#f59a4a" stop-opacity=".18"/></linearGradient></defs>${shapes
    .map(el)
    .join('')}</svg>`;
}

export function drawFigure(ctx: CanvasRenderingContext2D, shapes: Shape[], x: number, y: number, scale: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  for (const s of shapes) {
    ctx.save();
    if (s.t) ctx.translate(s.t[0], s.t[1]);
    const a = s.a || [];
    let p: Path2D;
    if (s.k === 'path') p = new Path2D(s.d);
    else {
      p = new Path2D();
      if (s.k === 'rect') p.roundRect(a[0], a[1], a[2], a[3], a[4] ?? 0);
      else if (s.k === 'circle') p.arc(a[0], a[1], a[2], 0, Math.PI * 2);
      else p.ellipse(a[0], a[1], a[2], a[3], 0, 0, Math.PI * 2);
    }
    if (s.fill) {
      if (s.fill === 'sky') {
        const g = ctx.createLinearGradient(0, 48, 0, 146);
        g.addColorStop(0, 'rgba(59,91,154,0.16)');
        g.addColorStop(1, 'rgba(245,154,74,0.18)');
        ctx.fillStyle = g;
      } else ctx.fillStyle = s.fill;
      ctx.globalAlpha = s.op ?? 1;
      ctx.fill(p);
    }
    if (s.stroke) {
      ctx.strokeStyle = s.stroke;
      ctx.lineWidth = s.sw ?? 1;
      ctx.globalAlpha = s.sop ?? 1;
      ctx.stroke(p);
    }
    ctx.restore();
  }
  ctx.restore();
}

// A bar, a count and a word per kind of work.
export function KindBars({ rows, empty }: { rows: { word: string; n: number; colour: string }[]; empty?: boolean }) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return (
    <div className="ins-kinds">
      {rows.map((r) => (
        <div className="ins-kind" key={r.word}>
          <span className="ins-kindbar">
            <i style={{ width: empty ? '0%' : `max(6px, ${(r.n / max) * 100}%)`, background: r.colour }} />
          </span>
          <span className="ins-kindn">{empty ? '–' : r.n}</span>
          <span className="ins-kindw">{r.word}</span>
        </div>
      ))}
    </div>
  );
}
