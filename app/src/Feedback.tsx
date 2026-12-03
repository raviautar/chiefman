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

// The toolbar's own spot, 18 px from the bottom right corner, covers Send in
// a narrow window. There it sits just above the message box, at the right,
// and is placed again when the window changes size. A spot he drags it to is
// kept, unless it would cover the message box. True when the spot changed.
const POS = 'reviewlution-bubble-pos';
const AUTO = 'chiefman.bubble-auto';
function placeButton() {
  try {
    const c = document.querySelector('.composer')?.getBoundingClientRect();
    if (!c) return false;
    const el = document.querySelector('[data-reviewlution] [aria-label="Drag to move"]')?.parentElement?.getBoundingClientRect();
    const w = el?.width || 200;
    const h = el?.height || 42;
    const covers = (x: number, y: number) => x < c.right && x + w > c.left && y < c.bottom && y + h > c.top;
    const was = localStorage.getItem(POS);
    if (was && was !== localStorage.getItem(AUTO)) {
      const p = JSON.parse(was);
      if (!covers(Math.min(Math.max(p.x, 8), innerWidth - w - 8), Math.min(Math.max(p.y, 8), innerHeight - h - 8))) return false;
    }
    const spot = covers(innerWidth - 18 - w, innerHeight - 18 - h) ? JSON.stringify({ x: Math.round(innerWidth - w - 18), y: Math.round(c.top - h - 12) }) : null;
    if (spot === was) return false;
    if (spot) {
      localStorage.setItem(POS, spot);
      localStorage.setItem(AUTO, spot);
    } else {
      localStorage.removeItem(POS);
      localStorage.removeItem(AUTO);
    }
    return true;
  } catch {
    return false;
  }
}

// route: "/" and the open box's name, so a pin comes back with its box.
export function Feedback({ route, onNavigate }: { route: string; onNavigate: (route: string) => void }) {
  const [ready, setReady] = useState<{ Toolbar: Bar; where: Where } | null>(null);
  // The toolbar reads its spot once: a new spot starts it again.
  const [gen, setGen] = useState(0);
  useEffect(() => {
    let live = true;
    let t: ReturnType<typeof setTimeout> | undefined;
    placeButton();
    Promise.all([import('reviewlution'), review()])
      .then(([m, where]) => live && where && setReady({ Toolbar: m.ReviewToolbar, where }))
      .catch((e) => console.error('feedback pins did not load', e));
    const resized = () => {
      clearTimeout(t);
      t = setTimeout(() => !feedbackBusy() && placeButton() && setGen((n) => n + 1), 150);
    };
    window.addEventListener('resize', resized);
    return () => {
      live = false;
      clearTimeout(t);
      window.removeEventListener('resize', resized);
    };
  }, []);
  if (!ready) return null;
  const { Toolbar, where } = ready;
  return <Toolbar key={gen} apiBase={where.api} author={where.author} route={route} onNavigate={onNavigate} title="Feedback" />;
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
