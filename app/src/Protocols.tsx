import { useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type WheelEvent } from 'react';
import { createPortal } from 'react-dom';
import { Icon, ICON } from './icons';
import { inferName } from './NewBox';
import './protocols.css';

// His protocols: ready-made jobs he saved from his own messages. He saves
// one by hovering his bubble and clicking Save as protocol; the New box
// screen shows them under the message box, one card at a time with dots,
// and a click puts its message in the message box. Kept on this Mac.

type Protocol = { id: string; name: string; line: string; message: string; ms: number | null; kind: string; at: number };

const KEY = 'chiefman.protocols';

function load(): Protocol[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(v) ? v.filter((p) => p && typeof p.message === 'string' && p.message.trim()) : [];
  } catch {
    return [];
  }
}
let list = load();
let seq = 0;
const subs = new Set<() => void>();
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
};
const version = () => seq;
function put(next: Protocol[]) {
  list = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {}
  seq++;
  subs.forEach((f) => f());
}

// How long each turn took, by its id, as the turn lines show them: a
// protocol's usual time is the time of the turn his message started.
const turnMs = new Map<string, number>();
export function noteTurn(id: string, ms: number | null) {
  if (ms != null && ms > 0) turnMs.set(id, ms);
}

// What kind of job a message is, by its words, as Insights counts them.
const KINDS: [string, RegExp][] = [
  ['fix', /\b(fix\w*|bugs?|broken|breaks?|errors?|fail\w*|crash\w*|regress\w*|wrong|flak\w*)\b/i],
  ['review', /\b(review\w*|prs?|pull requests?|critique\w*|feedback)\b/i],
  ['research', /\b(research\w*|investigat\w*|look into|find out|why|explain\w*|compare|explor\w*|understand|search\w*)\b/i],
  ['write', /\b(write|writing|written|draft\w*|docs?|spec|message|reply|email|tickets?|notes?|summar\w+|reports?|readme)\b/i],
  ['run', /\b(run|deploy\w*|release\w*|restart\w*|install\w*|merge\w*|ship\w*|push\w*|rebase|migrat\w*|upgrad\w*|monitor\w*)\b/i],
  ['build', /\b(build\w*|add|adds|implement\w*|create\w*|make|feature\w*|design\w*|refactor\w*|redesign\w*)\b/i],
];
const kindOf = (text: string) => KINDS.find(([, re]) => re.test(text))?.[0] || 'build';

const COLOUR: Record<string, string> = { build: '#3e7bfa', fix: '#e5484d', review: '#8b5cf6', research: '#f5883a', write: '#14a39a', run: '#64748b' };
const GLYPH: Record<string, string> = {
  build: 'M4 8l8-4 8 4v8l-8 4-8-4z M4 8l8 4 8-4 M12 12v8',
  fix: ICON.wrench,
  review: ICON.eye,
  research: 'M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13z M15.5 15.5L20 20',
  write: 'M4 20h4L19 9l-4-4L4 16z M13.5 6.5l4 4',
  run: 'M7 4.5v15l12-7.5z',
};

const clean = (s: string) => s.replace(/\r/g, '').trim();
const firstLine = (s: string) =>
  clean(s)
    .split('\n')
    .map((l) => l.replace(/^>\s?/, '').trim())
    .find(Boolean) || '';

// "fix-login-bug" becomes "Fix login bug".
function nameFor(text: string) {
  const n = inferName(text, []);
  const words = n === 'box' ? firstLine(text).split(/\s+/).slice(0, 4).join(' ') : n.replace(/-/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// "40m", "1h 5m"; under a minute, "1m".
function dur(ms: number | null) {
  if (!ms) return '';
  const m = Math.max(1, Math.round(ms / 60000));
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`;
}

function Glyph({ kind }: { kind: string }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={GLYPH[kind] || GLYPH.build} />
    </svg>
  );
}

const SAVE = 'M7 3.5h10a1 1 0 0 1 1 1V21l-6-4-6 4V4.5a1 1 0 0 1 1-1z';

// On his own bubble, on hover: Save as protocol; once saved, a click takes
// it out again. id: his message's own id, whose turn gives the usual time.
export function SaveProtocol({ text, id }: { text: string; id: string }) {
  useSyncExternalStore(subscribe, version);
  const message = clean(text);
  if (!message || message.startsWith('/')) return null;
  const saved = list.find((p) => p.message === message);
  const click = () => {
    if (saved) return put(list.filter((p) => p !== saved));
    put([{ id: `p${Date.now().toString(36)}`, name: nameFor(message), line: firstLine(message), message, ms: turnMs.get('work:' + id) ?? null, kind: kindOf(message), at: Date.now() }, ...list]);
  };
  // The words are drawn by the stylesheet, so Cmd+F and a copy of the
  // bubble never take them for his.
  const label = saved ? 'Saved as protocol' : 'Save as protocol';
  return (
    <span className="proto-save-at">
      <button type="button" className={'proto-save' + (saved ? ' on' : '')} aria-label={label} data-label={label} title={saved ? 'Saved as protocol · click again to take it out' : label} onClick={click}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill={saved ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={1.75} strokeLinejoin="round" aria-hidden="true">
          <path d={SAVE} />
        </svg>
      </button>
    </span>
  );
}

// The message box of the open chat takes the words as if he typed them.
function fill(text: string) {
  const field = document.getElementById('composer') as HTMLTextAreaElement | null;
  if (!field || field.readOnly) return;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(field, text);
  field.dispatchEvent(new Event('input', { bubbles: true }));
  field.focus();
  field.setSelectionRange(text.length, text.length);
}

// Under the message box of the New box screen: his protocols, one card at a
// time with dots. With none saved, nothing shows.
export function Protocols() {
  useSyncExternalStore(subscribe, version);
  const [dock, setDock] = useState<Element | null>(null);
  const [at, setAt] = useState(0);
  const wheel = useRef({ sum: 0, until: 0 });
  useLayoutEffect(() => {
    const main = document.querySelector('.main');
    if (!main) return;
    const find = () => setDock(main.querySelector(':scope > .composer-wrap'));
    const moved = new MutationObserver(find);
    moved.observe(main, { childList: true });
    find();
    return () => moved.disconnect();
  }, []);
  if (!dock || !list.length) return null;
  const cur = Math.min(at, list.length - 1);
  const go = (i: number) => setAt((i + list.length) % list.length);
  const onWheel = (e: WheelEvent) => {
    if (list.length < 2 || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
    const w = wheel.current;
    const now = Date.now();
    if (now < w.until) return;
    w.sum += e.deltaX;
    if (Math.abs(w.sum) > 40) {
      go(cur + (w.sum > 0 ? 1 : -1));
      w.sum = 0;
      w.until = now + 380;
    }
  };
  const onKey = (e: KeyboardEvent) => {
    if (list.length < 2 || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    e.stopPropagation();
    go(cur + (e.key === 'ArrowLeft' ? -1 : 1));
  };
  return createPortal(
    <div className="protos" aria-label="Your protocols" onWheel={onWheel} onKeyDown={onKey}>
      <div className="proto-view">
        <div className="proto-track" style={{ transform: `translateX(${-cur * 100}%)` }}>
          {list.map((p, i) => (
            <div key={p.id} className="proto-slide" aria-hidden={i !== cur}>
              <button type="button" className="proto" tabIndex={i === cur ? 0 : -1} title="Put it in the message box" onClick={() => fill(p.message)}>
                <span className="proto-tile" style={{ '--pc': COLOUR[p.kind] || COLOUR.build } as CSSProperties}>
                  <Glyph kind={p.kind} />
                  {p.ms ? <span className="proto-time">{dur(p.ms)}</span> : null}
                </span>
                <span className="proto-text">
                  <span className="proto-name">{p.name}</span>
                  <span className="proto-line">{p.line}</span>
                </span>
                <Icon name="right" className="proto-go" />
              </button>
              <button type="button" className="proto-x" tabIndex={i === cur ? 0 : -1} aria-label={`Remove ${p.name}`} title="Remove" onClick={() => put(list.filter((x) => x !== p))}>
                <Icon name="close" />
              </button>
            </div>
          ))}
        </div>
      </div>
      {list.length > 1 && (
        <div className="proto-dots" role="tablist" aria-label="Protocols">
          {list.map((p, i) => (
            <button key={p.id} type="button" role="tab" aria-selected={i === cur} aria-label={p.name} className={i === cur ? 'on' : ''} onClick={() => go(i)} />
          ))}
        </div>
      )}
    </div>,
    dock,
  );
}
