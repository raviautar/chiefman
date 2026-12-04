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
  const id = useRef('ln' + Math.random().toString(36).slice(2, 8)).current;
  return (
    <div className="chart" ref={ref}>
      {w > 0 && (
        <svg width={w} height={TOP + PLOT_H + AXIS} aria-hidden="true">
          <defs>
            <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={colour} stopOpacity="0.14" />
              <stop offset="1" stopColor={colour} stopOpacity="0" />
            </linearGradient>
          </defs>
          {band && (
            <>
              <rect className="band" x={0} y={y(band[1])} width={pw} height={Math.max(2, y(band[0]) - y(band[1]))} rx={4} />
              <text className="axis" x={pw + 6} y={(y(band[0]) + y(band[1])) / 2 + 4}>
                Usual
              </text>
            </>
          )}
          {empty ? (
            <path className="empty-line" d={`M4,${TOP + PLOT_H * 0.62} C${pw * 0.3},${TOP + PLOT_H * 0.4} ${pw * 0.6},${TOP + PLOT_H * 0.8} ${pw - 4},${TOP + PLOT_H * 0.5}`} />
          ) : (
            <>
              {last && <path d={`${line}L${last[0]},${TOP + PLOT_H}L${pts[0][0]},${TOP + PLOT_H}Z`} fill={`url(#${id})`} />}
              <path d={line} fill="none" stroke={colour} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
              {last && (
                <>
                  <line className="now" x1={last[0]} x2={last[0]} y1={TOP - 4} y2={TOP + PLOT_H} />
                  <circle cx={last[0]} cy={last[1]} r={6} fill={colour} opacity={0.25} />
                  <circle cx={last[0]} cy={last[1]} r={3} fill={colour} />
                </>
              )}
            </>
          )}
          <text className="axis" x={0} y={TOP + PLOT_H + AXIS - 2}>
            {labels[0]}
          </text>
          <text className="axis" x={pw / 2} y={TOP + PLOT_H + AXIS - 2} textAnchor="middle">
            {labels[1]}
          </text>
          <text className="axis" x={pw} y={TOP + PLOT_H + AXIS - 2} textAnchor="end">
            {labels[2]}
          </text>
        </svg>
      )}
      {chip && last && !empty && (
        <span className="now-chip" style={{ right: Math.max(0, w - last[0] - 8) }}>
          {chip}
        </span>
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
    <div className="chart" ref={ref}>
      {w > 0 && (
        <svg width={w} height={bottom + AXIS + 4} aria-hidden="true">
          {band && !empty && (
            <>
              <rect className="band" x={0} y={y(band[1])} width={pw} height={Math.max(2, y(band[0]) - y(band[1]))} rx={4} />
              <text className="axis" x={pw + 6} y={(y(band[0]) + y(band[1])) / 2 + 4}>
                Usual
              </text>
            </>
          )}
          {values.map((v, i) => {
            const cx = step * i + step / 2;
            const today = i === values.length - 1;
            return (
              <g key={i}>
                <rect className="track" x={cx - 3} y={top} width={6} height={bottom - top} rx={3} />
                {!empty && v > 0 && (
                  <>
                    {today && <circle cx={cx} cy={y(v)} r={7} fill={colour} opacity={0.25} />}
                    <circle cx={cx} cy={y(v)} r={4} fill={colour} />
                  </>
                )}
                <text className={'axis' + (today ? ' on' : '')} x={cx} y={bottom + AXIS} textAnchor="middle">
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
    <div className="chart grid" ref={ref}>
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
              className={!v || empty ? 'track' : undefined}
              style={!v || empty ? undefined : { fill: colour, fillOpacity: op[Math.min(4, v)] }}
            />
          ))}
          <rect className="this-week" x={pad + (cols - 1) * (cell + gap) - 1.5} y={pad - 1.5} width={cell + 3} height={tall + 3} rx={4} />
        </svg>
      )}
    </div>
  );
}

// A bar, a count and a word per kind of work.
export function KindBars({ rows, empty }: { rows: { word: string; n: number; colour: string }[]; empty?: boolean }) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return (
    <div className="kinds">
      {rows.map((r) => (
        <div className="kind" key={r.word}>
          <span className="kind-bar">
            <i style={{ width: empty ? '0%' : `max(6px, ${(r.n / max) * 100}%)`, background: r.colour }} />
          </span>
          <span className="kind-n">{empty ? '–' : r.n}</span>
          <span className="kind-w">{r.word}</span>
        </div>
      ))}
    </div>
  );
}
