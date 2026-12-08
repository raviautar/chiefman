import { useEffect, useLayoutEffect, useState } from 'react';
import './swipe.css';

// One dark line with Undo, above the message box, for 4 s. The action runs
// only when the bar ends: on time, on the next offer, or when the window
// goes. Undo (or Cmd+Z) calls undo instead and the action never runs.
//
//   offerUndo({ text: 'Handed back to app-test-act', run: () => send(), undo: () => restore() })
//
// One bar at a time: a new offer ends the one showing, which runs.
export type Undoable = { text: string; run: () => void; undo?: () => void; ms?: number };

type Live = Undoable & { id: number };

let cur: Live | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let seq = 0;
const subs = new Set<(u: Live | null) => void>();
const emit = () => subs.forEach((f) => f(cur));

function end(undone: boolean) {
  const u = cur;
  if (!u) return;
  if (timer) clearTimeout(timer);
  timer = null;
  cur = null;
  emit();
  if (undone) u.undo?.();
  else u.run();
}

export function offerUndo(u: Undoable) {
  if (cur) end(false);
  cur = { ...u, id: ++seq };
  timer = setTimeout(() => end(false), u.ms ?? 4000);
  emit();
}

// The bar's Undo, for a caller that has its own key for it.
export const undoNow = () => end(true);
// Runs the waiting action at once, as if the bar had run out.
export const runNow = () => end(false);
export const undoShowing = () => !!cur;

// Shown once, in App.tsx.
export function UndoBar() {
  const [u, setU] = useState<Live | null>(cur);
  useEffect(() => {
    subs.add(setU);
    const bye = () => end(false);
    window.addEventListener('beforeunload', bye);
    return () => {
      subs.delete(setU);
      window.removeEventListener('beforeunload', bye);
    };
  }, []);
  // Cmd+Z takes the bar back, except in a field he is typing in, where it
  // undoes his typing as usual.
  useEffect(() => {
    if (!u || !u.undo) return;
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey || e.shiftKey || e.altKey || e.ctrlKey || e.key.toLowerCase() !== 'z') return;
      const a = document.activeElement as (HTMLElement & { value?: string }) | null;
      const field = !!a && (a.tagName === 'TEXTAREA' || a.tagName === 'INPUT' || a.isContentEditable);
      if (field && (a!.value ?? a!.textContent ?? '') !== '') return;
      e.preventDefault();
      e.stopPropagation();
      end(true);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [u]);
  // While the bar shows, the chat keeps its last line clear of it
  // (swipe.css), and stays at its foot when it was there.
  const showing = !!u;
  useLayoutEffect(() => {
    if (!showing) return;
    const chat = document.querySelector('.chat');
    const atFoot = !!chat && chat.scrollHeight - chat.scrollTop - chat.clientHeight < 80;
    document.documentElement.classList.add('undo-on');
    if (chat && atFoot) chat.scrollTop = chat.scrollHeight;
    return () => document.documentElement.classList.remove('undo-on');
  }, [showing]);
  if (!u) return null;
  // Centred just above the message box, else at the foot of the window.
  const r = (document.querySelector('.composer-wrap') || document.getElementById('composer'))?.getBoundingClientRect();
  const at = r && r.width ? { left: r.left + r.width / 2, bottom: window.innerHeight - r.top + 8 } : { left: window.innerWidth / 2, bottom: 24 };
  return (
    <div className="undo-bar" role="status" key={u.id} style={at}>
      <span className="undo-text">{u.text}</span>
      {u.undo && (
        <button className="undo-btn" onClick={() => end(true)} title="Undo  ⌘Z">
          Undo
        </button>
      )}
      {u.undo && <kbd className="undo-key">⌘Z</kbd>}
    </div>
  );
}
