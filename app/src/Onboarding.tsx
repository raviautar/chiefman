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

// The same stars every time: a fixed scatter over the upper sky, a few of
// them larger.
const STARS = Array.from({ length: 70 }, (_, k) => ({
  x: ((k * 197 + 61) % 1440) / 14.4,
  y: ((k * 113 + 29) % 560) / 9,
  r: k % 5 === 0 ? 2.2 : k % 3 === 0 ? 1.6 : 1.1,
  d: ((k * 37) % 80) / 10,
}));

// Eight spokes, each fainter than the one before; it turns a spoke a step.
const Spinner = () => (
  <svg className="w-spin" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
    {['M12 3.5v3', 'M18 6l-2.1 2.1', 'M20.5 12h-3', 'M18 18l-2.1-2.1', 'M12 20.5v-3', 'M6 18l2.1-2.1', 'M3.5 12h3', 'M6 6l2.1 2.1'].map((d, i) => (
      <path key={d} d={d} opacity={1 - i * 0.12} />
    ))}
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
        <p className="w-line">Every Claude box in one window. Only what needs you comes forward.</p>
      </>
    );
  else if (page === 1)
    body = (
      <>
        <h1 className="w-hero">What do you hand your boxes?</h1>
        <p className="w-line">Tick all that fit. Insights names your work with them.</p>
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
        <h1 className="w-hero">{n} boxes found.</h1>
        {asks.length > 0 && (
          <div className="w-facts">
            <span className="w-chip">
              {asks.length} ask{asks.length === 1 ? 's' : ''} you
            </span>
          </div>
        )}
        <p className="w-line">Each one is where you left it.</p>
      </>
    );

  // Each page's drawing is 1440 by 900 and holds its ground and its figure;
  // the sky, the stars and the two moons lie behind it, so each can take its
  // own place in a narrow window.
  return createPortal(
    <div className={`welcome p${page}` + (leaving ? ' leaving' : '')} role="dialog" aria-modal="true" aria-label="Welcome to chiefman">
      <div className="w-sky s0" />
      <div className="w-sky s1" />
      <div className="w-sky s2" />
      <svg className="w-stars" aria-hidden="true">
        {STARS.map((s, i) => (
          <circle key={i} cx={`${s.x}%`} cy={`${s.y}%`} r={s.r} style={{ animationDelay: `-${s.d}s` }} />
        ))}
      </svg>
      <svg className="w-moon crescent" viewBox="0 0 112 112" aria-hidden="true">
        <path d="M56 4a52 52 0 1 0 46 74a42 42 0 1 1-46-74z" fill="#f7ead6" />
      </svg>
      <svg className="w-moon full" viewBox="0 0 520 520" aria-hidden="true">
        <defs>
          <radialGradient id="w-moonlight">
            <stop offset="0" stopColor="#f7ead6" stopOpacity="0.35" />
            <stop offset="1" stopColor="#f7ead6" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle className="w-moonlight" cx="260" cy="260" r="260" fill="url(#w-moonlight)" />
        <circle cx="260" cy="260" r="104" fill="#f7ead6" />
        <circle cx="226" cy="236" r="16" fill="#ecdcc2" />
        <circle cx="294" cy="290" r="22" fill="#ecdcc2" />
        <circle cx="280" cy="210" r="9" fill="#ecdcc2" />
      </svg>
      <div key={'scene' + page} className="w-scene" aria-hidden="true" dangerouslySetInnerHTML={{ __html: scene }} />

      <div className="w-drag" />
      {page < 2 && (
        <button className="w-skip" onClick={() => finish(false)}>
          Skip
        </button>
      )}

      <div key={'body' + page} className="w-body">
        {body}
      </div>

      {/* The middle of the foot, the same spot on every page. */}
      {busy && page < 2 && info.phase !== 'error' && (
        <span className="w-finding" role="status">
          <Spinner />
          Finding your boxes{back && back.total > 0 ? ` · ${back.done} of ${back.total}` : ''}
        </span>
      )}
      <div className="w-foot">
        {page === 1 && (
          <button className="w-back" onClick={() => go(0)}>
            Back
          </button>
        )}
        <button ref={main} className="w-next" onClick={() => (page < 2 ? go(page + 1) : finish(true))}>
          {page < 2 ? 'Next' : 'Open my boxes'}
        </button>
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
