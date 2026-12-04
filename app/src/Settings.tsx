import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { setFeedback, useFeedbackSwitch } from './Feedback';

// While a sheet or the first run is up, the app behind takes no clicks,
// keys or focus.
let holds = 0;
export function holdApp() {
  holds++;
  document.getElementById('root')?.setAttribute('inert', '');
  let done = false;
  return () => {
    if (done) return;
    done = true;
    holds--;
    if (!holds) document.getElementById('root')?.removeAttribute('inert');
  };
}

// One short page: a row per setting, its value and one Change button. The
// theme follows the Mac, so it has no row. Cmd+, opens it, as in any Mac
// app; the sidebar's Settings button calls openSettings().

type View = { mode: string; remote: boolean; workdir: string; version: string; error?: string };
type Bridge = { settings(key?: string, value?: unknown): Promise<View>; openUrl(url: string): void };
const bridge = () => (window as unknown as { chiefman: Bridge }).chiefman;

const OPEN = 'chiefman:settings';
export const openSettings = () => window.dispatchEvent(new Event(OPEN));

// Claude Code's own names for its modes.
const MODES = [
  { id: 'bypass', label: 'Bypass permissions', say: 'Acts without asking' },
  { id: 'acceptEdits', label: 'Accept edits', say: 'Edits files, asks before commands' },
  { id: 'default', label: 'Ask before edits', say: 'Asks before each change' },
  { id: 'plan', label: 'Plan mode', say: 'Plans first, changes nothing' },
];
const ON_OFF = [
  { id: 'on', label: 'On', say: '' },
  { id: 'off', label: 'Off', say: '' },
];

// Where the app's code and its update steps live.
const PROJECT = 'https://github.com/raviautar/chiefman#readme';

type Menu = 'mode' | 'remote' | 'pins';

export function Settings() {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [pins] = useFeedbackSwitch();
  const state = useRef({ open, menu });
  state.current = { open, menu };

  // Added once at the start, before the app's own keys, so Esc here never
  // also stops a box.
  useEffect(() => {
    const show = () => setOpen(true);
    const key = (e: KeyboardEvent) => {
      if (e.metaKey && !e.altKey && !e.ctrlKey && !e.shiftKey && e.key === ',') {
        e.preventDefault();
        e.stopImmediatePropagation();
        setOpen((o) => !o);
        return;
      }
      if (!state.current.open || e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (state.current.menu) setMenu(null);
      else setOpen(false);
    };
    window.addEventListener(OPEN, show);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener(OPEN, show);
      window.removeEventListener('keydown', key, true);
    };
  }, []);

  useEffect(() => {
    if (!open) return setMenu(null);
    bridge()
      .settings()
      .then(setView)
      .catch(() => {});
    return holdApp();
  }, [open]);

  if (!open) return null;

  const set = (key: string, value?: unknown) => {
    setMenu(null);
    bridge()
      .settings(key, value)
      .then(setView)
      .catch(() => {});
  };

  const mode = MODES.find((m) => m.id === view?.mode) || MODES[0];
  const rows: { id: string; name: string; value: string; menu?: Menu; run?: () => void }[] = [
    { id: 'mode', name: 'New boxes run in', value: view ? mode.label : '…', menu: 'mode' },
    { id: 'remote', name: 'Remote Control for new boxes', value: view ? (view.remote ? 'On' : 'Off') : '…', menu: 'remote' },
    { id: 'workdir', name: 'Working folder', value: view?.workdir || '…', run: () => set('workdir') },
    { id: 'pins', name: 'Feedback pins', value: pins ? 'On' : 'Off', menu: 'pins' },
  ];
  const choices = (m: Menu) => (m === 'mode' ? MODES : ON_OFF);
  const current = (m: Menu) => (m === 'mode' ? mode.id : (m === 'remote' ? view?.remote : pins) ? 'on' : 'off');
  const choose = (m: Menu, id: string) => {
    if (m === 'mode') return set('mode', id);
    if (m === 'remote') return set('remote', id === 'on');
    setMenu(null);
    setFeedback(id === 'on');
    // Pins on: the page goes, so his next click lands on a part of the app.
    if (id === 'on') setOpen(false);
  };

  return createPortal(
    <>
      <div className="set-scrim" onMouseDown={() => setOpen(false)} />
      <div className="set-sheet" role="dialog" aria-modal="true" aria-label="Settings">
        <div className="set-head">
          <h2>Settings</h2>
          <button className="set-close" aria-label="Close" title="Esc" onClick={() => setOpen(false)}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <div className="set-card">
          {rows.map((r) => (
            <div key={r.id} className="set-row">
              <div className="set-txt">
                <div className="set-name">{r.name}</div>
                <div className="set-value">{r.value}</div>
              </div>
              <div className="set-act">
                <button
                  className={'set-change' + (menu === r.menu && r.menu ? ' open' : '')}
                  aria-haspopup={r.menu ? 'menu' : undefined}
                  aria-expanded={r.menu ? menu === r.menu : undefined}
                  autoFocus={r.id === 'mode'}
                  onClick={() => (r.menu ? setMenu(menu === r.menu ? null : r.menu) : r.run?.())}
                >
                  Change
                </button>
                {r.menu && menu === r.menu && (
                  <div className="set-menu" role="menu">
                    {choices(r.menu).map((c) => (
                      <button key={c.id} role="menuitemradio" aria-checked={current(r.menu!) === c.id} onClick={() => choose(r.menu!, c.id)}>
                        <span className="set-tick">{current(r.menu!) === c.id ? '✓' : ''}</span>
                        <span>
                          {c.label}
                          {c.say && <span className="set-say">{c.say}</span>}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
        <div className="set-foot">
          <span>
            chiefman {view?.version ?? ''}
            <span className="set-note"> · New settings apply to the next box you start.</span>
          </span>
          <button className="set-update" title="How to update, on the project page" onClick={() => bridge().openUrl(PROJECT)}>
            Update
          </button>
        </div>
      </div>
    </>,
    document.body,
  );
}
