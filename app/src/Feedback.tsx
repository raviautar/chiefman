import { useEffect, useState } from 'react';
import type { ReviewToolbarProps } from 'reviewlution';

// Feedback pins on the app's own elements (reviewlution). Off by default; the
// toolbar's code loads only once he turns it on.

type Where = { api: string; author: string };
type Bar = (p: ReviewToolbarProps) => React.ReactNode;
const review = () => (window as unknown as { chiefman: { review(): Promise<Where | null> } }).chiefman.review();

const KEY = 'chiefman.feedback';

export function useFeedbackSwitch() {
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem(KEY) === '1';
    } catch {
      return false;
    }
  });
  const toggle = () => {
    const next = !on;
    setOn(next);
    try {
      localStorage.setItem(KEY, next ? '1' : '0');
    } catch {}
  };
  return [on, toggle] as const;
}

// The toolbar's own spot, bottom right, covers Send in a narrow window. It
// starts in the header instead; a spot he drags it to is kept.
function placeButton() {
  try {
    const key = 'reviewlution-bubble-pos';
    const r = document.querySelector('.head-right')?.getBoundingClientRect();
    if (localStorage.getItem(key) || !r) return;
    localStorage.setItem(key, JSON.stringify({ x: Math.round(r.left - 216), y: Math.round(r.top + r.height / 2 - 21) }));
  } catch {}
}

// route: "/" and the open box's name, so a pin comes back with its box.
export function Feedback({ route, onNavigate }: { route: string; onNavigate: (route: string) => void }) {
  const [ready, setReady] = useState<{ Toolbar: Bar; where: Where } | null>(null);
  useEffect(() => {
    let live = true;
    placeButton();
    Promise.all([import('reviewlution'), review()])
      .then(([m, where]) => live && where && setReady({ Toolbar: m.ReviewToolbar, where }))
      .catch((e) => console.error('feedback pins did not load', e));
    return () => {
      live = false;
    };
  }, []);
  if (!ready) return null;
  const { Toolbar, where } = ready;
  return <Toolbar apiBase={where.api} author={where.author} route={route} onNavigate={onNavigate} title="Feedback" />;
}

// Esc while he writes a pin, points at elements or picks an area belongs to
// the toolbar: it must not also interrupt a box or answer its question.
export function feedbackBusy() {
  const a = document.activeElement;
  if (a && a.closest('[data-reviewlution]') && a.matches('textarea, input')) return true;
  return !!document.querySelector(
    '[data-reviewlution][style*="crosshair"], [data-reviewlution] [style*="crosshair"], [data-reviewlution] textarea[placeholder^="Leave a comment"]',
  );
}
