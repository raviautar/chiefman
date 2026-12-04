/// <reference types="vite/client" />
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Box, PhaseInfo } from './api';
import nightDesk from './drawings/night-desk.svg?raw';
import moonlit from './drawings/moonlit.svg?raw';
import sunrise from './drawings/sunrise.svg?raw';
import dawnDesk from './drawings/dawn-desk.svg?raw';
import hammock from './drawings/hammock.svg?raw';
import profile from './drawings/profile.svg?raw';
import { holdApp, Settings } from './Settings';
export { openSettings } from './Settings';
import { NewBoxScene } from './NewBox';
import './onboarding.css';

// The first run, shown once while the app finds and brings back the boxes
// behind it: three drawn pages, the sky going from night to sunrise. Then
// Settings, and the new box's scene, which sit around the chat.

const SEEN = 'chiefman.welcomed';

// The app's drawings for the other empty states: the hammock when nothing
// needs him (the drill-down), the figure with its boxes (the Insights
// profile). <Drawing name="hammock" className="…" /> sizes like any block.
const DRAWINGS = { 'night-desk': nightDesk, moonlit, sunrise, 'dawn-desk': dawnDesk, hammock, profile };
export function Drawing({ name, className }: { name: keyof typeof DRAWINGS; className?: string }) {
  return <div className={'drawing' + (className ? ' ' + className : '')} aria-hidden="true" dangerouslySetInnerHTML={{ __html: DRAWINGS[name] }} />;
}

// What he hands his boxes. Insights names its kinds of work after these.
export const KINDS = [
  { key: 'build', label: 'Build features' },
  { key: 'fix', label: 'Fix bugs' },
  { key: 'review', label: 'Review PRs' },
  { key: 'research', label: 'Research' },
  { key: 'write', label: 'Write' },
  { key: 'run', label: 'Run ops' },
];
const KINDS_KEY = 'chiefman.kinds';
export function handedKinds(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KINDS_KEY) || '[]');
    return Array.isArray(v) ? v.filter((k) => KINDS.some((x) => x.key === k)) : [];
  } catch {
    return [];
  }
}

const seen = () => {
  try {
    return localStorage.getItem(SEEN) === '1';
  } catch {
    return true;
  }
};

// The same stars every time: a small fixed scatter, brighter ones larger.
const STARS = Array.from({ length: 54 }, (_, i) => {
  const r = (n: number) => {
    const x = Math.sin(i * 127.1 + n * 311.7) * 43758.5453;
    return x - Math.floor(x);
  };
  return { x: r(1) * 100, y: r(2) * 62, s: r(3) < 0.18 ? 1.6 : r(3) < 0.55 ? 1.1 : 0.7, d: r(4) * 8 };
});

const Chevron = ({ back }: { back?: boolean }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={back ? 'M15 5l-7 7 7 7' : 'M9 5l7 7-7 7'} />
  </svg>
);

const Tick = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </svg>
);

function asking(b: Box) {
  return !b.ended && b.status !== 'ended' && (b.tab === 'asks' || (!!b.menu && !b.switching) || !!b.need);
}

export function Onboarding({ boxes, info, onOpen }: { boxes: Box[]; info: PhaseInfo; onOpen: (name: string) => void }) {
  const [shown, setShown] = useState(() => !seen());
  const [leaving, setLeaving] = useState(false);
  const [page, setPage] = useState(0);
  const [kinds, setKinds] = useState<string[]>(handedKinds);
  const main = useRef<HTMLButtonElement>(null);

  const live = boxes.filter((b) => !b.ended && b.status !== 'ended');
  const asks = live.filter(asking);
  const back = info.restore;
  const busy = info.phase === 'starting' || info.phase === 'restoring' || (!!back && back.done < back.total);

  function finish(open: boolean) {
    try {
      localStorage.setItem(SEEN, '1');
      localStorage.setItem(KINDS_KEY, JSON.stringify(kinds));
    } catch {}
    setLeaving(true);
    setTimeout(() => setShown(false), 100);
    if (open && asks.length) onOpen(asks[0].name);
  }

  const go = (p: number) => setPage(Math.max(0, Math.min(2, p)));

  useEffect(() => {
    if (!shown) return;
    return holdApp();
  }, [shown]);

  useEffect(() => {
    if (shown) main.current?.focus();
  }, [page, shown]);

  // Its keys come first: Esc here never also stops a box behind it. Added
  // once, before the app's own, so it stays first.
  const now = useRef({ page, finish });
  now.current = { page, finish };
  useEffect(() => {
    if (!shown) return;
    const key = (e: KeyboardEvent) => {
      if (e.metaKey && (e.key === 'q' || e.key === 'w')) return;
      e.stopImmediatePropagation();
      const p = now.current.page;
      if (e.key === 'Escape') {
        e.preventDefault();
        now.current.finish(false);
      } else if (e.key === 'ArrowRight' && p < 2) {
        e.preventDefault();
        setPage(p + 1);
      } else if (e.key === 'ArrowLeft' && p > 0) {
        e.preventDefault();
        setPage(p - 1);
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [shown]);

  if (!shown) return null;

  const pick = (k: string) => setKinds((l) => (l.includes(k) ? l.filter((x) => x !== k) : [...l, k]));
  const scene = [nightDesk, moonlit, sunrise][page];
  const n = live.length;

  let body;
  if (page === 0)
    body = (
      <>
        <h1 className="w-hero">All your boxes, in one calm place.</h1>
        <p className="w-line">See what each box needs, answer it here, and let the rest run.</p>
      </>
    );
  else if (page === 1)
    body = (
      <>
        <h1 className="w-hero">What do you hand your boxes?</h1>
        <p className="w-line quiet">Pick all that apply.</p>
        <div className="w-picks" role="group" aria-label="What you hand your boxes">
          {KINDS.map((k) => {
            const on = kinds.includes(k.key);
            return (
              <button key={k.key} role="checkbox" aria-checked={on} className={'w-pick' + (on ? ' on' : '')} onClick={() => pick(k.key)}>
                <span className="w-box">{on && <Tick />}</span>
                {k.label}
              </button>
            );
          })}
        </div>
      </>
    );
  else if (info.phase === 'error')
    body = (
      <>
        <h1 className="w-hero">Your boxes are out of reach.</h1>
        <p className="w-line">{info.error || 'tmux did not answer.'}</p>
      </>
    );
  else if (busy && (!back || back.total > 0))
    body = (
      <>
        <h1 className="w-hero">
          Bringing your boxes back<span className="w-dots" aria-hidden="true" />
        </h1>
        <p className="w-line">{back ? `${back.done} of ${back.total} back` : 'Finding them now'}</p>
      </>
    );
  else if (n <= 1)
    body = (
      <>
        <h1 className="w-hero">Your chief is here.</h1>
        <p className="w-line">Start a box with + whenever you like.</p>
      </>
    );
  else
    body = (
      <>
        <h1 className="w-hero">
          <span className="w-num">{n}</span> boxes found
        </h1>
        <div className="w-facts">
          {asks.length > 0 ? (
            <span className="w-chip asks">
              <i />
              {asks.length} ask{asks.length === 1 ? 's' : ''} you
            </span>
          ) : (
            <span className="w-chip">None needs you yet</span>
          )}
        </div>
      </>
    );

  return createPortal(
    <div className={`welcome p${page}` + (leaving ? ' leaving' : '')} role="dialog" aria-modal="true" aria-label="Welcome to chiefman">
      <div className="w-sky s0" />
      <div className="w-sky s1" />
      <div className="w-sky s2" />
      <svg className="w-stars" aria-hidden="true">
        {STARS.map((s, i) => (
          <circle key={i} cx={`${s.x}%`} cy={`${s.y}%`} r={s.s} style={{ animationDelay: `-${s.d}s` }} />
        ))}
      </svg>
      <div className="w-sun" aria-hidden="true" />
      <svg className="w-moon" viewBox="0 0 100 100" aria-hidden="true">
        <defs>
          <mask id="w-crescent">
            <rect width="100" height="100" fill="#fff" />
            <circle cx="64" cy="40" r="34" fill="#000" />
          </mask>
        </defs>
        <circle cx="50" cy="50" r="34" fill="#fffaf1" mask="url(#w-crescent)" />
        <path d="M18 58 q18 -6 38 -2 q14 3 28 -2" stroke="#cfd6ee" strokeWidth="5" strokeLinecap="round" fill="none" mask="url(#w-crescent)" opacity="0.7" />
      </svg>
      <div className="w-clouds" aria-hidden="true">
        <i className="c1" />
        <i className="c2" />
        <i className="c3" />
        <i className="c4" />
      </div>
      <div key={'scene' + page} className="w-scene" aria-hidden="true" dangerouslySetInnerHTML={{ __html: scene }} />

      <div className="w-drag" />
      <button className="w-skip" onClick={() => finish(false)}>
        Skip
      </button>

      <div key={'body' + page} className="w-body">
        {body}
      </div>

      <div className="w-foot">
        <button className={'w-back' + (page === 0 ? ' gone' : '')} onClick={() => go(page - 1)} tabIndex={page === 0 ? -1 : 0} aria-hidden={page === 0}>
          <Chevron back />
          Back
        </button>
        <span className="w-mid">
          <span className="w-steps" aria-label={`Page ${page + 1} of 3`}>
            {[0, 1, 2].map((i) => (
              <i key={i} className={i === page ? 'on' : ''} />
            ))}
          </span>
          {busy && page < 2 && info.phase !== 'error' && (
            <span className="w-finding" role="status">
              Finding your boxes{back && back.total > 0 ? ` · ${back.done} of ${back.total} back` : ''}
            </span>
          )}
        </span>
        {page < 2 ? (
          <button ref={main} className="w-next" onClick={() => go(page + 1)}>
            Next
            <Chevron />
          </button>
        ) : (
          <button ref={main} className="w-next w-open" onClick={() => finish(true)}>
            Open my boxes
            <Chevron />
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
}

// What sits around the chat, mounted from one line in App: the first run,
// Settings, and the drawn scene of a new box (also shown when there are no
// boxes at all).
export function Scenes({ boxes, info, newBox, onOpen }: { boxes: Box[]; info: PhaseInfo; newBox: boolean; onOpen: (name: string) => void }) {
  const none = !boxes.length && (info.phase === 'ready' || info.phase === 'fresh');
  return (
    <>
      <Onboarding boxes={boxes} info={info} onOpen={onOpen} />
      <Settings />
      {newBox ? <NewBoxScene /> : none ? <NewBoxScene empty /> : null}
    </>
  );
}
