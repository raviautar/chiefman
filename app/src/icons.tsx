import type { CSSProperties, ReactNode } from 'react';
import type { Box, State } from './api';
import { startFlicker } from './flicker';

startFlicker();

// Every icon in the app: drawn on a 24 grid, shown at 16px, one line weight.
// Colour comes from the text around it (currentColor), so the stylesheet
// sets it. The boxes' tiles and the cards' kind tiles are filled, in colour.
const W = 2;

export const ICON: Record<string, string> = {
  crown: 'M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z',
  columns: 'M12 3l9 5H3z M5 10v8 M9.5 10v8 M14.5 10v8 M19 10v8 M3 21h18',
  check: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z M8 12.5l3 3l5-6.5',
  wrench: 'M14.7 6.3a4 4 0 0 0-5.4 5.4L4 17l3 3l5.3-5.3a4 4 0 0 0 5.4-5.4l-2.5 2.5l-2.4-.6l-.6-2.4z',
  eye: 'M2 12s3.5-7 10-7s10 7 10 7s-3.5 7-10 7S2 12 2 12z M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6z',
  bubble: 'M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z',
  window: 'M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z M3 9h18',
  doc: 'M7 3h7l4 4v14H7z M14 3v4h4 M10 12h5 M10 16h5',
};

// The marks the app draws itself, besides a box's own picture.
const MARK: Record<string, string> = {
  tick: 'M5 12.5l4.5 4.5L19 7.5',
  up: 'M12 19V5M5.5 11.5L12 5l6.5 6.5',
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6L6 18',
  down: 'M6 9l6 6 6-6',
  above: 'M6 15l6-6 6 6',
  right: 'M9 5l7 7-7 7',
  terminal: 'M6 4.5h12a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3v-9a3 3 0 0 1 3-3z M7.5 9.5l3 2.5-3 2.5 M12.5 15h4',
  chat: ICON.bubble,
  ask: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.4 M12 17h.01',
  waves: 'M12 10.9a1.1 1.1 0 1 0 0 2.2a1.1 1.1 0 1 0 0-2.2z M15.2 8.8a4.5 4.5 0 0 1 0 6.4 M8.8 8.8a4.5 4.5 0 0 0 0 6.4 M18 6a8.5 8.5 0 0 1 0 12 M6 6a8.5 8.5 0 0 0 0 12',
  cross: 'M3 3l18 18',
  steps: 'M9 6h11 M9 12h11 M9 18h11 M4.5 6h.01 M4.5 12h.01 M4.5 18h.01',
  out: 'M7 17L17 7 M9 7h8v8',
  jump: 'M12 5v14 M6 13l6 6l6-6',
  pen: 'M4 20h4L19 9l-4-4L4 16z M13.5 6.5l4 4',
  hand: 'M8 13V5.5a1.5 1.5 0 0 1 3 0V12 M11 11V4.5a1.5 1.5 0 0 1 3 0V12 M14 11.5V6a1.5 1.5 0 0 1 3 0v8a7 7 0 0 1-7 7h-.5a6 6 0 0 1-5-2.7L3 15.5a1.5 1.5 0 0 1 2.5-1.7L8 16',
  passed: ICON.check,
  failed: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z M9 9l6 6 M15 9l-6 6',
  clock: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z M12 7v5l3 2',
  reply: 'M9.5 14.5L4.5 9.5l5-5 M4.5 9.5H14a5.5 5.5 0 0 1 5.5 5.5v4',
  copy: 'M10.5 9h8a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5h-8A1.5 1.5 0 0 1 9 18.5v-8A1.5 1.5 0 0 1 10.5 9z M15 6V5.5A1.5 1.5 0 0 0 13.5 4h-8A1.5 1.5 0 0 0 4 5.5v8A1.5 1.5 0 0 0 5.5 15H6',
  // Swipes, the sidebar foot and the ask pill.
  hide: 'M3 12s3.5-7 9-7c1.6 0 3 .5 4.2 1.2 M21 12s-3.5 7-9 7c-1.6 0-3-.5-4.2-1.2 M9.9 14.1a3 3 0 0 1 4.2-4.2 M4 20L20 4',
  trash: 'M4.5 7h15 M9.5 7V5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v2 M6.5 7l.8 12.1a1 1 0 0 0 1 .9h7.4a1 1 0 0 0 1-.9L17.5 7',
  skip: 'M5 6l7 6-7 6z M14 6v12 M19 6v12',
  sparkle: 'M12 3.5l1.9 5.1 5.1 1.9-5.1 1.9L12 17.5l-1.9-5.1L5 10.5l5.1-1.9z M18.5 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z',
  insights: 'M4 20V10 M10 20V4 M16 20v-7 M21 20H3',
  pin: 'M8 3.5h8 M9.5 3.5v5.8L7 13.5h10l-2.5-4.2V3.5 M12 13.5V21',
  gear: 'M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6z M19.4 13.5a7.6 7.6 0 0 0 0-3l2-1.6-2-3.4-2.4.9a7.6 7.6 0 0 0-2.6-1.5L14 2.5h-4l-.4 2.4A7.6 7.6 0 0 0 7 6.4l-2.4-.9-2 3.4 2 1.6a7.6 7.6 0 0 0 0 3l-2 1.6 2 3.4 2.4-.9a7.6 7.6 0 0 0 2.6 1.5l.4 2.4h4l.4-2.4a7.6 7.6 0 0 0 2.6-1.5l2.4.9 2-3.4z',
  share: 'M12 15V3.5 M7.5 8L12 3.5 16.5 8 M5 12v6.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V12',
  undo: 'M9 14L4 9l5-5 M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  sync: 'M20 12a8 8 0 0 1-14.3 4.9 M4 12a8 8 0 0 1 14.3-4.9 M18.5 3v4.2h-4.2 M5.5 21v-4.2h4.2',
  menu: 'M5 12h.01 M12 12h.01 M19 12h.01',
};

export const SYMBOLS = ['doc', 'crown', 'columns', 'check', 'wrench', 'eye', 'bubble', 'window'];

function Svg({ d, className }: { d: string; className?: string }) {
  return (
    <svg className={className} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={W} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

// One of the app's marks by name: tick, up, plus, close, down, above, right,
// terminal, chat, ask, steps, out, jump, pen, hand, passed, failed, clock,
// reply, copy.
export function Icon({ name, className }: { name: string; className?: string }) {
  return <Svg d={MARK[name] || MARK.tick} className={className} />;
}

export function BoxIcon({ icon }: { icon: string }) {
  return <Svg d={ICON[icon] || ICON.doc} />;
}

// The chief's crown in gold, as in the logo.
function Crown() {
  return (
    <svg className="av-g" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
      <defs>
        <linearGradient id="av-gold" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff3c4" />
          <stop offset="0.45" stopColor="#ffcc45" />
          <stop offset="1" stopColor="#e38d14" />
        </linearGradient>
        <linearGradient id="av-band" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffd768" />
          <stop offset="1" stopColor="#c2700c" />
        </linearGradient>
      </defs>
      <path d="M4.4 15.6L3.6 8.4l4.1 3.5L12 5.8l4.3 6.1l4.1-3.5l-.8 7.2z" fill="url(#av-gold)" stroke="url(#av-gold)" strokeWidth="1.4" strokeLinejoin="round" />
      <circle cx="3.6" cy="7.7" r="1.6" fill="url(#av-gold)" />
      <circle cx="12" cy="5" r="1.6" fill="url(#av-gold)" />
      <circle cx="20.4" cy="7.7" r="1.6" fill="url(#av-gold)" />
      <rect x="3.3" y="15" width="17.4" height="4.2" rx="1.5" fill="url(#av-band)" />
    </svg>
  );
}

// A box's icon as its tile shows it: filled white (gw, gs with a rounding
// line), its details in the tile's own colour (gd lines, gf fills).
const GLYPH: Record<string, ReactNode> = {
  doc: (
    <>
      <path className="gw" d="M6.5 2.5h7.8L19 7.2V20a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 20V4a1.5 1.5 0 0 1 1.5-1.5z" />
      <path className="gd" d="M14 2.8V6.5a1 1 0 0 0 1 1h3.7 M8.5 12.5h7 M8.5 16.5h4.5" />
    </>
  ),
  columns: (
    <>
      <path className="gs" d="M12 3l8.5 4.3v1.2h-17V7.3z M5.2 11h2.6v6.5H5.2z M10.7 11h2.6v6.5h-2.6z M16.2 11h2.6v6.5h-2.6z M3.5 19.5h17v1.5h-17z" />
      <path className="gd" d="M12 6.2v.01" />
    </>
  ),
  check: (
    <>
      <path className="gw" d="M12 2.5a9.5 9.5 0 1 1 0 19a9.5 9.5 0 1 1 0-19z" />
      <path className="gd" d="M7.8 12.3l2.9 2.9l5.5-6.2" />
    </>
  ),
  wrench: (
    <>
      <path className="gs" d="M14.7 6.3a4 4 0 0 0-5.4 5.4L4 17l3 3l5.3-5.3a4 4 0 0 0 5.4-5.4l-2.5 2.5l-2.4-.6l-.6-2.4z" />
      <path className="gd" d="M6.4 17.6v.01" />
    </>
  ),
  eye: (
    <>
      <path className="gw" d="M1.8 12s3.8-7 10.2-7s10.2 7 10.2 7s-3.8 7-10.2 7S1.8 12 1.8 12z" />
      <circle className="gf" cx="12" cy="12" r="3.8" />
      <circle className="gw" cx="13.3" cy="10.7" r="1.1" />
    </>
  ),
  bubble: (
    <>
      <path className="gw" d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />
      <path className="gd" d="M9.3 12h.01 M13 12h.01 M16.7 12h.01" />
    </>
  ),
  window: (
    <>
      <path className="gw" d="M4.5 4h15A1.5 1.5 0 0 1 21 5.5v13a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5v-13A1.5 1.5 0 0 1 4.5 4z" />
      <path className="gd thin" d="M3 8.6h18 M5.9 6.3h.01 M8.4 6.3h.01 M6.5 12.5h7 M6.5 15.8h4.5" />
    </>
  ),
};

function Glyph({ icon }: { icon: string }) {
  return (
    <svg className="av-g" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
      {GLYPH[icon] || GLYPH.doc}
    </svg>
  );
}

// Done puts a check on a box's tile that pops in once; the row's tint and
// word say every other state.
const DONE_MARK = 'M5.5 12.5l4 4L18.5 7.5';

// A box's state as its tmux tab shows it, in words.
export const STATE_WORD: Record<State, string> = {
  working: 'Working',
  limit: 'At limit',
  asks: 'Asks you',
  waiting: 'Waiting',
  done: 'Done',
  compacting: 'Compacting',
};

// The classes that paint something in a state's colour (styles.css); a
// working one flickers.
export const stateClass = (s: State | null | undefined) => (s ? ` st st-${s}${s === 'working' ? ' flicker' : ''}` : '');

const isGone = (box: Box) => box.status === 'off' || box.status === 'ended' || box.status === 'failed';
const saidOf = (box: Box) => (box.tab ? STATE_WORD[box.tab].toLowerCase() : isGone(box) ? 'off' : 'idle');

// A state as a small dot in its colour.
export function StateDot({ state }: { state: State | null | undefined }) {
  return <span className={'dot' + stateClass(state)} aria-hidden="true" />;
}

// The mark before a box's name (Cmd+K): its state as a dot, or the chief's
// crown on its state's colour. Grey while idle, a ring once it is off.
export function StateMark({ box }: { box: Box }) {
  if (box.status === 'resuming' && !box.tab)
    return (
      <span className="mark">
        <Spinner />
      </span>
    );
  const rest = box.tab ? '' : isGone(box) ? ' gone' : '';
  if (box.name === 'chief')
    return (
      <span className={'mark crown' + rest + stateClass(box.tab)} role="img" aria-label={saidOf(box)}>
        <BoxIcon icon="crown" />
      </span>
    );
  return (
    <span className="mark" role="img" aria-label={saidOf(box)}>
      <span className={'dot' + rest + stateClass(box.tab)} />
    </span>
  );
}

// A sidebar row's picture: the box's icon, filled, on a tile in the box's
// own colour (the chief's gold crown on ink). Alive: it bounces once when
// the box starts to ask, a done check pops in once, and while it works the
// icon hops with the row's flicker (styles.css). Keyed by state where it is
// used, so each change plays once.
export function Avatar({ box }: { box: Box }) {
  const chief = box.name === 'chief';
  const tile = !chief && box.color ? ({ '--tile': box.color } as CSSProperties) : undefined;
  // Starting or coming back: turning dots on a plain circle.
  const coming = (box.status === 'starting' || box.status === 'resuming') && !box.tab;
  return (
    <span
      className={'av' + (chief ? ' chief' : '') + (coming ? ' coming' : '') + (isGone(box) ? ' gone' : '') + (box.tab === 'asks' ? ' av-asks' : '')}
      style={tile}
      role="img"
      aria-label={saidOf(box)}
    >
      {coming ? <Spinner /> : chief ? <Crown /> : <Glyph icon={box.icon} />}
      {box.tab === 'done' && (
        <span className="av-mark" aria-hidden="true">
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round">
            <path d={DONE_MARK} />
          </svg>
        </span>
      )}
    </span>
  );
}

// chiefman's own mark: a cream crown with three jewels (asks orange,
// working blue, done green) on a rounded square that runs from night navy
// to working blue, lit softly from the top. The app icon draws the same
// (build/icon.svg).
export function Logo({ size = 22 }: { size?: number }) {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id="lg-sq" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#1f2a48" />
          <stop offset="0.55" stopColor="#2c4a92" />
          <stop offset="1" stopColor="#3e7bfa" />
        </linearGradient>
        <radialGradient id="lg-light" cx="0.3" cy="0.12" r="0.85">
          <stop offset="0" stopColor="#fff" stopOpacity="0.28" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="lg-crown" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fffaf0" />
          <stop offset="1" stopColor="#f0dcbc" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="15" fill="url(#lg-sq)" />
      <rect x="2" y="2" width="60" height="60" rx="15" fill="url(#lg-light)" />
      <path d="M15 43.5L12.6 23l10.6 8.4L32 17l8.8 14.4L51.4 23 49 43.5z" fill="url(#lg-crown)" stroke="url(#lg-crown)" strokeWidth="2.6" strokeLinejoin="round" />
      <rect x="14.6" y="44.6" width="34.8" height="5.4" rx="2.7" fill="#f7ead6" />
      <circle cx="23" cy="38" r="2.9" fill="#ff9e64" />
      <circle cx="32" cy="35.6" r="3.2" fill="#3e7bfa" stroke="#f7ead6" strokeWidth="1" />
      <circle cx="41" cy="38" r="2.9" fill="#9ece6a" />
    </svg>
  );
}

// snap: a tick he just made, or a step just done, snaps in (card.css).
export function Check({ snap }: { snap?: boolean }) {
  return <Svg d={MARK.tick} className={snap ? 'snap' : undefined} />;
}

export function Arrow() {
  return <Svg d={MARK.up} />;
}

// Remote Control: waves around a dot, crossed out when it is off.
export function Phone({ on }: { on: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={W} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={MARK.waves} />
      {!on && <path d={MARK.cross} />}
    </svg>
  );
}

export function Spinner() {
  const op = [1, 0.85, 0.7, 0.55, 0.45, 0.35, 0.25, 0.15];
  const d = ['M12 3v3', 'M18.4 5.6l-2.1 2.1', 'M21 12h-3', 'M18.4 18.4l-2.1-2.1', 'M12 21v-3', 'M5.6 18.4l2.1-2.1', 'M3 12h3', 'M5.6 5.6l2.1 2.1'];
  return (
    <svg className="spin" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={W} strokeLinecap="round" aria-label="resuming">
      {d.map((p, i) => (
        <path key={i} d={p} opacity={op[i]} />
      ))}
    </svg>
  );
}

// The cards for what runs, what it asks and what it made.
// An agent: a small figure.
export const AgentIcon = () => <Svg d="M12 4a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7z M5 20c.8-3.6 3.6-6 7-6s6.2 2.4 7 6" />;
// A command: a prompt and a line.
export const ShellIcon = () => <Svg d="M5 7l5 5-5 5 M12.5 17H19" />;
// A watch: an eye on something.
export const WatchIcon = () => <Svg d={ICON.eye} />;
// A card's kind: its icon in white on a small tile in the kind's colour
// (card.css). What runs now takes the box's state colour instead, and
// flickers with it.
export type Kind = 'ask' | 'turn' | 'waiting' | 'draft' | 'permission' | 'plan' | 'runs' | 'made';
const KIND: Record<Kind, string> = {
  ask: MARK.ask,
  turn: MARK.hand,
  waiting: MARK.clock,
  draft: MARK.pen,
  permission: 'M12 3l7.5 3v5.5c0 4.6-3.2 8.2-7.5 9.5c-4.3-1.3-7.5-4.9-7.5-9.5V6z',
  plan: 'M6 3.5h12v17H6z M9 8h6 M9 12h6 M9 16h3.5',
  // A running person.
  runs: 'M15 2.5a2 2 0 1 0 0 4a2 2 0 1 0 0-4z M6.5 11.5L9 8.5h4l2.5 3l3-.5 M13 8.5l-2.5 5 M10.5 13.5L8 17.5H4.5 M10.5 13.5l3.5 2.5l-1.5 5',
  made: 'M4 8l8-4 8 4v8l-8 4-8-4z M4 8l8 4 8-4 M12 12v8',
};
export function KindIcon({ kind, state }: { kind: Kind; state?: State | null }) {
  return (
    <span className={'kind kind-' + kind + stateClass(state)}>
      <Svg d={KIND[kind]} />
    </span>
  );
}

// A share as a ring that fills (card.css): the todo list's steps done, a
// run's passed share, the context used. Its colours come from --ring and
// --ring-track; a tick in the middle once a run passed whole.
export function Ring({ share, tick, className }: { share: number; tick?: boolean; className?: string }) {
  const s = Math.max(0, Math.min(1, share || 0));
  const c = 2 * Math.PI * 8.5;
  return (
    <svg className={'ring' + (className ? ' ' + className : '')} width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
      <circle className="ring-track" cx="12" cy="12" r="8.5" />
      <circle className="ring-fill" cx="12" cy="12" r="8.5" strokeDasharray={`${(s * c).toFixed(2)} ${c.toFixed(2)}`} transform="rotate(-90 12 12)" />
      {tick && <path className="ring-tick" d="M8.6 12.2l2.3 2.3l4.5-4.9" />}
    </svg>
  );
}

// A todo step: an empty circle while left; once done, a disc in done's
// colour with a tick in the text colour on it, snapping in when it is new.
export const StepIcon = ({ done, snap }: { done: boolean; snap?: boolean }) =>
  done ? (
    <svg className={snap ? 'snap' : undefined} width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="10" style={{ fill: 'var(--done)' }} />
      <path d="M8 12.5l3 3l5-6.5" fill="none" style={{ stroke: 'var(--on-done)' }} strokeWidth={W} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ) : (
    <Svg d="M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z" />
  );
